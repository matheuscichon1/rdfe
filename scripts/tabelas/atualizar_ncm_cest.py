#!/usr/bin/env python3
"""Atualiza as tabelas oficiais usadas na auditoria do cadastro de produtos.

  docs/data/ncm.json   Tabela NCM vigente (Portal Único Siscomex, link oficial
                        da página "Download NCM" da Receita Federal).
  docs/data/cest.json  CEST e NCM de cada item, extraídos do RICMS-MG, Anexo XV,
                        Parte 2 (SEF/MG), que lista as mercadorias da
                        substituição tributária com o CEST do Convênio ICMS
                        142/2018. Cobre os segmentos que MG adota; um CEST que
                        não esteja nela não é conferido contra o NCM.

Uso: python3 -I scripts/tabelas/atualizar_ncm_cest.py
Só usa a biblioteca padrão. Os arquivos baixados são tratados como dados.
"""
from __future__ import annotations

import html
import json
import re
import sys
import time
import urllib.error
import urllib.request
from datetime import date
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
URL_NCM = 'https://portalunico.siscomex.gov.br/classif/api/publico/nomenclatura/download/json?perfil=PUBLICO'
URL_MG = 'https://www.fazenda.mg.gov.br/empresas/legislacao_tributaria/ricms_2002_seco/anexoxv2002_{n}.html'
PAGINAS_MG = range(6, 12)  # Parte 2, itens 1 a 28
UA = {'user-agent': 'cavok-validador-tabelas/1.0', 'accept': 'application/json, text/html;q=0.9, */*;q=0.5'}


def baixar(url: str, tentativas: int = 4) -> bytes:
    for n in range(tentativas):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=180) as r:
                return r.read()
        except (urllib.error.URLError, TimeoutError) as e:
            if n == tentativas - 1:
                raise SystemExit(f'Não foi possível baixar {url}: {e}')
            time.sleep(5 * (n + 1))
    raise AssertionError


def tabela_ncm(bruto: bytes) -> dict:
    d = json.loads(bruto.decode('utf-8-sig'))
    codigos = {}
    for x in d['Nomenclaturas']:
        c = x['Codigo'].replace('.', '')
        if len(c) != 8 or not c.isdigit():
            continue
        desc = ' '.join(x['Descricao'].lstrip('- ').split())
        codigos[c] = desc[:160]
    if len(codigos) < 5000:
        raise SystemExit(f'Tabela NCM com poucos códigos ({len(codigos)}); nada foi gravado.')
    return {
        'fonte': 'Portal Único Siscomex — Nomenclatura Comum do Mercosul (NCM)',
        'url': URL_NCM.split('?')[0],
        'versao': d.get('Data_Ultima_Atualizacao_NCM'),
        'ato': d.get('Ato'),
        'baixada_em': date.today().isoformat(),
        'codigos': dict(sorted(codigos.items())),
    }


def linhas_mg(pagina: str):
    for tr in re.findall(r'<tr[^>]*>(.*?)</tr>', pagina, re.S | re.I):
        tds = re.findall(r'<td[^>]*>(.*?)</td>', tr, re.S | re.I)
        cel = [' '.join(html.unescape(re.sub(r'<[^>]+>', ' ', re.sub(r'<br\s*/?>', ' ', t, flags=re.I))).split()) for t in tds]
        idx = next((i for i, c in enumerate(cel) if re.fullmatch(r'\d{2}\.\d{3}\.\d{2}', c)), None)
        if idx is not None and idx + 2 < len(cel):
            yield cel[idx], cel[idx + 1], cel[idx + 2]


def tabela_cest(paginas: list[str]) -> dict:
    cest: dict[str, dict] = {}
    for pagina in paginas:
        for codigo, ncm, desc in linhas_mg(pagina):
            c = codigo.replace('.', '')
            ncms = {x.replace('.', '') for x in re.findall(r'\b\d{2}(?:\.?\d{2})(?:\.\d{1,2}(?:\.\d{1,2})?)?\b|\b\d{4,8}\b', ncm)}
            e = cest.setdefault(c, {'ncm': [], 'descricao': desc[:200]})
            e['ncm'] = sorted(set(e['ncm']) | ncms)
    if len(cest) < 500:
        raise SystemExit(f'Tabela CEST com poucos itens ({len(cest)}); nada foi gravado.')
    return {
        'fonte': 'RICMS-MG (Decreto 43.080/2002), Anexo XV, Parte 2 — SEF/MG, com o CEST do Convênio ICMS 142/2018',
        'url': URL_MG.format(n=6),
        'baixada_em': date.today().isoformat(),
        'segmentos': sorted({c[:2] for c in cest}),
        'observacao': 'Lista de MG: um CEST fora dela não é conferido contra o NCM. '
                      'Item sem NCM listado vale para qualquer NCM do segmento.',
        'cest': dict(sorted(cest.items())),
    }


def main() -> int:
    ncm = tabela_ncm(baixar(URL_NCM))
    paginas = [baixar(URL_MG.format(n=n)).decode('latin-1', errors='ignore') for n in PAGINAS_MG]
    cest = tabela_cest(paginas)
    destino = RAIZ / 'docs' / 'data'
    mudou = [nome for nome, novo in (('ncm.json', ncm), ('cest.json', cest)) if gravar_se_mudou(destino / nome, novo)]
    print(f"NCM: {len(ncm['codigos'])} códigos ({ncm['versao']}); CEST: {len(cest['cest'])} itens, segmentos {', '.join(cest['segmentos'])}")
    print('Mudaram: ' + (', '.join(mudou) if mudou else 'nada (arquivos mantidos)'))
    return 0


def gravar_se_mudou(caminho: Path, novo: dict) -> bool:
    """Grava só se o conteúdo mudou. A data do download e o "Vigente em <data>"
    da versão mudam todo dia sem que nenhum código mude: não contam."""
    def essencia(d: dict) -> dict:
        e = {k: v for k, v in d.items() if k != 'baixada_em'}
        if isinstance(e.get('versao'), str):
            e['versao'] = re.sub(r'^Vigente em \d{2}/\d{2}/\d{4}$', 'Vigente', e['versao'])
        return e
    if caminho.exists():
        antigo = json.loads(caminho.read_text(encoding='utf-8'))
        if essencia(antigo) == essencia(novo):
            return False
    caminho.write_text(json.dumps(novo, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8')
    return True


if __name__ == '__main__':
    sys.exit(main())
