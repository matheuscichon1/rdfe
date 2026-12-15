"""Exporta o índice para um JSON estático, usado pela bancada no GitHub Pages.

O Pages não roda Python, então a página publicada busca direto neste arquivo,
no navegador (BM25 em JavaScript). Cada documento leva o título e o texto
dividido em trechos de ~1.000 caracteres ("p"): o navegador pontua cada trecho
e mostra o melhor, então um termo no meio de uma norma longa também é achado.

Ao lado sai um arquivo pequeno (buscador-meta.json) com a contagem de páginas:
o revisor mostra o número sem baixar o índice inteiro.

    python exportar.py                       # grava ../docs/data/buscador.json
    python exportar.py --saida outro.json --max-docs 2000 --max-chars 6000
"""

from __future__ import annotations

import argparse
import json
import re
import time
from pathlib import Path

import db
from config import load_settings

PADRAO_SAIDA = Path(__file__).resolve().parent.parent / "docs" / "data" / "buscador.json"


TAM_TRECHO = 1000


def trechos(texto: str, max_chars: int, tam: int = TAM_TRECHO) -> list[str]:
    """Divide o texto em trechos de até ~tam caracteres, cortando em fim de frase
    (ou, sem ela, em espaço). Para em max_chars no total."""
    texto = " ".join(texto.split())[:max_chars]
    out = []
    while texto:
        if len(texto) <= tam:
            out.append(texto)
            break
        corte = max(texto.rfind(". ", tam // 2, tam) + 1, 0) or texto.rfind(" ", tam // 2, tam)
        if corte <= 0:
            corte = tam
        out.append(texto[:corte].strip())
        texto = texto[corte:].strip()
    return [t for t in out if t]


def exportar(conn, *, max_docs: int = 4000, max_chars: int = 6000, max_total: int = 8_000_000,
             excluir: list[str] | None = None) -> dict:
    """Monta o índice estático: os documentos mais recentes, em trechos.

    max_total limita o arquivo: passado dele, cada documento fica só com o
    primeiro trecho. excluir: padrões de URL (os mesmos do crawler) que saem do
    índice, para que uma regra nova valha também para páginas já indexadas."""
    padroes = [re.compile(p, re.I) for p in (excluir or [])]
    rows = conn.execute(
        "SELECT url, host, title, body, updated_at FROM documents ORDER BY updated_at DESC LIMIT ?",
        (max_docs,),
    ).fetchall()
    docs = []
    total = 0
    for r in rows:
        if any(p.search(r["url"]) for p in padroes):
            continue
        ps = trechos(r["body"] or "", max_chars) or [""]
        if total > max_total:
            ps = ps[:1]
        total += sum(len(p) for p in ps)
        docs.append({
            "u": r["url"],
            "h": r["host"],
            "t": r["title"] or "",
            "p": ps,
            "a": round(r["updated_at"] or 0),
        })
    stats = db.stats(conn)
    return {
        "versao": 2,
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
    parser.add_argument("--max-chars", type=int, default=6000)
    args = parser.parse_args()

    settings = load_settings()
    conn = db.connect(settings.db_path)
    db.init_db(conn)
    dados = exportar(conn, max_docs=args.max_docs, max_chars=args.max_chars, excluir=settings.exclude_patterns)
    conn.close()

    args.saida.parent.mkdir(parents=True, exist_ok=True)
    texto = json.dumps(dados, ensure_ascii=False, separators=(",", ":"))
    args.saida.write_text(texto, encoding="utf-8")
    meta = {"versao": 2, "gerado_em": dados["gerado_em"], "paginas": len(dados["docs"])}
    args.saida.with_name("buscador-meta.json").write_text(json.dumps(meta), encoding="utf-8")
    print(f"{len(dados['docs'])} documentos, {sum(len(d['p']) for d in dados['docs'])} trechos, {len(texto.encode()) / 1024:.0f} KB em {args.saida}")


if __name__ == "__main__":
    main()
