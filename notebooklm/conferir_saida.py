#!/usr/bin/env python3
"""Confere os arquivos que o agente gerou antes de sair do job da credencial.

Falha se aparecer algo com cara de credencial do Google (token, cookie de
sessão) ou o próprio conteúdo da credencial, ou se houver arquivo fora do
esperado. Uso: conferir_saida.py <pasta> [arquivo_da_credencial]
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

PADROES = re.compile(r'aas_et/|oauth2_[\w-]{10}|ya29\.[\w-]{10}|1//0[\w-]{20}|__Secure-\w*PSID|SAPISID|\bSIDCC\b|\bHSID\b'
                     r'|eyJ[\w-]{10,}\.[\w-]{10,}\.|-----BEGIN', re.I)
PERMITIDOS = re.compile(r'^(respostas/\d{4}-\d{2}-\d{2}-\d{4}\.json|perguntadas\.txt)$')


def segredos_da_credencial(arq: Path) -> list[str]:
    def valores(x):
        if isinstance(x, dict):
            for v in x.values():
                yield from valores(v)
        elif isinstance(x, list):
            for v in x:
                yield from valores(v)
        elif isinstance(x, str) and len(x) >= 16:
            yield x
    return list(valores(json.loads(arq.read_text(encoding='utf-8'))))


def conferir(pasta: Path, credencial: Path | None = None) -> list[str]:
    segredos = segredos_da_credencial(credencial) if credencial and credencial.exists() else []
    problemas = []
    for f in sorted(p for p in pasta.rglob('*') if p.is_file()):
        rel = f.relative_to(pasta).as_posix()
        if not PERMITIDOS.match(rel):
            problemas.append(f'arquivo inesperado: {rel}')
            continue
        texto = f.read_text(encoding='utf-8')
        if PADROES.search(texto) or any(s in texto for s in segredos):
            problemas.append(f'possível credencial em {rel}')
        if rel.endswith('.json'):
            itens = json.loads(texto).get('itens', [])
            permitidos = {'pergunta', 'resposta', 'doc_type', 'codigos', 'fontes'}
            if any(set(i) - permitidos for i in itens):
                problemas.append(f'campo inesperado em {rel}')
    return problemas


if __name__ == '__main__':
    pasta = Path(sys.argv[1])
    cred = Path(sys.argv[2]) if len(sys.argv) > 2 else None
    erros = conferir(pasta, cred)
    for e in erros:
        print(f'::error::{e}')
    sys.exit(1 if erros else 0)
