#!/usr/bin/env python3
"""Agente do NotebookLM: cria perguntas no notebook e grava as respostas no repo.

Roda no computador onde o `notebooklm login` foi feito. Não guarda login nem
chave nenhuma: usa a sessão do CLI `notebooklm` instalado.

Uso:
  python3 notebooklm/agente.py --notebook "<nome ou id>" [--por-tema 5] [--perguntas arquivo.txt]

Saída: notebooklm/respostas/AAAA-MM-DD-HHMM.json. Faça commit e push desse
arquivo: o workflow "Importar respostas do NotebookLM" grava cada resposta
como resolução pendente no Supabase.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import re
import shutil
import subprocess
import sys
from pathlib import Path

AQUI = Path(__file__).resolve().parent
CODIGO_REJ = re.compile(r'(?:rejei[cç][aã]o|c[oó]digo|cStat)\D{0,12}(\d{3})', re.I)
DOCS = {'nfe': r'\bnf-?e\b', 'nfce': r'\bnfc-?e\b', 'cte': r'\bct-?e\b(?!\s*os)', 'cteos': r'\bct-?e\s*os\b',
        'mdfe': r'\bmdf-?e\b', 'nfse': r'\bnfs-?e\b', 'bpe': r'\bbp-?e\b', 'gtve': r'\bgtv-?e\b'}


def cli(*args: str) -> dict:
    """Chama o CLI com --json e devolve o JSON; erro sai sem mostrar credencial."""
    exe = shutil.which('notebooklm') or str(Path.home() / '.local/bin/notebooklm')
    r = subprocess.run([exe, *args, '--json'], capture_output=True, text=True, timeout=300)
    try:
        dados = json.loads(r.stdout or '{}')
    except json.JSONDecodeError:
        dados = {}
    if r.returncode != 0:
        msg = dados.get('message') or dados.get('error') or (r.stderr or '').strip().splitlines()[-1:] or 'erro'
        raise RuntimeError(f'notebooklm {args[0]}: {msg}')
    return dados


def achar_notebook(nome: str) -> tuple[str, str]:
    dados = cli('list')
    lista = dados.get('notebooks', dados if isinstance(dados, list) else [])
    for nb in lista:
        if nome in (nb.get('id'), nb.get('title')):
            return nb['id'], nb.get('title', '')
    parecidos = [nb for nb in lista if nome.lower() in str(nb.get('title', '')).lower()]
    if len(parecidos) == 1:
        return parecidos[0]['id'], parecidos[0].get('title', '')
    titulos = ', '.join(str(nb.get('title')) for nb in lista)
    sys.exit(f'Notebook "{nome}" não encontrado (ou ambíguo). Disponíveis: {titulos}')


def titulos_das_fontes(nb: str) -> dict[str, str]:
    dados = cli('source', 'list', '-n', nb)
    lista = dados.get('sources', dados if isinstance(dados, list) else [])
    return {s.get('id'): s.get('title') or s.get('url') or 'Fonte do notebook' for s in lista}


def perguntar(nb: str, texto: str) -> dict:
    return cli('ask', texto, '-n', nb)


def gerar_perguntas(nb: str, tema: str, n: int) -> list[str]:
    pedido = (f'Com base só nas fontes deste notebook, liste {n} perguntas práticas e diferentes que um '
              f'emissor de documentos fiscais faria sobre: {tema}. Uma pergunta por linha, sem numeração, '
              'sem texto antes ou depois.')
    resp = str(perguntar(nb, pedido).get('answer', ''))
    linhas = [re.sub(r'^\s*(?:[-*•]|\d+[.)])\s*', '', l).strip() for l in resp.splitlines()]
    return [l for l in linhas if l.endswith('?') and 10 <= len(l) <= 400][:n]


def classificar(pergunta: str, resposta: str) -> tuple[str | None, list[str]]:
    texto = f'{pergunta} {resposta}'
    doc = next((d for d, rx in DOCS.items() if re.search(rx, pergunta, re.I)), None)
    return doc, sorted(set(CODIGO_REJ.findall(texto)))


def limpar_resposta(texto: str) -> str:
    # Tira as marcas de citação do NotebookLM ([1], [2, 3]).
    return re.sub(r'\s*\[\d+(?:\s*[,-]\s*\d+)*\]', '', texto).strip()


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--notebook', required=True, help='nome ou id do notebook')
    ap.add_argument('--temas', default=str(AQUI / 'temas.txt'))
    ap.add_argument('--por-tema', type=int, default=5, help='perguntas geradas por tema')
    ap.add_argument('--perguntas', help='arquivo com perguntas prontas (uma por linha); pula a geração')
    a = ap.parse_args()

    nb, titulo = achar_notebook(a.notebook)
    fontes = titulos_das_fontes(nb)
    print(f'Notebook: {titulo} ({len(fontes)} fontes)')

    if a.perguntas:
        perguntas = [l.strip() for l in Path(a.perguntas).read_text(encoding='utf-8').splitlines() if l.strip()]
    else:
        perguntas = []
        temas = [l.strip() for l in Path(a.temas).read_text(encoding='utf-8').splitlines()
                 if l.strip() and not l.startswith('#')]
        for t in temas:
            novas = gerar_perguntas(nb, t, a.por_tema)
            print(f'  {t}: {len(novas)} perguntas')
            perguntas += novas
    perguntas = list(dict.fromkeys(perguntas))

    itens = []
    for i, p in enumerate(perguntas, 1):
        try:
            r = perguntar(nb, p)
        except RuntimeError as e:
            print(f'  [{i}/{len(perguntas)}] falhou: {e}')
            continue
        resposta = limpar_resposta(str(r.get('answer', '')))
        ids = list(dict.fromkeys(ref.get('source_id') for ref in r.get('references', []) if ref.get('source_id')))
        if len(resposta) < 40 or not ids:
            print(f'  [{i}/{len(perguntas)}] sem resposta com fonte, ignorada')
            continue
        doc, codigos = classificar(p, resposta)
        itens.append({'pergunta': p, 'resposta': resposta[:5800], 'doc_type': doc, 'codigos': codigos,
                      'fontes': [{'titulo': fontes.get(s, 'Fonte do notebook'), 'url': None} for s in ids][:8]})
        print(f'  [{i}/{len(perguntas)}] ok')

    agora = dt.datetime.now()
    saida = AQUI / 'respostas' / f'{agora:%Y-%m-%d-%H%M}.json'
    saida.write_text(json.dumps({'notebook': titulo, 'gerado_em': agora.isoformat(timespec='seconds'),
                                 'itens': itens}, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(f'{len(itens)} respostas em {saida.relative_to(AQUI.parent)}. Faça commit e push para importar.')


if __name__ == '__main__':
    main()
