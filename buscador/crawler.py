"""Crawler: worker autônomo e contínuo.

Ciclo:
  1. devolve à fila o que ficou "em andamento" numa execução interrompida;
  2. pega um lote de URLs prontas (no máximo uma por host, só de hosts que já
     podem receber requisição);
  3. para cada URL: confere o robots.txt, espera o intervalo do host, baixa
     (com GET condicional no re-rastreamento), extrai, indexa e enfileira os
     links;
  4. páginas visitadas voltam sozinhas para a fila depois de RECRAWL_AFTER.

Ctrl+C (ou SIGTERM) termina as requisições em curso e devolve à fila o que
não terminou: na próxima execução ele continua de onde parou.

Uso:
    python crawler.py                       # roda para sempre
    python crawler.py --seed https://site/  # adiciona seeds e roda
    python crawler.py --max-pages 50        # para depois de 50 páginas
    python crawler.py --until-idle          # para quando a fila esvaziar
"""

from __future__ import annotations

import argparse
import asyncio
import logging
import re
import signal
import sqlite3
import time
from dataclasses import dataclass
from email.utils import parsedate_to_datetime
from urllib.robotparser import RobotFileParser

import httpx

import db
from config import Settings, load_settings
from indexer import (
    domain_allowed,
    extract_page,
    host_of,
    index_document,
    normalize_url,
    remove_document_for_url,
)

log = logging.getLogger("crawler")

HTML_TYPES = ("text/html", "application/xhtml+xml")
REDIRECT_CODES = {301, 302, 303, 307, 308}
RETRYABLE_CODES = {408, 425, 429, 500, 502, 503, 504}
GONE_CODES = {404, 410}
META_CHARSET = re.compile(rb"""<meta[^>]+charset\s*=\s*["']?\s*([a-zA-Z0-9_\-]+)""", re.I)


@dataclass
class RobotsRules:
    parser: RobotFileParser
    crawl_delay: float | None
    fetched_at: float
    ttl: float

    def allows(self, agent: str, url: str) -> bool:
        return self.parser.can_fetch(agent, url)


@dataclass
class FetchResult:
    url: str
    final_url: str
    status: int | None
    content_type: str
    body: bytes
    headers: httpx.Headers | None
    elapsed_ms: int
    error: str | None = None
    redirect_to: str | None = None


