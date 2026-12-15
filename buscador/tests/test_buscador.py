"""Testes ponta a ponta contra um site falso servido localmente.

O site tem robots.txt, página duplicada, redirecionamento, noindex, arquivo
não-HTML, 404 e uma página com ETag (para testar o GET condicional do
re-rastreamento). Nada sai para a internet.
"""

from __future__ import annotations

import asyncio
import sys
import threading
import time
from dataclasses import replace
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

import db  # noqa: E402
from config import Settings  # noqa: E402
from crawler import Crawler, decode_html  # noqa: E402
from indexer import content_hash, domain_allowed, extract_page, normalize_url  # noqa: E402

LOREM = (
    "O rastreador percorre páginas, extrai o texto limpo e grava tudo num índice invertido. "
    "Cada documento é ranqueado com BM25, que considera a frequência do termo e o tamanho do texto. "
)


def page(title: str, body: str, links: list[str] = (), head: str = "") -> bytes:
    anchors = "".join(f'<li><a href="{href}">{href}</a></li>' for href in links)
    return (
        f"<!doctype html><html lang='pt-BR'><head><meta charset='utf-8'><title>{title}</title>{head}</head>"
        f"<body><nav><a href='/'>Início</a></nav><main><h1>{title}</h1><p>{body}</p><ul>{anchors}</ul></main>"
        f"<footer>Rodapé do site</footer></body></html>"
    ).encode()


SITE: dict[str, tuple[int, dict[str, str], bytes]] = {
    "/robots.txt": (200, {"Content-Type": "text/plain"}, b"User-agent: *\nDisallow: /privado/\n"),
    "/": (200, {"Content-Type": "text/html; charset=utf-8"}, page(
        "Página inicial", LOREM * 2,
        ["/motor", "/cozinha", "/copia-motor", "/privado/segredo", "/antiga", "/sem-indice",
         "/dados.txt", "/manual.pdf", "/sumiu", "/busca?q=motor", "/login", "/motor#secao", "/motor?utm_source=x", "http://outro.example/fora"],
    )),
    "/motor": (200, {"Content-Type": "text/html; charset=utf-8", "ETag": '"v1"'}, page(
        "Motor de busca", "Um motor de busca local usa índice invertido. " + LOREM * 3, ["/cozinha"],
    )),
    # Mesmo texto de /motor: deve ser reconhecido como duplicado.
    "/copia-motor": (200, {"Content-Type": "text/html; charset=utf-8"}, page(
        "Motor de busca", "Um motor de busca local usa índice invertido. " + LOREM * 3, ["/cozinha"],
    )),
    "/cozinha": (200, {"Content-Type": "text/html; charset=utf-8"}, page(
        "Receitas de cozinha", "Bolo de cenoura com cobertura de chocolate. Esta receita cita motor só uma vez. "
        + "Misture a farinha, os ovos e o açúcar, e asse por quarenta minutos. " * 6 + "<script>alert(1)</script>",
    )),
    "/privado/segredo": (200, {"Content-Type": "text/html"}, page("Segredo", "não deveria ser visitada " * 30)),
    "/antiga": (301, {"Location": "/cozinha"}, b""),
    "/sem-indice": (200, {"Content-Type": "text/html"}, page(
        "Sem índice", "página que pede para não ser indexada. " * 20, ["/escondida"],
        head='<meta name="robots" content="noindex">',
    )),
    "/escondida": (200, {"Content-Type": "text/html"}, page("Escondida", "achada por link de página noindex. " * 20)),
    "/dados.txt": (200, {"Content-Type": "text/plain"}, b"texto puro " * 50),
    "/sumiu": (404, {"Content-Type": "text/html"}, b"<h1>404</h1>"),
}


class Handler(BaseHTTPRequestHandler):
    requests: list[tuple[float, str, dict]] = []

    def do_GET(self):  # noqa: N802
        Handler.requests.append((time.time(), self.path, dict(self.headers)))
        path = self.path.split("?")[0]
        status, headers, body = SITE.get(path, (404, {"Content-Type": "text/html"}, b"nada"))
        if path == "/motor" and self.headers.get("If-None-Match") == '"v1"':
            status, body = 304, b""
        self.send_response(status)
        for k, v in headers.items():
            self.send_header(k, v)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):  # silencia o log do servidor de teste
        pass


@pytest.fixture()
def site():
    Handler.requests = []
    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    yield f"http://127.0.0.1:{server.server_address[1]}"
    server.shutdown()


@pytest.fixture()
def settings(tmp_path, site, monkeypatch):
    monkeypatch.setenv("NO_PROXY", "127.0.0.1,localhost")
    return replace(
        Settings(),
        db_path=tmp_path / "test.db",
        seeds=[site + "/"],
        allowed_domains=["127.0.0.1"],
        max_depth=3,
        concurrency=4,
        per_host_delay=0.15,
        min_text_chars=100,
        idle_sleep=0.2,
        retry_backoff=1.0,
    )


def crawl(settings: Settings, **kwargs) -> Crawler:
    conn = db.connect(settings.db_path)
    db.init_db(conn)
    crawler = Crawler(settings, conn)
    asyncio.run(crawler.run(until_idle=True, **kwargs))
    return crawler


