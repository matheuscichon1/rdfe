#!/usr/bin/env python3
"""Baixa a alíquota interna geral do ICMS por UF, direto do regulamento oficial.

Gera docs/data/uf.json. Só entram as UFs cujo RICMS responde a partir daqui e
cujo trecho foi achado literalmente: para cada uma, o arquivo guarda a URL, o
trecho copiado da página e a data. UF que não responde fica de fora (a
validação não confere alíquota interna dela); nada é preenchido de memória.

Uso: python3 -I scripts/tabelas/atualizar_uf.py
Só biblioteca padrão.
"""
from __future__ import annotations

import datetime
import html
import json
import re
import sys
import time
import urllib.request
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
DESTINO = RAIZ / 'docs' / 'data' / 'uf.json'

# Cada fonte: a página oficial do RICMS e o padrão que acha o inciso da
# alíquota geral das operações internas. O grupo "aliq" é o percentual.
FONTES = [
    {
        'uf': 'MG',
        'ato': 'RICMS/2002 (Decreto 43.080/2002), art. 42, I, "e"',
        'url': 'https://www.fazenda.mg.gov.br/empresas/legislacao_tributaria/ricms_2002_seco/partegeral2002_2.html',
        'padrao': r'e\s*\)\s*(?P<aliq>\d{1,2})% \([a-z ]+ por cento\), nas operações e nas prestações não especificadas nas alíneas anteriores;',
        'ancora': r'Art\. 42\. As alíquotas do imposto são',
    },
    {
        'uf': 'SC',
        'ato': 'RICMS/SC (Decreto 2.870/2001), art. 26, I',
        'url': 'https://legislacao.sef.sc.gov.br/html/regulamentos/icms/ricms_01_00.htm',
        'padrao': r'I - (?P<aliq>\d{1,2})% \([a-z ]+ por cento\), salvo quanto às mercadorias\s+e serviços relacionados nos incisos II, III e IV;',
        'ancora': r'As alíquotas do imposto, nas operações e prestações internas',
    },
]

# Regra nacional do prazo de cancelamento (rejeição 501), lida das NTs.
PRAZO_CANCELAMENTO = {
    'horas': 24,
    'regra': '2P12-14',
    'rejeicao': '501',
    'trecho': ('Se tpEvento=110111 (Cancelamento Normal): verificar se NF-e autorizada há mais de 1 dia (24 horas). '
               'Nota: Considera a exceção de prazo definida em legislação estadual.'),
    'fonte': 'Regras de validação do evento de cancelamento das Notas Técnicas da NF-e/NFC-e (rejeição 501)',
}


def baixar(url: str) -> str:
    erro = None
    for tentativa in range(3):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': 'cavok-validador/1.0', 'Accept': 'text/html'})
            with urllib.request.urlopen(req, timeout=60) as r:
                bruto = r.read()
            for enc in ('utf-8', 'cp1252'):
                try:
                    return bruto.decode(enc)
                except UnicodeDecodeError:
                    continue
        except Exception as e:  # noqa: BLE001 - registra e tenta de novo
            erro = e
            time.sleep(2 * (tentativa + 1))
    raise RuntimeError(f'{url}: {erro}')


def texto(pagina: str) -> str:
    t = re.sub(r'<script.*?</script>|<style.*?</style>', '', pagina, flags=re.S | re.I)
    t = re.sub(r'<br\s*/?>|</p>|</tr>|</div>', '\n', t, flags=re.I)
    t = html.unescape(re.sub('<[^>]+>', ' ', t))
    t = re.sub(r'[ \t\xa0]+', ' ', t)
    return re.sub(r'\n\s*\n+', '\n', t)


def extrair(fonte: dict, t: str) -> dict | None:
    ancora = re.search(fonte['ancora'], t)
    if not ancora:
        return None
    trecho_busca = t[ancora.start(): ancora.start() + 20000]
    m = re.search(fonte['padrao'], trecho_busca)
    if not m:
        return None
    aliq = int(m.group('aliq'))
    if not 7 <= aliq <= 25:
        return None
    return {
        'aliquota_interna': aliq,
        'ato': fonte['ato'],
        'url': fonte['url'],
        'trecho': ' '.join(m.group(0).split()),
    }


def main() -> int:
    hoje = datetime.date.today().isoformat()
    anterior = json.loads(DESTINO.read_text()) if DESTINO.exists() else {}
    ufs = {}
    falhas = []
    for f in FONTES:
        try:
            achado = extrair(f, texto(baixar(f['url'])))
        except RuntimeError as e:
            achado = None
            falhas.append(str(e))
        if achado:
            ufs[f['uf']] = {**achado, 'conferida_em': hoje}
        elif f['uf'] in (anterior.get('ufs') or {}):
            # A página não respondeu ou mudou de formato: mantém o último valor
            # lido, com a data em que foi lido, e avisa.
            ufs[f['uf']] = anterior['ufs'][f['uf']]
            falhas.append(f"{f['uf']}: mantido o valor conferido em {ufs[f['uf']].get('conferida_em')}")
        else:
            falhas.append(f"{f['uf']}: trecho não encontrado")
    novo = {
        'fonte': 'Regulamentos do ICMS das UFs, lidos nas páginas oficiais das secretarias de Fazenda',
        'observacao': ('Alíquota interna geral (a das operações não especificadas). Produtos com alíquota própria '
                       '(cesta básica, combustíveis, energia, supérfluos) têm outra; por isso a validação só pede '
                       'para conferir. UFs fora da lista não são conferidas.'),
        'prazo_cancelamento_nfe': PRAZO_CANCELAMENTO,
        'ufs': dict(sorted(ufs.items())),
    }
    sem_data = lambda d: {**d, 'ufs': {k: {c: v for c, v in u.items() if c != 'conferida_em'} for k, u in d.get('ufs', {}).items()}}
    if sem_data(novo) != sem_data(anterior):
        DESTINO.write_text(json.dumps(novo, ensure_ascii=False, indent=2) + '\n')
        print(f'uf.json atualizado: {", ".join(f"{k} {v["aliquota_interna"]}%" for k, v in novo["ufs"].items())}')
    else:
        print('uf.json sem mudança.')
    for f in falhas:
        print('aviso:', f, file=sys.stderr)
    return 0 if ufs else 1


if __name__ == '__main__':
    sys.exit(main())
