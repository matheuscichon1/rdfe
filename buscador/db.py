"""Banco SQLite: schema, conexão e operações de fila.

Uma única base guarda tudo, para que o crawler possa parar e voltar sem perder
nada:

    hosts      -> robots.txt em cache e próximo horário permitido por host
    frontier   -> fila de URLs (e histórico: uma URL visitada continua aqui,
                  com o horário do próximo re-rastreamento)
    fetches    -> log de cada visita (status HTTP, tipo, erro, duração)
    documents  -> páginas indexadas (texto limpo + hash para deduplicação)
    docs_fts   -> tabela virtual FTS5 sobre documents (title, body), mantida
                  por gatilhos

O modo WAL deixa a API ler enquanto o crawler escreve.
"""

from __future__ import annotations

import sqlite3
import time
from pathlib import Path

SCHEMA = """
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS hosts (
    host              TEXT PRIMARY KEY,          -- "www.python.org" (com porta se não for a padrão)
    robots_txt        TEXT,                      -- conteúdo bruto; NULL = nunca baixado
    robots_status     INTEGER,                   -- status HTTP do robots.txt (0 = erro de rede)
    robots_fetched_at REAL,                      -- epoch
    crawl_delay       REAL,                      -- Crawl-delay do robots.txt, se houver
    next_allowed_at   REAL NOT NULL DEFAULT 0    -- epoch: antes disso, não requisitar este host
);

-- Fila + histórico. status:
--   queued       aguardando (next_fetch_at diz quando pode ir)
--   in_progress  pego por um worker (claimed_at diz quando)
--   done         visitado; volta a 'queued' sozinho no re-rastreamento
--   skipped      não será visitado (robots.txt, não-HTML, fora do escopo...)
--   failed       desistiu depois de max_attempts erros
CREATE TABLE IF NOT EXISTS frontier (
    url            TEXT PRIMARY KEY,
    host           TEXT NOT NULL,
    depth          INTEGER NOT NULL DEFAULT 0,
    status         TEXT NOT NULL DEFAULT 'queued'
                   CHECK (status IN ('queued','in_progress','done','skipped','failed')),
    next_fetch_at  REAL NOT NULL DEFAULT 0,
    claimed_at     REAL,
    attempts       INTEGER NOT NULL DEFAULT 0,
    discovered_at  REAL NOT NULL,
    last_fetched_at REAL,
    last_status    INTEGER,
    last_error     TEXT,
    etag           TEXT,                          -- para GET condicional no re-rastreamento
    last_modified  TEXT,
    document_id    INTEGER REFERENCES documents(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS frontier_ready ON frontier(status, next_fetch_at);
CREATE INDEX IF NOT EXISTS frontier_host ON frontier(host);

CREATE TABLE IF NOT EXISTS fetches (
    id            INTEGER PRIMARY KEY,
    url           TEXT NOT NULL,
    final_url     TEXT,
    fetched_at    REAL NOT NULL,
    status_code   INTEGER,                        -- NULL = erro de rede
    content_type  TEXT,
    bytes         INTEGER,
    elapsed_ms    INTEGER,
    outcome       TEXT NOT NULL,                  -- indexed, duplicate, unchanged, not_html, too_short, http_error, network_error, robots_blocked, noindex
    error         TEXT
);
CREATE INDEX IF NOT EXISTS fetches_time ON fetches(fetched_at);

CREATE TABLE IF NOT EXISTS documents (
    id            INTEGER PRIMARY KEY,
    url           TEXT NOT NULL UNIQUE,           -- URL canônica do conteúdo
    host          TEXT NOT NULL,
    title         TEXT NOT NULL DEFAULT '',
    body          TEXT NOT NULL,
    content_hash  TEXT NOT NULL UNIQUE,           -- SHA-256 do texto limpo: deduplicação
    lang          TEXT,
    first_indexed_at REAL NOT NULL,
    updated_at    REAL NOT NULL
);

-- Índice invertido. content='documents' = "external content": o texto fica
-- só em documents, e o FTS guarda apenas o índice. Os gatilhos abaixo
-- mantêm os dois em sincronia.
CREATE VIRTUAL TABLE IF NOT EXISTS docs_fts USING fts5(
    title,
    body,
    content = 'documents',
    content_rowid = 'id',
    tokenize = 'unicode61 remove_diacritics 2'
);

CREATE TRIGGER IF NOT EXISTS documents_ai AFTER INSERT ON documents BEGIN
    INSERT INTO docs_fts(rowid, title, body) VALUES (new.id, new.title, new.body);
END;
CREATE TRIGGER IF NOT EXISTS documents_ad AFTER DELETE ON documents BEGIN
    INSERT INTO docs_fts(docs_fts, rowid, title, body) VALUES ('delete', old.id, old.title, old.body);
END;
CREATE TRIGGER IF NOT EXISTS documents_au AFTER UPDATE OF title, body ON documents BEGIN
    INSERT INTO docs_fts(docs_fts, rowid, title, body) VALUES ('delete', old.id, old.title, old.body);
    INSERT INTO docs_fts(rowid, title, body) VALUES (new.id, new.title, new.body);
END;
"""