def outcomes(conn) -> dict[str, str]:
    return {r["url"].split("/", 3)[-1]: r["outcome"] for r in conn.execute("SELECT url, outcome FROM fetches ORDER BY id")}


# ---------------------------------------------------------------------------
# Unidades
# ---------------------------------------------------------------------------

def test_normalize_url():
    assert normalize_url("HTTP://Example.COM:80/a//b?utm_source=x&b=2&a=1#frag") == "http://example.com/a/b?a=1&b=2"
    assert normalize_url("../x", "https://site.com/a/b/c") == "https://site.com/a/x"
    assert normalize_url("https://site.com") == "https://site.com/"
    assert normalize_url("https://site.com:8443/p") == "https://site.com:8443/p"
    assert normalize_url("mailto:a@b.com") is None
    assert normalize_url("javascript:alert(1)") is None
    assert normalize_url("https://site.com/foto.JPG") is None
    assert domain_allowed("docs.python.org", ["python.org"])
    assert not domain_allowed("python.org.evil.com", ["python.org"])


def test_extract_and_hash():
    html = page("Título", LOREM * 3, ["/x", "mailto:a@b"], head='<link rel="canonical" href="/canon">').decode()
    p = extract_page(html, "https://site.com/pagina")
    assert p.title == "Título"
    assert "índice invertido" in p.text and "Rodapé" not in p.text
    assert p.links == ["https://site.com/", "https://site.com/x"]  # o mailto: fica de fora
    assert p.canonical == "https://site.com/canon"
    assert p.lang == "pt"
    assert content_hash("A  b\nc") == content_hash("a b c")


def test_decode_html_meta_charset():
    body = '<meta charset="iso-8859-1"><p>ação</p>'.encode("latin-1")
    assert "ação" in decode_html(body, None)


def test_build_match_is_safe():
    import api
    assert api.build_match('motor AND -busca NEAR(x) "frase exata" pyth*') == \
        '"motor" AND "AND" AND "busca" AND "NEAR" AND "x" AND "frase exata" AND "pyth"*'
    assert api.build_match("a OR b", "any") == '"a" OR "OR" OR "b"'
    assert api.build_match("!!! ???") is None


# ---------------------------------------------------------------------------
# Crawler ponta a ponta
# ---------------------------------------------------------------------------

def test_crawl_end_to_end(settings, site):
    crawler = crawl(settings)
    conn = crawler.conn
    out = outcomes(conn)

    paths = [p for _, p, _ in Handler.requests]
    assert "/robots.txt" in paths
    assert not any(p.startswith("/privado/") for p in paths), "robots.txt não foi respeitado"
    assert "/manual.pdf" not in paths, "extensão não-HTML não deveria nem ser requisitada"
    assert not any(p.startswith(("/busca", "/login")) for p in paths), "padrões de exclusão ignorados"
    assert paths.count("/motor") == 1, "fragmento e utm_* deveriam virar a mesma URL"

    assert out["motor"] == "indexed"
    assert out["copia-motor"] == "duplicate"
    assert out["privado/segredo"] == "robots_blocked"
    assert out["antiga"] == "redirect"
    assert out["sem-indice"] == "noindex"
    assert out["escondida"] == "indexed", "links de página noindex (sem nofollow) devem ser seguidos"
    assert out["dados.txt"] == "not_html"
    assert out["sumiu"] == "http_error"

    docs = {r["url"].rsplit("/", 1)[-1]: r for r in conn.execute("SELECT * FROM documents")}
    assert set(docs) == {"", "motor", "cozinha", "escondida"}
    assert "<script>" not in docs["cozinha"]["body"]
    # Fora do domínio permitido não entra na fila.
    assert conn.execute("SELECT count(*) FROM frontier WHERE host LIKE 'outro.example%'").fetchone()[0] == 0

    # Cortesia: requisições ao mesmo host respeitam o intervalo mínimo.
    times = sorted(t for t, _, _ in Handler.requests)
    gaps = [b - a for a, b in zip(times, times[1:])]
    assert min(gaps) >= settings.per_host_delay * 0.9, f"intervalo menor que o configurado: {min(gaps):.3f}s"
    # User-Agent identificável.
    assert all(h.get("User-Agent", "").startswith("BuscadorLocalBot") for _, _, h in Handler.requests)

    st = db.stats(conn)
    assert st["documents_indexed"] == 4 and st["frontier"]["in_progress"] == 0


def test_resume_after_interruption(settings, site):
    first = crawl(replace(settings, max_pages_per_run=3))
    done_first = first.conn.execute("SELECT count(*) FROM frontier WHERE status != 'queued'").fetchone()[0]
    assert 3 <= done_first <= 3 + settings.concurrency
    assert first.conn.execute("SELECT count(*) FROM frontier WHERE status = 'in_progress'").fetchone()[0] == 0
    first.conn.close()

    # Simula queda no meio: uma URL presa em "in_progress" há muito tempo.
    conn = db.connect(settings.db_path)
    conn.execute("UPDATE frontier SET status = 'in_progress', claimed_at = 0 WHERE url LIKE '%/cozinha'")
    conn.commit()
    conn.close()

    second = crawl(settings)
    paths = [p for _, p, _ in Handler.requests]
    assert paths.count("/") == 1, "a seed não deveria ser baixada de novo ao retomar"
    assert paths.count("/robots.txt") == 1, "robots.txt deveria vir do cache no banco"
    assert second.conn.execute("SELECT count(*) FROM documents").fetchone()[0] == 4


