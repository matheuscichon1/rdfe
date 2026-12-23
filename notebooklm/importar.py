#!/usr/bin/env python3
"""Importa notebooklm/respostas/*.json como resoluções no Supabase.

Roda no GitHub Actions com SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY. Cada item
vira uma resolução pela RPC registrar_resolucao: pendente por padrão (o chat
só usa depois de aprovada por um revisor) ou aprovada com --aprovar.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.request
from pathlib import Path

from agente import PERGUNTA_REJ, parte_cliente, sem_regra

DOCS = {'nfe', 'nfce', 'cte', 'cteos', 'mdfe', 'nfse', 'bpe', 'gtve'}


def validar(item: dict) -> str | None:
    p, r = str(item.get('pergunta', '')).strip(), str(item.get('resposta', '')).strip()
    if not 2 <= len(p) <= 2000:
        return 'pergunta com tamanho inválido'
    if not 20 <= len(r) <= 6000:
        return 'resposta com tamanho inválido'
    if item.get('doc_type') not in (None, *DOCS):
        return 'doc_type inválido'
    if not item.get('fontes'):
        return 'sem fonte'
    if sem_regra(r, p):
        return 'as fontes não trazem a regra'
    return None


def payload(item: dict, aprovar: bool) -> dict:
    fontes = [{'titulo': f'NotebookLM: {str(f.get("titulo", ""))[:200]}', 'url': f.get('url')}
              for f in item['fontes'][:8]]
    m = PERGUNTA_REJ.match(item['pergunta'].strip())
    codigos = [m.group(1)] if m else [str(c) for c in item.get('codigos', [])][:10]
    return {'p_user_id': None, 'p_revisor': aprovar, 'p_pergunta': item['pergunta'].strip(),
            'p_conversa': [], 'p_resposta': parte_cliente(item['resposta']), 'p_passos': [],
            'p_doc_type': item.get('doc_type'), 'p_codigos': codigos,
            'p_source_ids': [], 'p_fontes': fontes,
            # Ficha de solução (ficha.py): só a que o agente já conferiu.
            'p_ficha': item['ficha'] if isinstance(item.get('ficha'), dict) else None}


def payload_ficha(item: dict) -> dict:
    # A mesma pergunta e o mesmo documento de payload(): é a chave da resolução.
    return {'p_pergunta': item['pergunta'].strip(), 'p_doc_type': item.get('doc_type'), 'p_ficha': item['ficha']}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument('arquivos', nargs='+')
    ap.add_argument('--aprovar', action='store_true')
    ap.add_argument('--simular', action='store_true', help='só valida, não grava')
    a = ap.parse_args()

    url, chave = os.environ.get('SUPABASE_URL', ''), os.environ.get('SUPABASE_SERVICE_ROLE_KEY', '')
    if not a.simular and not (url.startswith('https://') and chave):
        sys.exit('Faltam SUPABASE_URL (https) e SUPABASE_SERVICE_ROLE_KEY.')

    ok = ruins = 0
    for arq in a.arquivos:
        for item in json.loads(Path(arq).read_text(encoding='utf-8')).get('itens', []):
            erro = validar(item)
            if erro:
                ruins += 1
                print(f'ignorada ({erro}): {str(item.get("pergunta", ""))[:80]}')
                continue
            # Ficha de uma resposta já gravada: só anexa, sem mexer no texto nem no status.
            so_ficha = bool(item.get('so_ficha')) and isinstance(item.get('ficha'), dict)
            if not a.simular:
                req = urllib.request.Request(
                    f'{url}/rest/v1/rpc/{"anexar_ficha" if so_ficha else "registrar_resolucao"}', method='POST',
                    data=json.dumps(payload_ficha(item) if so_ficha else payload(item, a.aprovar)).encode(),
                    headers={'apikey': chave, 'Authorization': f'Bearer {chave}', 'Content-Type': 'application/json'})
                try:
                    achou = urllib.request.urlopen(req, timeout=30).read().strip()
                except urllib.error.HTTPError as e:
                    ruins += 1
                    print(f'erro {e.code} ao gravar: {item["pergunta"][:80]}')
                    continue
                if so_ficha and achou == b'false':
                    ruins += 1
                    print(f'ficha sem resolução no banco: {item["pergunta"][:80]}')
                    continue
            ok += 1
    print(f'{ok} gravadas, {ruins} ignoradas{" (simulação)" if a.simular else ""}.')
    if ruins and not ok:
        sys.exit(1)


if __name__ == '__main__':
    main()
