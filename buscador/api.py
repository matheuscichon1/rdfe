"""API de busca (FastAPI) e página HTML mínima.

    GET /                   página de busca no navegador
    GET /search?q=...       resultados ranqueados por BM25 (título pesa mais)
    GET /status             métricas: documentos indexados, fila, últimas visitas

Rodar:
    uvicorn api:app --port 8000
"""

from __future__ import annotations

import html
import re
import sqlite3
import time
from contextlib import asynccontextmanager
from typing import Iterator

from fastapi import Depends, FastAPI, HTTPException, Query
from fastapi.responses import HTMLResponse

import db
from config import load_settings

settings = load_settings()

# Marcadores que o FTS5 coloca em volta dos termos encontrados. São caracteres
# de controle (não aparecem em texto de página), então dá para escapar o HTML
# do trecho inteiro e só depois trocá-los por <mark>.
HL_START, HL_END = "\x02", "\x03"


@asynccontextmanager
async def lifespan(_app: FastAPI):
    conn = db.connect(settings.db_path)
    db.init_db(conn)  # a API pode subir antes do crawler
    conn.close()
    yield


app = FastAPI(title="Buscador local", version="1.0", lifespan=lifespan)


def get_conn() -> Iterator[sqlite3.Connection]:
    # Uma conexão por requisição: SQLite em WAL aguenta leituras paralelas
    # enquanto o crawler escreve.
    conn = db.connect(settings.db_path)
    try:
        yield conn
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Consulta FTS5
# ---------------------------------------------------------------------------

TOKEN = re.compile(r'"([^"]+)"|([\w][\w\-\.]*\*?)', re.UNICODE)


def build_match(query: str, mode: str = "all") -> str | None:
    """Transforma o texto digitado numa expressão MATCH segura.

    - "frase entre aspas" vira busca de frase;
    - palavra terminada em * vira busca por prefixo (pyth*);
    - todo o resto vira termo entre aspas, então nada do que o usuário
      digitar é interpretado como operador do FTS5 (AND, NEAR, :, -, ...).
    mode="all" exige todos os termos; mode="any" aceita qualquer um.
    """
    parts: list[str] = []
    for phrase, word in TOKEN.findall(query):
        if phrase:
            words = re.findall(r"\w+", phrase, re.UNICODE)
            if words:
                parts.append('"' + " ".join(words) + '"')
            continue
        prefix = word.endswith("*")
        words = re.findall(r"\w+", word, re.UNICODE)
        if not words:
            continue
        term = '"' + " ".join(words) + '"'
        if prefix and len(words) == 1 and len(words[0]) >= 2:
            term += "*"
        parts.append(term)
    if not parts:
        return None
    parts = parts[:20]
    return (" OR " if mode == "any" else " AND ").join(parts)


def render_highlight(text: str | None) -> str:
    """Escapa o HTML e só então troca os marcadores por <mark>."""
    escaped = html.escape(text or "")
    return escaped.replace(HL_START, "<mark>").replace(HL_END, "</mark>")


def run_search(conn: sqlite3.Connection, match: str, limit: int, offset: int) -> tuple[int, list[dict]]:
    total = conn.execute("SELECT count(*) FROM docs_fts WHERE docs_fts MATCH ?", (match,)).fetchone()[0]
    rows = conn.execute(
        f"""
        SELECT d.id, d.url, d.host, d.updated_at,
               bm25(docs_fts, ?, ?) AS score,
               highlight(docs_fts, 0, '{HL_START}', '{HL_END}') AS title_hl,
               snippet(docs_fts, 1, '{HL_START}', '{HL_END}', '…', 32) AS snippet_hl
        FROM docs_fts
        JOIN documents d ON d.id = docs_fts.rowid
        WHERE docs_fts MATCH ?
        ORDER BY score
        LIMIT ? OFFSET ?
        """,
        (settings.weight_title, settings.weight_body, match, limit, offset),
    ).fetchall()
    results = [
        {
            "id": r["id"],
            "url": r["url"],
            "host": r["host"],
            "title_html": render_highlight(r["title_hl"]) or html.escape(r["url"]),
            "snippet_html": render_highlight(r["snippet_hl"]),
            # bm25() do SQLite é negativo: quanto menor, mais relevante.
            "score": round(-r["score"], 6),
            "updated_at": r["updated_at"],
        }
        for r in rows
    ]
    return total, results