class Crawler:
    def __init__(self, settings: Settings, conn: sqlite3.Connection):
        self.s = settings
        self.conn = conn
        self.exclude = [re.compile(p, re.I) for p in settings.exclude_patterns]
        self.robots: dict[str, RobotsRules] = {}
        self.host_next: dict[str, float] = {}   # próximo horário permitido por host
        self.busy_hosts: set[str] = set()       # hosts com requisição em curso
        self.claimed: set[str] = set()          # URLs pegas por este processo
        self.stop = asyncio.Event()
        self.pages_done = 0
        self.client: httpx.AsyncClient | None = None

    # ------------------------------------------------------------------
    # Laço principal
    # ------------------------------------------------------------------
    async def run(self, *, until_idle: bool = False) -> None:
        released = db.release_stale_claims(self.conn, self.s.stale_claim_after)
        if released:
            log.info("%d URL(s) abandonada(s) numa execução anterior voltaram para a fila", released)
        if self.conn.execute("SELECT count(*) FROM frontier").fetchone()[0] == 0:
            self.add_seeds(self.s.seeds)

        timeout = httpx.Timeout(self.s.read_timeout, connect=self.s.connect_timeout)
        limits = httpx.Limits(max_connections=self.s.concurrency * 2, max_keepalive_connections=self.s.concurrency)
        headers = {
            "User-Agent": self.s.user_agent,
            "Accept": "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1",
            "Accept-Language": "pt-BR,pt;q=0.9,en;q=0.8",
        }
        tasks: set[asyncio.Task] = set()
        last_promote = 0.0
        async with httpx.AsyncClient(timeout=timeout, limits=limits, headers=headers, follow_redirects=False) as client:
            self.client = client
            while not self.stop.is_set():
                now = time.time()
                if now - last_promote > 30:
                    promoted = db.promote_recrawls(self.conn, now=now)
                    if promoted:
                        log.info("%d página(s) voltaram para a fila (re-rastreamento)", promoted)
                    last_promote = now

                free = self.s.concurrency - len(tasks)
                if self.s.max_pages_per_run and self.pages_done + len(tasks) >= self.s.max_pages_per_run:
                    free = 0
                batch = db.claim_batch(self.conn, free, self.busy_hosts) if free > 0 else []
                for row in batch:
                    self.busy_hosts.add(row["host"])
                    self.claimed.add(row["url"])
                    task = asyncio.create_task(self._process_safe(row))
                    tasks.add(task)
                    task.add_done_callback(tasks.discard)

                if self.s.max_pages_per_run and self.pages_done >= self.s.max_pages_per_run and not tasks:
                    log.info("Limite de %d páginas atingido.", self.s.max_pages_per_run)
                    break

                if tasks:
                    # Acorda quando uma tarefa termina ou a cada 1 s para pegar mais trabalho.
                    await asyncio.wait(tasks, timeout=1.0, return_when=asyncio.FIRST_COMPLETED)
                    continue

                nxt = db.next_ready_at(self.conn)
                if nxt is None or (until_idle and nxt > time.time() + self.s.idle_sleep * 2):
                    if until_idle:
                        log.info("Fila vazia: nada pronto para rastrear agora.")
                        break
                wait = self.s.idle_sleep if nxt is None else min(max(nxt - time.time(), 0.2), 60.0)
                try:
                    await asyncio.wait_for(self.stop.wait(), timeout=wait)
                except asyncio.TimeoutError:
                    pass

            if tasks:
                log.info("Encerrando: aguardando %d requisição(ões) em curso…", len(tasks))
                await asyncio.wait(tasks, timeout=self.s.read_timeout + self.s.connect_timeout + 5)
        self._release_own_claims()

    def request_stop(self) -> None:
        if not self.stop.is_set():
            log.info("Parada solicitada.")
            self.stop.set()

    def _release_own_claims(self) -> None:
        if not self.claimed:
            return
        self.conn.executemany(
            "UPDATE frontier SET status = 'queued', claimed_at = NULL WHERE url = ? AND status = 'in_progress'",
            [(u,) for u in self.claimed],
        )
        self.conn.commit()

    def in_scope(self, url: str) -> bool:
        """Domínio permitido e não casa com nenhum padrão de exclusão."""
        return domain_allowed(host_of(url), self.s.allowed_domains) and not any(p.search(url) for p in self.exclude)

    def add_seeds(self, seeds: list[str]) -> int:
        rows = []
        for raw in seeds:
            url = normalize_url(raw)
            if not url:
                log.warning("Seed ignorada (URL inválida ou não-HTML): %s", raw)
                continue
            rows.append((url, host_of(url), 0))
        added = db.enqueue_many(self.conn, rows)
        # Uma seed já conhecida volta para a fila agora (útil para forçar re-rastreamento).
        self.conn.executemany(
            "UPDATE frontier SET status = 'queued', next_fetch_at = ?, depth = 0 WHERE url = ? AND status IN ('done','failed','skipped')",
            [(time.time(), r[0]) for r in rows],
        )
        self.conn.commit()
        log.info("%d seed(s) nova(s) na fila", added)
        return added

    # ------------------------------------------------------------------
    # Uma URL
    # ------------------------------------------------------------------
    async def _process_safe(self, row: sqlite3.Row) -> None:
        url, host = row["url"], row["host"]
        try:
            await self._process(row)
        except Exception as exc:  # nunca derruba o worker por causa de uma página
            log.exception("Erro inesperado em %s", url)
            self._schedule_retry(row, None, f"{type(exc).__name__}: {exc}", outcome="network_error")
            self.conn.commit()
        finally:
            self.busy_hosts.discard(host)
            self.claimed.discard(url)
            self.pages_done += 1

    async def _process(self, row: sqlite3.Row) -> None:
        url, host, depth = row["url"], row["host"], row["depth"]
        scheme = url.split("://", 1)[0]

        rules = await self._robots_for(host, scheme)
        if not rules.allows(self.s.robots_agent, url):
            db.log_fetch(self.conn, url, "robots_blocked")
            db.finish_url(self.conn, url, status="skipped", next_fetch_at=time.time() + self.s.recrawl_after,
                          error="bloqueado pelo robots.txt")
            remove_document_for_url(self.conn, url)
            self.conn.commit()
            log.debug("robots.txt bloqueia %s", url)
            return

        await self._wait_for_host(host, rules)
        conditional = {}
        if row["document_id"] is not None:  # já indexada: pergunta se mudou
            if row["etag"]:
                conditional["If-None-Match"] = row["etag"]
            if row["last_modified"]:
                conditional["If-Modified-Since"] = row["last_modified"]
        res = await self._fetch(url, conditional)

        now = time.time()
        if res.error is not None:
            self._schedule_retry(row, None, res.error, outcome="network_error", elapsed_ms=res.elapsed_ms)
            self.conn.commit()
            log.info("rede  %s  %s", url, res.error)
            return

        status = res.status
        if status in REDIRECT_CODES:
            self._handle_redirect(row, res)
        elif status == 304:
            db.log_fetch(self.conn, url, "unchanged", final_url=url, status_code=304, elapsed_ms=res.elapsed_ms)
            db.finish_url(self.conn, url, status="done", next_fetch_at=now + self.s.recrawl_after,
                          http_status=304, keep_document=True, attempts=0)
        elif status in RETRYABLE_CODES:
            self._schedule_retry(row, status, f"HTTP {status}", outcome="http_error",
                                 elapsed_ms=res.elapsed_ms, retry_after=self._retry_after(res.headers))
        elif status in GONE_CODES:
            removed = remove_document_for_url(self.conn, url)
            db.log_fetch(self.conn, url, "http_error", final_url=url, status_code=status, elapsed_ms=res.elapsed_ms,
                         error="removida do índice" if removed else None)
            # 404 pode ser temporário: confere de novo no próximo ciclo. 410 é definitivo.
            db.finish_url(self.conn, url, status="done" if status == 404 else "skipped",
                          next_fetch_at=now + self.s.recrawl_after, http_status=status, document_id=None)
        elif status is not None and status >= 400:
            db.log_fetch(self.conn, url, "http_error", final_url=url, status_code=status, elapsed_ms=res.elapsed_ms)
            db.finish_url(self.conn, url, status="skipped", next_fetch_at=now + self.s.recrawl_after,
                          http_status=status, error=f"HTTP {status}", keep_document=True)
        elif not res.content_type.startswith(HTML_TYPES):
            db.log_fetch(self.conn, url, "not_html", final_url=url, status_code=status,
                         content_type=res.content_type, elapsed_ms=res.elapsed_ms)
            db.finish_url(self.conn, url, status="skipped", next_fetch_at=now + self.s.recrawl_after * 4,
                          http_status=status, error=f"não é HTML ({res.content_type or 'sem tipo'})")
        else:
            self._handle_html(row, res)
        self.conn.commit()

    # ------------------------------------------------------------------
    # Rede
    # ------------------------------------------------------------------
    async def _fetch(self, url: str, extra_headers: dict[str, str]) -> FetchResult:
        """GET com limite de tamanho. Não segue redirecionamento: quem decide é
        _handle_redirect (o destino passa por robots.txt e pelo escopo)."""
        assert self.client is not None
        start = time.monotonic()
        try:
            async with self.client.stream("GET", url, headers=extra_headers) as resp:
                ctype = resp.headers.get("content-type", "").split(";")[0].strip().lower()
                body = b""
                if resp.status_code == 200 and ctype.startswith(HTML_TYPES):
                    chunks = []
                    size = 0
                    async for chunk in resp.aiter_bytes():
                        chunks.append(chunk)
                        size += len(chunk)
                        if size >= self.s.max_body_bytes:
                            break
                    body = b"".join(chunks)[: self.s.max_body_bytes]
                redirect_to = None
                if resp.status_code in REDIRECT_CODES and resp.headers.get("location"):
                    redirect_to = normalize_url(resp.headers["location"], url)
                return FetchResult(
                    url=url, final_url=str(resp.url), status=resp.status_code, content_type=ctype,
                    body=body, headers=resp.headers, elapsed_ms=int((time.monotonic() - start) * 1000),
                    redirect_to=redirect_to,
                )
        except httpx.TimeoutException:
            err = "tempo esgotado"
        except httpx.TooManyRedirects:
            err = "redirecionamentos demais"
        except httpx.HTTPError as exc:
            err = f"{type(exc).__name__}: {exc}"[:300]
        return FetchResult(url=url, final_url=url, status=None, content_type="", body=b"", headers=None,
                           elapsed_ms=int((time.monotonic() - start) * 1000), error=err)

    async def _wait_for_host(self, host: str, rules: RobotsRules | None) -> None:
        """Garante o intervalo mínimo entre requisições ao mesmo host."""
        delay = self.s.per_host_delay
        if rules and rules.crawl_delay:
            delay = max(delay, min(rules.crawl_delay, self.s.max_crawl_delay))
        now = time.time()
        if host not in self.host_next:
            row = db.get_host(self.conn, host)
            self.host_next[host] = row["next_allowed_at"] if row else 0.0
        wait = self.host_next[host] - now
        if wait > 0:
            await asyncio.sleep(wait)
        nxt = max(now, self.host_next[host]) + delay
        self.host_next[host] = nxt
        db.set_host_next_allowed(self.conn, host, nxt)
        self.conn.commit()

    async def _robots_for(self, host: str, scheme: str) -> RobotsRules:
        """robots.txt do host, do cache em memória, do banco ou da rede.

        Regras (RFC 9309): 2xx = usa as regras; 4xx = sem restrições;
        5xx ou erro de rede = trata como "proibido tudo" por 1 hora.
        """
        now = time.time()
        cached = self.robots.get(host)
        if cached and now - cached.fetched_at < cached.ttl:
            return cached

        row = db.get_host(self.conn, host)
        if row and row["robots_fetched_at"] and row["robots_status"] is not None:
            ttl = self.s.robots_ttl if 0 < row["robots_status"] < 500 else 3600
            if now - row["robots_fetched_at"] < ttl:
                rules = self._parse_robots(row["robots_status"], row["robots_txt"] or "", row["robots_fetched_at"], ttl)
                self.robots[host] = rules
                return rules

        await self._wait_for_host(host, None)
        robots_url = f"{scheme}://{host}/robots.txt"
        status, text = 0, ""
        try:
            assert self.client is not None
            resp = await self.client.get(robots_url, follow_redirects=True)
            status = resp.status_code
            if 200 <= status < 300:
                text = resp.text[:500_000]
        except httpx.HTTPError as exc:
            log.info("robots.txt de %s inacessível (%s): host pausado por 1 h", host, type(exc).__name__)
        ttl = self.s.robots_ttl if 0 < status < 500 else 3600
        rules = self._parse_robots(status, text, now, ttl)
        db.save_robots(self.conn, host, text if 200 <= status < 300 else None, status, rules.crawl_delay, now=now)
        if status == 0 or status >= 500:
            db.set_host_next_allowed(self.conn, host, now + 3600)
            self.conn.commit()
        self.robots[host] = rules
        return rules

    def _parse_robots(self, status: int, text: str, fetched_at: float, ttl: float) -> RobotsRules:
        parser = RobotFileParser()
        if 200 <= status < 300:
            parser.parse(text.splitlines())
        elif 400 <= status < 500:
            parser.allow_all = True
        else:
            parser.disallow_all = True
        delay = None
        if 200 <= status < 300:
            raw = parser.crawl_delay(self.s.robots_agent)
            delay = float(raw) if raw is not None else None
        return RobotsRules(parser=parser, crawl_delay=delay, fetched_at=fetched_at, ttl=ttl)

    @staticmethod
    def _retry_after(headers: httpx.Headers | None) -> float | None:
        if not headers or "retry-after" not in headers:
            return None
        value = headers["retry-after"].strip()
        if value.isdigit():
            return float(value)
        try:
            return max(0.0, parsedate_to_datetime(value).timestamp() - time.time())
        except (TypeError, ValueError):
            return None

    # ------------------------------------------------------------------
    # Resultados
    # ------------------------------------------------------------------
    def _schedule_retry(self, row: sqlite3.Row, status: int | None, error: str, *, outcome: str,
                        elapsed_ms: int | None = None, retry_after: float | None = None) -> None:
        url = row["url"]
        attempts = row["attempts"] + 1
        db.log_fetch(self.conn, url, outcome, status_code=status, elapsed_ms=elapsed_ms, error=error)
        if attempts >= self.s.max_attempts:
            db.finish_url(self.conn, url, status="failed", next_fetch_at=time.time() + self.s.recrawl_after,
                          http_status=status, error=error, attempts=attempts, keep_document=True)
            log.info("desistiu %s depois de %d tentativas (%s)", url, attempts, error)
            return
        backoff = self.s.retry_backoff * (2 ** (attempts - 1))
        if retry_after:
            backoff = max(backoff, min(retry_after, 24 * 3600))
            # Um 429/503 com Retry-After vale para o host inteiro.
            db.set_host_next_allowed(self.conn, row["host"], time.time() + backoff)
            self.host_next[row["host"]] = max(self.host_next.get(row["host"], 0), time.time() + backoff)
        db.finish_url(self.conn, url, status="queued", next_fetch_at=time.time() + backoff,
                      http_status=status, error=error, attempts=attempts, keep_document=True)

    def _handle_redirect(self, row: sqlite3.Row, res: FetchResult) -> None:
        """Redirecionamento vira uma nova entrada da fila (com robots.txt e
        escopo verificados quando for a vez dela); a URL original fica como
        visitada, para não repetir a requisição a cada ciclo."""
        url, now = row["url"], time.time()
        target = res.redirect_to
        enqueued = False
        if target and target != url and self.in_scope(target):
            enqueued = db.enqueue(self.conn, target, host_of(target), row["depth"])
        remove_document_for_url(self.conn, url)
        db.log_fetch(self.conn, url, "redirect", final_url=target, status_code=res.status, elapsed_ms=res.elapsed_ms,
                     error=None if target else "redirecionamento sem destino válido")
        db.finish_url(self.conn, url, status="done", next_fetch_at=now + self.s.recrawl_after,
                      http_status=res.status, error=f"redireciona para {target}" if target else None,
                      document_id=None, attempts=0)
        log.info("%s  %s -> %s%s", res.status, url, target, "" if enqueued else " (já conhecida ou fora do escopo)")

    def _handle_html(self, row: sqlite3.Row, res: FetchResult) -> None:
        url, host, depth, now = row["url"], row["host"], row["depth"], time.time()
        html = decode_html(res.body, res.headers)
        page = extract_page(html, url, max_links=self.s.max_links_per_page)

        # O documento fica registrado na URL canônica declarada pela página,
        # se ela estiver no escopo (evita "?page=1" e "/" virarem dois documentos).
        doc_url = url
        if page.canonical and page.canonical != url and domain_allowed(host_of(page.canonical), self.s.allowed_domains):
            doc_url = page.canonical

        doc_id = None
        if page.noindex:
            remove_document_for_url(self.conn, doc_url)
            outcome = "noindex"
        elif len(page.text) < self.s.min_text_chars:
            outcome = "too_short"
        else:
            outcome, doc_id = index_document(
                self.conn, doc_url, host_of(doc_url), page.title or doc_url, page.text,
                lang=page.lang, max_chars=self.s.max_text_chars, now=now,
            )

        new_links = 0
        if depth < self.s.max_depth and db.frontier_size(self.conn) < self.s.max_frontier:
            rows = [(link, host_of(link), depth + 1) for link in page.links if self.in_scope(link)]
            if page.canonical and doc_url != url:
                rows.append((page.canonical, host_of(page.canonical), depth))
            new_links = db.enqueue_many(self.conn, rows, now=now)

        headers = res.headers or httpx.Headers()
        db.log_fetch(self.conn, url, outcome, final_url=doc_url, status_code=res.status,
                     content_type=res.content_type, nbytes=len(res.body), elapsed_ms=res.elapsed_ms)
        db.finish_url(self.conn, url, status="done", next_fetch_at=now + self.s.recrawl_after, http_status=res.status,
                      etag=headers.get("etag"), last_modified=headers.get("last-modified"),
                      document_id=doc_id, attempts=0)
        log.info("%s  %-9s %s  (+%d links, %d ms)", res.status, outcome, url, new_links, res.elapsed_ms)


