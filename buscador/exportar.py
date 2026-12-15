"""Exporta o índice para um JSON estático, usado pela bancada no GitHub Pages.

O Pages não roda Python, então a página publicada busca direto neste arquivo,
no navegador (BM25 em JavaScript). Cada documento leva o título e o começo do
texto, o bastante para ranquear e mostrar o trecho.

    python exportar.py                       # grava ../docs/buscador/indice.json
    python exportar.py --saida outro.json --max-docs 2000 --max-chars 1500
"""

from __future__ import annotations

import argparse
import json
import time
from pathlib import Path

import db
from config import load_settings

PADRAO_SAIDA = Path(__file__).resolve().parent.parent / "docs" / "buscador" / "indice.json"


def exportar(conn, *, max_docs: int = 4000, max_chars: int = 1500) -> dict:
    """Monta o índice estático: os documentos mais recentes, com o texto cortado."""
    rows = conn.execute(
        "SELECT url, host, title, body, updated_at FROM documents ORDER BY updated_at DESC LIMIT ?",
        (max_docs,),
    ).fetchall()
    docs = []
    for r in rows:
        body = " ".join((r["body"] or "").split())
        if len(body) > max_chars:
            corte = body.rfind(" ", 0, max_chars)
            body = body[: corte if corte > max_chars // 2 else max_chars]
        docs.append({
            "u": r["url"],
            "h": r["host"],
            "t": r["title"] or "",
            "b": body,
            "a": round(r["updated_at"] or 0),
        })
    stats = db.stats(conn)
    return {
        "versao": 1,
        "gerado_em": round(time.time()),
        "stats": {
            "documents_indexed": stats["documents_indexed"],
            "documents_exported": len(docs),
            "hosts_known": stats["hosts_known"],
            "frontier": stats["frontier"],
            "last_fetch_at": stats["last_fetch_at"],
        },
        "docs": docs,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Exporta o índice para o GitHub Pages.")
    parser.add_argument("--saida", type=Path, default=PADRAO_SAIDA)
    parser.add_argument("--max-docs", type=int, default=4000)
    parser.add_argument("--max-chars", type=int, default=1500)
    args = parser.parse_args()

    settings = load_settings()
    conn = db.connect(settings.db_path)
    db.init_db(conn)
    dados = exportar(conn, max_docs=args.max_docs, max_chars=args.max_chars)
    conn.close()

    args.saida.parent.mkdir(parents=True, exist_ok=True)
    texto = json.dumps(dados, ensure_ascii=False, separators=(",", ":"))
    args.saida.write_text(texto, encoding="utf-8")
    print(f"{len(dados['docs'])} documentos, {len(texto.encode()) / 1024:.0f} KB em {args.saida}")


if __name__ == "__main__":
    main()
