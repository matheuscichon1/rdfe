"""Indexador: normalização de URLs, extração de texto limpo e gravação no FTS5.

O crawler chama `extract_page()` com o HTML baixado e depois
`index_document()` com o resultado. A deduplicação é por SHA-256 do texto
limpo: duas URLs com o mesmo conteúdo viram um documento só.
"""

from __future__ import annotations

import hashlib
import re
import sqlite3
import time
from dataclasses import dataclass, field
from urllib.parse import parse_qsl, urlencode, urljoin, urlsplit, urlunsplit

from bs4 import BeautifulSoup

try:  # trafilatura dá um texto bem mais limpo (tira menu, rodapé, anúncios)
    import trafilatura
except ImportError:  # pragma: no cover - o fallback com BeautifulSoup cobre
    trafilatura = None

# ---------------------------------------------------------------------------
# URLs
# ---------------------------------------------------------------------------

# Parâmetros de rastreamento que só geram URLs duplicadas.
TRACKING_PARAMS = re.compile(r"^(utm_\w+|fbclid|gclid|dclid|msclkid|mc_cid|mc_eid|_ga|yclid|ref_src)$", re.I)
# Extensões que certamente não são HTML: nem entram na fila.
SKIP_EXTENSIONS = re.compile(
    r"\.(?:jpe?g|png|gif|webp|svg|ico|bmp|tiff?|mp[34]|m4a|wav|ogg|avi|mov|mkv|webm|"
    r"zip|gz|tgz|bz2|xz|7z|rar|tar|exe|msi|dmg|iso|bin|apk|deb|rpm|"
    r"pdf|docx?|xlsx?|pptx?|odt|ods|csv|json|xml|rss|atom|css|js|woff2?|ttf|eot)$",
    re.I,
)
DEFAULT_PORTS = {"http": 80, "https": 443}


def normalize_url(url: str, base: str | None = None) -> str | None:
    """Forma canônica de uma URL, ou None se não for rastreável.

    - resolve relativa contra `base`;
    - só http/https; tira fragmento (#...), porta padrão e parâmetros de
      rastreamento; host em minúsculas; ordena a query string;
    - caminho vazio vira "/".
    """
    if not url:
        return None
    url = url.strip()
    if base:
        url = urljoin(base, url)
    try:
        parts = urlsplit(url)
    except ValueError:
        return None
    scheme = parts.scheme.lower()
    if scheme not in DEFAULT_PORTS or not parts.hostname:
        return None
    host = parts.hostname.lower().rstrip(".")
    try:
        port = parts.port
    except ValueError:
        return None
    netloc = host if port in (None, DEFAULT_PORTS[scheme]) else f"{host}:{port}"
    path = re.sub(r"/{2,}", "/", parts.path or "/")
    if SKIP_EXTENSIONS.search(path):
        return None
    query_pairs = [(k, v) for k, v in parse_qsl(parts.query, keep_blank_values=True) if not TRACKING_PARAMS.match(k)]
    query = urlencode(sorted(query_pairs), doseq=True)
    return urlunsplit((scheme, netloc, path, query, ""))


def host_of(url: str) -> str:
    """Host com porta (se não for a padrão): é a chave de cortesia e de robots.txt."""
    return urlsplit(url).netloc.lower()


def domain_allowed(host: str, allowed_domains: list[str]) -> bool:
    if not allowed_domains:
        return True
    hostname = host.split(":")[0]
    return any(hostname == d or hostname.endswith("." + d) for d in allowed_domains)


# ---------------------------------------------------------------------------
# Extração
# ---------------------------------------------------------------------------

@dataclass
class ExtractedPage:
    title: str
    text: str
    links: list[str] = field(default_factory=list)
    canonical: str | None = None
    lang: str | None = None
    noindex: bool = False
    nofollow: bool = False


def _clean_whitespace(text: str) -> str:
    text = re.sub(r"[ \t\r\f\v ]+", " ", text)
    text = re.sub(r"\n\s*\n+", "\n\n", text)
    return text.strip()


def _fallback_text(soup: BeautifulSoup) -> str:
    """Texto visível sem scripts, estilos e blocos de navegação."""
    for tag in soup(["script", "style", "noscript", "template", "svg", "nav", "header", "footer", "aside", "form", "iframe"]):
        tag.decompose()
    main = soup.find("main") or soup.find("article") or soup.body or soup
    return main.get_text("\n", strip=True)