def decode_html(body: bytes, headers: httpx.Headers | None) -> str:
    """Decodifica pelo charset do cabeçalho, depois pelo <meta charset>, depois UTF-8."""
    charset = None
    if headers is not None:
        m = re.search(r"charset=([\w\-]+)", headers.get("content-type", ""), re.I)
        charset = m.group(1) if m else None
    if not charset:
        m = META_CHARSET.search(body[:4096])
        charset = m.group(1).decode("ascii", "ignore") if m else None
    for enc in (charset, "utf-8", "cp1252"):
        if not enc:
            continue
        try:
            return body.decode(enc)
        except (LookupError, UnicodeDecodeError):
            continue
    return body.decode("utf-8", errors="replace")


def main() -> None:
    parser = argparse.ArgumentParser(description="Crawler autônomo do buscador local.")
    parser.add_argument("--seed", action="append", default=[], help="URL inicial (pode repetir)")
    parser.add_argument("--max-pages", type=int, default=None, help="para depois de N páginas nesta execução")
    parser.add_argument("--until-idle", action="store_true", help="para quando não houver nada pronto na fila")
    parser.add_argument("--verbose", "-v", action="store_true")
    args = parser.parse_args()

    logging.basicConfig(level=logging.DEBUG if args.verbose else logging.INFO,
                        format="%(asctime)s %(levelname)-5s %(message)s", datefmt="%H:%M:%S")
    logging.getLogger("httpx").setLevel(logging.WARNING)

    settings = load_settings()
    if args.max_pages is not None:
        from dataclasses import replace
        settings = replace(settings, max_pages_per_run=args.max_pages)

    conn = db.connect(settings.db_path)
    db.init_db(conn)
    crawler = Crawler(settings, conn)
    if args.seed:
        crawler.add_seeds(args.seed)

    async def runner() -> None:
        loop = asyncio.get_running_loop()
        for sig in (signal.SIGINT, signal.SIGTERM):
            try:
                loop.add_signal_handler(sig, crawler.request_stop)
            except NotImplementedError:  # Windows: Ctrl+C cai no KeyboardInterrupt
                pass
        await crawler.run(until_idle=args.until_idle)

    try:
        asyncio.run(runner())
    except KeyboardInterrupt:
        crawler._release_own_claims()
    finally:
        log.info("Resumo: %s", db.stats(conn))
        conn.close()


if __name__ == "__main__":
    main()