@app.get("/search")
def search(
    q: str = Query(..., min_length=1, max_length=300, description="Termos da busca"),
    limit: int = Query(10, ge=1, le=50),
    offset: int = Query(0, ge=0, le=1000),
    conn: sqlite3.Connection = Depends(get_conn),
) -> dict:
    started = time.perf_counter()
    match = build_match(q, "all")
    if match is None:
        raise HTTPException(status_code=400, detail="Digite pelo menos uma palavra.")
    mode = "all"
    try:
        total, results = run_search(conn, match, limit, offset)
        if total == 0:
            # Nenhum documento tem todos os termos: tenta com qualquer um deles.
            any_match = build_match(q, "any")
            if any_match and any_match != match:
                total, results = run_search(conn, any_match, limit, offset)
                mode, match = "any", any_match
    except sqlite3.OperationalError as exc:
        raise HTTPException(status_code=400, detail=f"Consulta inválida: {exc}") from exc
    return {
        "query": q,
        "match": match,
        "mode": mode,
        "total": total,
        "limit": limit,
        "offset": offset,
        "took_ms": round((time.perf_counter() - started) * 1000, 2),
        "results": results,
    }


@app.get("/status")
def status(conn: sqlite3.Connection = Depends(get_conn)) -> dict:
    data = db.stats(conn)
    data["db_path"] = str(settings.db_path)
    data["db_size_bytes"] = settings.db_path.stat().st_size if settings.db_path.exists() else 0
    return data


# ---------------------------------------------------------------------------
# Página HTML
# ---------------------------------------------------------------------------