def extract_page(html: str, url: str, *, max_links: int = 200) -> ExtractedPage:
    soup = BeautifulSoup(html, "lxml")

    # Diretivas de robôs na própria página.
    robots_meta = " ".join(
        (m.get("content") or "").lower()
        for m in soup.find_all("meta", attrs={"name": re.compile(r"^(robots|buscadorlocalbot)$", re.I)})
    )
    noindex = "noindex" in robots_meta or "none" in robots_meta
    nofollow = "nofollow" in robots_meta or "none" in robots_meta

    # <base href> muda a base dos links relativos.
    base_tag = soup.find("base", href=True)
    base_url = urljoin(url, base_tag["href"]) if base_tag else url

    title = ""
    if soup.title and soup.title.string:
        title = soup.title.string
    else:
        og = soup.find("meta", attrs={"property": "og:title"})
        h1 = soup.find("h1")
        title = (og.get("content") if og else None) or (h1.get_text(" ", strip=True) if h1 else "")
    title = _clean_whitespace(title)[:300]

    canonical = None
    link_canonical = soup.find("link", rel=lambda v: v and "canonical" in (v if isinstance(v, list) else [v]), href=True)
    if link_canonical:
        canonical = normalize_url(link_canonical["href"], base_url)

    html_tag = soup.find("html")
    lang = None
    if html_tag and html_tag.get("lang"):
        lang = html_tag["lang"].split("-")[0].strip().lower() or None

    links: list[str] = []
    if not nofollow:
        seen: set[str] = set()
        for a in soup.find_all("a", href=True):
            rel = a.get("rel") or []
            if "nofollow" in [r.lower() for r in rel]:
                continue
            norm = normalize_url(a["href"], base_url)
            if norm and norm not in seen:
                seen.add(norm)
                links.append(norm)
                if len(links) >= max_links:
                    break

    text = ""
    if trafilatura is not None:
        text = trafilatura.extract(
            html,
            url=url,
            include_comments=False,
            include_tables=True,
            include_links=False,
            favor_recall=True,
            # deduplicate=True não: o cache dele é global entre páginas e
            # apagaria o texto de páginas repetidas antes do hash SHA-256.
        ) or ""
    if len(text) < 200:
        # trafilatura descarta páginas curtas ou tipo índice; o fallback pega o texto visível.
        fallback = _fallback_text(soup)
        if len(fallback) > len(text):
            text = fallback

    return ExtractedPage(
        title=title,
        text=_clean_whitespace(text),
        links=links,
        canonical=canonical,
        lang=lang,
        noindex=noindex,
        nofollow=nofollow,
    )


# ---------------------------------------------------------------------------
# Gravação no índice
# ---------------------------------------------------------------------------

def content_hash(text: str) -> str:
    """SHA-256 do texto normalizado (espaços e caixa não contam)."""
    normalized = re.sub(r"\s+", " ", text).strip().lower()
    return hashlib.sha256(normalized.encode("utf-8")).hexdigest()


def index_document(
    conn: sqlite3.Connection,
    url: str,
    host: str,
    title: str,
    body: str,
    *,
    lang: str | None = None,
    max_chars: int = 200_000,
    now: float | None = None,
) -> tuple[str, int]:
    """Insere ou atualiza um documento. Devolve (resultado, id do documento).

    resultado:
      indexed    documento novo
      updated    mesma URL, conteúdo mudou
      unchanged  mesma URL, mesmo conteúdo
      duplicate  conteúdo idêntico ao de outra URL (o id devolvido é o dela)
    """
    now = time.time() if now is None else now
    body = body[:max_chars]
    digest = content_hash(body)

    same_hash = conn.execute("SELECT id, url FROM documents WHERE content_hash = ?", (digest,)).fetchone()
    existing = conn.execute("SELECT id, content_hash, title FROM documents WHERE url = ?", (url,)).fetchone()

    if existing and existing["content_hash"] == digest:
        if existing["title"] != title:
            conn.execute("UPDATE documents SET title = ?, updated_at = ? WHERE id = ?", (title, now, existing["id"]))
            return "updated", existing["id"]
        conn.execute("UPDATE documents SET updated_at = ? WHERE id = ?", (now, existing["id"]))
        return "unchanged", existing["id"]

    if same_hash and (not existing or same_hash["id"] != existing["id"]):
        # Outra URL já tem exatamente este texto. Se esta URL tinha um
        # documento antigo (conteúdo mudou e ficou igual ao de outra), ele sai.
        if existing:
            remove_document(conn, existing["id"])
        return "duplicate", same_hash["id"]

    if existing:
        conn.execute(
            "UPDATE documents SET title = ?, body = ?, content_hash = ?, lang = ?, updated_at = ? WHERE id = ?",
            (title, body, digest, lang, now, existing["id"]),
        )
        return "updated", existing["id"]

    cur = conn.execute(
        "INSERT INTO documents (url, host, title, body, content_hash, lang, first_indexed_at, updated_at) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        (url, host, title, body, digest, lang, now, now),
    )
    return "indexed", cur.lastrowid


def remove_document(conn: sqlite3.Connection, doc_id: int) -> None:
    """Tira um documento do índice (o gatilho limpa o FTS5)."""
    conn.execute("UPDATE frontier SET document_id = NULL WHERE document_id = ?", (doc_id,))
    conn.execute("DELETE FROM documents WHERE id = ?", (doc_id,))


def remove_document_for_url(conn: sqlite3.Connection, url: str) -> bool:
    """Página sumiu (404/410) ou passou a pedir noindex: sai do índice."""
    row = conn.execute("SELECT id FROM documents WHERE url = ?", (url,)).fetchone()
    if not row:
        return False
    remove_document(conn, row["id"])
    return True


def optimize_index(conn: sqlite3.Connection) -> None:
    """Junta os segmentos do FTS5 (rodar de vez em quando deixa a busca mais rápida)."""
    conn.execute("INSERT INTO docs_fts(docs_fts) VALUES ('optimize')")
    conn.commit()