def test_recrawl_uses_conditional_get(settings, site):
    crawler = crawl(settings)
    conn = crawler.conn
    # Faz o prazo de re-rastreamento vencer só para /motor.
    conn.execute("UPDATE frontier SET next_fetch_at = 0 WHERE url LIKE '%/motor'")
    conn.commit()
    Handler.requests = []
    crawler2 = crawl(settings)
    reqs = [(p, h) for _, p, h in Handler.requests]
    assert [p for p, _ in reqs] == ["/motor"]
    assert reqs[0][1].get("If-None-Match") == '"v1"'
    last = crawler2.conn.execute("SELECT outcome, status_code FROM fetches ORDER BY id DESC LIMIT 1").fetchone()
    assert (last["outcome"], last["status_code"]) == ("unchanged", 304)
    assert crawler2.conn.execute("SELECT count(*) FROM documents").fetchone()[0] == 4


def test_gone_page_leaves_index(settings, site):
    crawler = crawl(settings)
    conn = crawler.conn
    SITE["/escondida"], saved = (410, {"Content-Type": "text/html"}, b"gone"), SITE["/escondida"]
    try:
        conn.execute("UPDATE frontier SET next_fetch_at = 0 WHERE url LIKE '%/escondida'")
        conn.commit()
        crawler2 = crawl(settings)
        assert crawler2.conn.execute("SELECT count(*) FROM documents WHERE url LIKE '%/escondida'").fetchone()[0] == 0
        assert crawler2.conn.execute("SELECT count(*) FROM docs_fts WHERE docs_fts MATCH 'escondida'").fetchone()[0] == 0
    finally:
        SITE["/escondida"] = saved


# ---------------------------------------------------------------------------
# API
# ---------------------------------------------------------------------------

def test_api_search_and_status(settings, site, monkeypatch):
    crawl(settings)
    import api
    from fastapi.testclient import TestClient

    monkeypatch.setattr(api, "settings", settings)
    with TestClient(api.app) as client:
        r = client.get("/search", params={"q": "motor"})
        assert r.status_code == 200
        data = r.json()
        urls = [x["url"].rsplit("/", 1)[-1] for x in data["results"]]
        # "motor" no título pesa mais que "motor" só no corpo.
        assert urls[0] == "motor" and "cozinha" in urls
        assert "<mark>Motor</mark>" in data["results"][0]["title_html"]
        assert "<mark>" in data["results"][0]["snippet_html"]

        # Sem acento acha com acento (remove_diacritics).
        assert client.get("/search", params={"q": "indice invertido"}).json()["total"] >= 1
        # Frase exata e prefixo.
        assert client.get("/search", params={"q": '"bolo de cenoura"'}).json()["total"] == 1
        assert client.get("/search", params={"q": "cenour*"}).json()["total"] == 1
        # Operadores digitados não quebram a consulta.
        assert client.get("/search", params={"q": 'motor" OR NEAR( -'}).status_code == 200
        # Nenhum doc tem os dois termos: cai para "qualquer termo".
        r2 = client.get("/search", params={"q": "cenoura xyzinexistente"}).json()
        assert r2["mode"] == "any" and r2["total"] == 1
        # O texto do snippet é escapado: HTML da página nunca vira tag.
        r3 = client.get("/search", params={"q": "alert"}).json()
        assert all("<script" not in x["snippet_html"] for x in r3["results"])
        assert client.get("/search", params={"q": "!!!"}).status_code == 400

        st = client.get("/status").json()
        assert st["documents_indexed"] == 4 and st["frontier"]["total"] > 4
        assert "Buscador local" in client.get("/").text


def test_exportar_indice_estatico(settings, site):
    import json

    from exportar import exportar

    crawler = crawl(settings)
    dados = exportar(crawler.conn, max_chars=80)
    json.dumps(dados, ensure_ascii=False)  # precisa ser serializável
    assert dados["versao"] == 2
    assert dados["stats"]["documents_exported"] == len(dados["docs"]) == 4
    motor = next(d for d in dados["docs"] if d["u"].endswith("/motor"))
    assert motor["t"] and motor["h"]
    assert sum(len(p) for p in motor["p"]) <= 80, "o texto deveria ser cortado em max_chars"
    assert "<script>" not in json.dumps(dados)


def test_trechos_cortam_em_frase():
    from exportar import trechos

    texto = "Primeira frase do texto. " * 100
    ps = trechos(texto, 6000, tam=300)
    assert len(ps) > 1
    assert all(len(p) <= 300 for p in ps)
    assert all(p.endswith(".") for p in ps)
    assert " ".join(ps) == " ".join(texto.split())