def connect(db_path: Path | str, *, readonly: bool = False) -> sqlite3.Connection:
    """Abre o banco com as configurações certas para uso concorrente."""
    path = Path(db_path)
    if readonly:
        conn = sqlite3.connect(f"file:{path}?mode=ro", uri=True, check_same_thread=False)
    else:
        path.parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(path, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    # Espera até 10 s por um lock em vez de falhar na hora.
    conn.execute("PRAGMA busy_timeout = 10000")
    if not readonly:
        conn.execute("PRAGMA journal_mode = WAL")
        conn.execute("PRAGMA synchronous = NORMAL")
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def init_db(conn: sqlite3.Connection) -> None:
    conn.executescript(SCHEMA)
    conn.commit()


# ---------------------------------------------------------------------------
# Fronteira
# ---------------------------------------------------------------------------

def enqueue(conn: sqlite3.Connection, url: str, host: str, depth: int, *, now: float | None = None) -> bool:
    """Coloca uma URL na fila se ainda não for conhecida. Devolve True se entrou."""
    now = time.time() if now is None else now
    cur = conn.execute(
        "INSERT OR IGNORE INTO frontier (url, host, depth, status, next_fetch_at, discovered_at) "
        "VALUES (?, ?, ?, 'queued', ?, ?)",
        (url, host, depth, now, now),
    )
    return cur.rowcount == 1


def enqueue_many(conn: sqlite3.Connection, rows: list[tuple[str, str, int]], *, now: float | None = None) -> int:
    now = time.time() if now is None else now
    before = conn.total_changes
    conn.executemany(
        "INSERT OR IGNORE INTO frontier (url, host, depth, status, next_fetch_at, discovered_at) "
        "VALUES (?, ?, ?, 'queued', ?, ?)",
        [(url, host, depth, now, now) for url, host, depth in rows],
    )
    return conn.total_changes - before


def frontier_size(conn: sqlite3.Connection) -> int:
    return conn.execute("SELECT count(*) FROM frontier WHERE status IN ('queued','in_progress')").fetchone()[0]


def release_stale_claims(conn: sqlite3.Connection, older_than: float, *, now: float | None = None) -> int:
    """Devolve à fila as URLs que ficaram 'in_progress' (worker interrompido)."""
    now = time.time() if now is None else now
    cur = conn.execute(
        "UPDATE frontier SET status = 'queued', claimed_at = NULL "
        "WHERE status = 'in_progress' AND (claimed_at IS NULL OR claimed_at < ?)",
        (now - older_than,),
    )
    conn.commit()
    return cur.rowcount


def promote_recrawls(conn: sqlite3.Connection, *, now: float | None = None) -> int:
    """Páginas 'done' cujo horário de re-rastreamento chegou voltam para a fila."""
    now = time.time() if now is None else now
    cur = conn.execute(
        "UPDATE frontier SET status = 'queued', attempts = 0 WHERE status = 'done' AND next_fetch_at <= ?",
        (now,),
    )
    conn.commit()
    return cur.rowcount


def claim_batch(conn: sqlite3.Connection, limit: int, busy_hosts: set[str], *, now: float | None = None) -> list[sqlite3.Row]:
    """Pega até `limit` URLs prontas, no máximo uma por host e só de hosts
    que já podem receber requisição. Marca como 'in_progress' na mesma
    transação, para que dois workers nunca peguem a mesma URL."""
    now = time.time() if now is None else now
    rows = conn.execute(
        """
        SELECT f.url, f.host, f.depth, f.attempts, f.etag, f.last_modified, f.document_id
        FROM frontier f
        LEFT JOIN hosts h ON h.host = f.host
        WHERE f.status = 'queued'
          AND f.next_fetch_at <= :now
          AND coalesce(h.next_allowed_at, 0) <= :now
        ORDER BY f.depth, f.next_fetch_at
        LIMIT :scan
        """,
        {"now": now, "scan": max(limit * 50, 500)},
    ).fetchall()

    picked: list[sqlite3.Row] = []
    hosts_in_batch: set[str] = set()
    for row in rows:
        if row["host"] in busy_hosts or row["host"] in hosts_in_batch:
            continue
        picked.append(row)
        hosts_in_batch.add(row["host"])
        if len(picked) >= limit:
            break

    if picked:
        conn.executemany(
            "UPDATE frontier SET status = 'in_progress', claimed_at = ? WHERE url = ? AND status = 'queued'",
            [(now, r["url"]) for r in picked],
        )
        conn.commit()
    return picked


def next_ready_at(conn: sqlite3.Connection) -> float | None:
    """Quando a próxima URL fica pronta (para o worker saber quanto dormir)."""
    row = conn.execute(
        """
        SELECT min(max(f.next_fetch_at, coalesce(h.next_allowed_at, 0)))
        FROM frontier f LEFT JOIN hosts h ON h.host = f.host
        WHERE f.status = 'queued'
        """
    ).fetchone()
    done = conn.execute("SELECT min(next_fetch_at) FROM frontier WHERE status = 'done'").fetchone()
    candidates = [v for v in (row[0], done[0]) if v is not None]
    return min(candidates) if candidates else None


def finish_url(
    conn: sqlite3.Connection,
    url: str,
    *,
    status: str,
    next_fetch_at: float,
    http_status: int | None = None,
    error: str | None = None,
    etag: str | None = None,
    last_modified: str | None = None,
    document_id: int | None = None,
    attempts: int | None = None,
    keep_document: bool = False,
    now: float | None = None,
) -> None:
    now = time.time() if now is None else now
    conn.execute(
        """
        UPDATE frontier SET
            status = :status,
            next_fetch_at = :next_fetch_at,
            claimed_at = NULL,
            last_fetched_at = :now,
            last_status = :http_status,
            last_error = :error,
            etag = coalesce(:etag, etag),
            last_modified = coalesce(:last_modified, last_modified),
            document_id = CASE WHEN :keep THEN document_id ELSE :document_id END,
            attempts = coalesce(:attempts, attempts)
        WHERE url = :url
        """,
        {
            "status": status,
            "next_fetch_at": next_fetch_at,
            "now": now,
            "http_status": http_status,
            "error": error,
            "etag": etag,
            "last_modified": last_modified,
            "document_id": document_id,
            "keep": 1 if keep_document else 0,
            "attempts": attempts,
            "url": url,
        },
    )


def log_fetch(
    conn: sqlite3.Connection,
    url: str,
    outcome: str,
    *,
    final_url: str | None = None,
    status_code: int | None = None,
    content_type: str | None = None,
    nbytes: int | None = None,
    elapsed_ms: int | None = None,
    error: str | None = None,
    now: float | None = None,
) -> None:
    conn.execute(
        "INSERT INTO fetches (url, final_url, fetched_at, status_code, content_type, bytes, elapsed_ms, outcome, error) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (url, final_url, time.time() if now is None else now, status_code, content_type, nbytes, elapsed_ms, outcome, error),
    )


# ---------------------------------------------------------------------------
# Hosts
# ---------------------------------------------------------------------------

def get_host(conn: sqlite3.Connection, host: str) -> sqlite3.Row | None:
    return conn.execute("SELECT * FROM hosts WHERE host = ?", (host,)).fetchone()


def save_robots(conn: sqlite3.Connection, host: str, text: str | None, status: int, crawl_delay: float | None, *, now: float | None = None) -> None:
    now = time.time() if now is None else now
    conn.execute(
        """
        INSERT INTO hosts (host, robots_txt, robots_status, robots_fetched_at, crawl_delay)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(host) DO UPDATE SET
            robots_txt = excluded.robots_txt,
            robots_status = excluded.robots_status,
            robots_fetched_at = excluded.robots_fetched_at,
            crawl_delay = excluded.crawl_delay
        """,
        (host, text, status, now, crawl_delay),
    )
    conn.commit()


def set_host_next_allowed(conn: sqlite3.Connection, host: str, when: float) -> None:
    conn.execute(
        "INSERT INTO hosts (host, next_allowed_at) VALUES (?, ?) "
        "ON CONFLICT(host) DO UPDATE SET next_allowed_at = max(hosts.next_allowed_at, excluded.next_allowed_at)",
        (host, when),
    )


# ---------------------------------------------------------------------------
# Métricas
# ---------------------------------------------------------------------------

def stats(conn: sqlite3.Connection) -> dict:
    by_status = {row[0]: row[1] for row in conn.execute("SELECT status, count(*) FROM frontier GROUP BY status")}
    now = time.time()
    last_hour = conn.execute(
        "SELECT outcome, count(*) FROM fetches WHERE fetched_at >= ? GROUP BY outcome", (now - 3600,)
    ).fetchall()
    last = conn.execute("SELECT max(fetched_at) FROM fetches").fetchone()[0]
    return {
        "documents_indexed": conn.execute("SELECT count(*) FROM documents").fetchone()[0],
        "hosts_known": conn.execute("SELECT count(*) FROM hosts").fetchone()[0],
        "frontier": {
            "queued": by_status.get("queued", 0),
            "ready_now": conn.execute(
                "SELECT count(*) FROM frontier WHERE status = 'queued' AND next_fetch_at <= ?", (now,)
            ).fetchone()[0],
            "in_progress": by_status.get("in_progress", 0),
            "done": by_status.get("done", 0),
            "skipped": by_status.get("skipped", 0),
            "failed": by_status.get("failed", 0),
            "total": sum(by_status.values()),
        },
        "fetches_last_hour": {row[0]: row[1] for row in last_hour},
        "last_fetch_at": last,
    }