PAGE = """<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Buscador local</title>
<style>
  :root { --tinta:#1b1f24; --grafite:#5b636b; --linha:#d9dde1; --link:#1a4fb5; --marca:#fff0b3; }
  * { box-sizing: border-box; }
  body { margin: 0; font: 16px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; color: var(--tinta); background: #fbfbfa; }
  main { max-width: 46rem; margin: 0 auto; padding: 2.5rem 1.25rem 4rem; }
  h1 { margin: 0 0 1rem; font-size: 1.25rem; letter-spacing: -0.01em; }
  form { display: flex; gap: .5rem; }
  input[type=search] { flex: 1; min-width: 0; padding: .65rem .8rem; font: inherit; border: 1px solid var(--linha); border-radius: 6px; background: #fff; }
  input[type=search]:focus { outline: 2px solid var(--link); outline-offset: 1px; }
  button { padding: .65rem 1.1rem; font: inherit; font-weight: 600; color: #fff; background: var(--link); border: 0; border-radius: 6px; cursor: pointer; }
  button:disabled { opacity: .5; cursor: default; }
  .meta { margin: .75rem 0 1.25rem; font-size: .85rem; color: var(--grafite); min-height: 1.3em; }
  ol { list-style: none; margin: 0; padding: 0; }
  li { padding: .9rem 0; border-top: 1px solid var(--linha); }
  li a.titulo { font-size: 1.05rem; font-weight: 600; color: var(--link); text-decoration: none; }
  li a.titulo:hover { text-decoration: underline; }
  .url { font-size: .8rem; color: #1e7a45; overflow-wrap: anywhere; }
  .trecho { margin: .25rem 0 0; font-size: .92rem; color: #333a40; }
  mark { background: var(--marca); color: inherit; padding: 0 .1em; border-radius: 2px; }
  .paginas { display: flex; justify-content: space-between; margin-top: 1.25rem; }
  .paginas[hidden] { display: none; }
  .paginas button { background: #fff; color: var(--link); border: 1px solid var(--linha); }
  footer { margin-top: 2.5rem; font-size: .8rem; color: var(--grafite); }
</style>
</head>
<body>
<main>
  <h1>Buscador local</h1>
  <form id="f" role="search">
    <label for="q" style="position:absolute;left:-9999px">Buscar</label>
    <input id="q" name="q" type="search" placeholder='Busque por palavras, "frases exatas" ou prefixos como pyth*' autocomplete="off" autofocus>
    <button type="submit">Buscar</button>
  </form>
  <p class="meta" id="meta" aria-live="polite"></p>
  <ol id="res"></ol>
  <div class="paginas" id="pag" hidden>
    <button type="button" id="prev">Anteriores</button>
    <button type="button" id="next">Próximos</button>
  </div>
  <footer id="status">Carregando o estado do índice…</footer>
</main>
<script>
const LIMIT = 10;
let state = { q: "", offset: 0, total: 0 };
const $ = (id) => document.getElementById(id);

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

async function search(q, offset) {
  state = { ...state, q, offset };
  const url = new URL("/search", location.href);
  url.searchParams.set("q", q);
  url.searchParams.set("limit", LIMIT);
  url.searchParams.set("offset", offset);
  history.replaceState(null, "", `?q=${encodeURIComponent(q)}${offset ? `&p=${offset / LIMIT + 1}` : ""}`);
  $("meta").textContent = "Buscando…";
  const resp = await fetch(url);
  const data = await resp.json();
  if (!resp.ok) {
    $("meta").textContent = data.detail || "Não foi possível buscar.";
    $("res").innerHTML = "";
    $("pag").hidden = true;
    return;
  }
  state.total = data.total;
  const fim = Math.min(offset + data.results.length, data.total);
  $("meta").textContent = data.total === 0
    ? "Nada encontrado. Tente outras palavras ou deixe o crawler indexar mais páginas."
    : `${data.total} resultado(s)${data.mode === "any" ? " com pelo menos um dos termos" : ""}, ${offset + 1}–${fim}, em ${data.took_ms} ms`;
  // title_html e snippet_html já vêm escapados do servidor, só com <mark>.
  $("res").innerHTML = data.results.map((r) => `
    <li>
      <a class="titulo" href="${esc(r.url)}" target="_blank" rel="noopener noreferrer">${r.title_html}</a>
      <div class="url">${esc(r.url)}</div>
      <p class="trecho">${r.snippet_html}</p>
    </li>`).join("");
  $("pag").hidden = data.total <= LIMIT;
  $("prev").disabled = offset === 0;
  $("next").disabled = fim >= data.total;
}

async function loadStatus() {
  try {
    const s = await (await fetch("/status")).json();
    const f = s.frontier;
    $("status").textContent = `${s.documents_indexed} páginas indexadas · ${f.queued} na fila (${f.ready_now} prontas) · ${f.done} visitadas · ${s.hosts_known} site(s)`;
  } catch (_) {
    $("status").textContent = "Estado do índice indisponível.";
  }
}

$("f").addEventListener("submit", (e) => {
  e.preventDefault();
  const q = $("q").value.trim();
  if (q) search(q, 0);
});
$("prev").addEventListener("click", () => search(state.q, Math.max(0, state.offset - LIMIT)));
$("next").addEventListener("click", () => search(state.q, state.offset + LIMIT));

const params = new URLSearchParams(location.search);
if (params.get("q")) {
  $("q").value = params.get("q");
  search(params.get("q"), ((parseInt(params.get("p") || "1", 10) || 1) - 1) * LIMIT);
}
loadStatus();
setInterval(loadStatus, 15000);
</script>
</body>
</html>
"""


@app.get("/", response_class=HTMLResponse)
def home() -> str:
    return PAGE
