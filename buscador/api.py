"""API de busca (FastAPI). A busca para pessoas fica no modo Perguntar do revisor.

    GET /                   página de busca no navegador
    GET /search?q=...       resultados ranqueados por BM25 (título pesa mais)
    GET /status             métricas: documentos indexados, fila, últimas visitas

Rodar:
    uvicorn api:app --port 8000
"""

from __future__ import annotations

import html
import os
import re
import sqlite3
import time
from contextlib import asynccontextmanager
from typing import Iterator

from fastapi import Depends, FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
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

# Libera a bancada publicada no GitHub Pages a chamar esta API local.
# BUSCADOR_CORS_ORIGINS aceita outras origens, separadas por vírgula.
CORS_ORIGINS = [o.strip() for o in os.environ.get("BUSCADOR_CORS_ORIGINS", "https://matheuscichon1.github.io").split(",") if o.strip()]
app.add_middleware(CORSMiddleware, allow_origins=CORS_ORIGINS, allow_methods=["GET"], allow_headers=["*"])


@app.middleware("http")
async def private_network_access(request, call_next):
    # O Chrome pede este cabeçalho antes de deixar um site público (o Pages)
    # chamar um endereço local (localhost).
    if request.method == "OPTIONS" and request.headers.get("access-control-request-private-network"):
        response = await call_next(request)
        response.headers["Access-Control-Allow-Private-Network"] = "true"
        return response
    return await call_next(request)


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

# A busca para pessoas fica no modo Perguntar do revisor (docs/index.html),
# que lê o índice exportado. Aqui a raiz só aponta para lá e para a API.
PAGE = """<!doctype html><meta charset="utf-8"><title>Buscador local</title>
<p>Buscador local. A busca fica no modo Perguntar do revisor
(<a href="https://matheuscichon1.github.io/rdfe/">matheuscichon1.github.io/rdfe</a>).
API: <a href="/search?q=nota+fiscal">/search?q=</a> e <a href="/status">/status</a>.</p>"""


@app.get("/", response_class=HTMLResponse)
def home() -> str:
    return PAGE
