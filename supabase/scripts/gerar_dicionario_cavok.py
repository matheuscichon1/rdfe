#!/usr/bin/env python3
"""Gera "campos_dicionario" em docs/data/cavok-campos.json a partir do
dicionário de dados do CAVOK (menus, rotas e campos) e dos campos da Focus.

Os campos das telas do CAVOK têm o mesmo nome dos campos da API Focus
(ibs_uf_aliquota, cnpj_destinatario...). A Focus diz a tag do XML de cada um
(focus_field_mapping), então: campo do CAVOK -> campo Focus -> tag do XML.
A tag sai qualificada com o grupo do XML ("gIBSUF/pIBSUF", "dest/CNPJ") quando
o nome do campo indica o grupo; o cruzamento procura o grupo entre os
ancestrais do campo no leiaute.

O arquivo publicado leva só tela, rótulo e tags (sem os nomes internos das
colunas do CAVOK).

Uso:
  python3 gerar_dicionario_cavok.py <dicionario.txt> <focus.json>
  focus.json: [{"doc_type": "nfe", "focus_field_path": "...", "tag": "..."}]
  (select doc_type, focus_field_path, xml_tag_equivalente as tag
     from focus_field_mapping where vigencia_fim is null and xml_tag_equivalente is not null)
"""
import json
import re
import sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
PAGINA = RAIZ / 'docs' / 'data' / 'cavok-campos.json'
FUNCAO = RAIZ / 'supabase' / 'functions' / '_shared' / 'cavok_campos.json'

# Tela do CAVOK -> tipos de documento cujos campos Focus valem nela.
DOCS_DA_TELA = {
    'nfe': ['nfe'], 'tabela2': ['nfe'], 'documentoimportacao': ['nfe'], 'pedido': ['nfe'],
    'cliente': ['nfe', 'nfse', 'cte'], 'sede': ['nfe', 'nfse', 'cte', 'mdfe'],
    'servico': ['nfse'], 'nfse': ['nfse'], 'nfsenacional': ['nfse'],
    'cte': ['cte'], 'cteos': ['cte'], 'cteaero': ['cte'], 'mdfe': ['mdfe'],
}

SUFIXO_GRUPO = [
    ('_destinatario', 'dest'), ('_emitente', 'emit'), ('_transportador', 'transporta'),
    ('_entrega', 'entrega'), ('_retirada', 'retirada'), ('_tomador', 'toma'), ('_prestador', 'prest'),
    ('_intermediario', 'interm'), ('_remetente', 'rem'), ('_expedidor', 'exped'), ('_recebedor', 'receb'),
]
PREFIXO_GRUPO = [
    ('ibs_cbs_is_', None), ('is_', 'IS'), ('ibs_uf_', 'gIBSUF'), ('ibs_mun_', 'gIBSMun'),
    ('ibs_cbs_', 'IBSCBS'), ('mono_', 'gIBSCBSMono'), ('cbs_', 'gCBS'), ('ibs_', 'gIBS'),
    ('icms_', 'ICMS'), ('fcp_', 'ICMS'), ('pis_', 'PIS'), ('cofins_', 'COFINS'), ('ipi_', 'IPI'),
    ('ii_', 'II'), ('issqn_', 'ISSQN'), ('combustivel_', 'comb'), ('veiculo_', 'veicProd'),
    ('medicamento_', 'med'), ('credito_presumido_oper_', 'gCredPresOper'),
    ('credito_presumido_zfm_', 'gCredPresIBSZFM'), ('alczfm_cbs_', 'gALCZFMCBS'),
]
# Subseção da tela que muda o grupo (ex.: alíquotas da tributação regular).
SUBSECAO_GRUPO = {'ibs cbs regular': 'gTribRegular'}

# Campos das subtabelas de Parametrizações NFe com nomes genéricos (st,
# aliquota, reducao...): tags conferidas no leiaute da NF-e (MOC + NT RTC).
# Lista vazia = o campo não vira tag do XML.
MANUAL = {
    ('tabela2', None, 'ncm'): ['NCM'],
    ('tabela2', 'is', 'classificacao_tributaria'): ['IS/cClassTribIS', 'IS/CSTIS'],
    ('tabela2', 'ibs cbs', 'classificacao_tributaria'): ['IBSCBS/cClassTrib', 'IBSCBS/CST'],
    ('tabela2', 'ibs cbs regular', 'classificacao_tributaria'): ['gTribRegular/cClassTribReg', 'gTribRegular/CSTReg'],
    ('tabela2', 'ibs cbs regular', 'cbs_aliquota'): ['gTribRegular/pAliqEfetRegCBS'],
    ('tabela2', 'ibs cbs regular', 'ibs_uf_aliquota'): ['gTribRegular/pAliqEfetRegIBSUF'],
    ('tabela2', 'ibs cbs regular', 'ibs_mun_aliquota'): ['gTribRegular/pAliqEfetRegIBSMun'],
    ('tabela2', 'icms', 'st'): ['ICMS/CST', 'ICMS/CSOSN'],
    ('tabela2', 'icms', 'codigo_cest'): ['CEST'],
    ('tabela2', 'icms', 'aliquota'): ['ICMS/pICMS'],
    ('tabela2', 'icms', 'reducao'): ['ICMS/pRedBC'],
    ('tabela2', 'icms', 'origem'): ['ICMS/orig'],
    ('tabela2', 'icms', 'modalidade_bc'): ['ICMS/modBC'],
    ('tabela2', 'icms interestadual', 'aliquota_interestadual'): ['ICMSUFDest/pICMSInter'],
    ('tabela2', 'icms interestadual', 'aliquota_interna'): ['ICMSUFDest/pICMSUFDest'],
    ('tabela2', 'icms st', 'aliquota'): ['ICMS/pICMSST'],
    ('tabela2', 'icms st', 'reducao'): ['ICMS/pRedBCST'],
    ('tabela2', 'icms st', 'modalidade_bc'): ['ICMS/modBCST'],
    ('tabela2', 'pis', 'st'): ['PIS/CST'],
    ('tabela2', 'pis', 'aliquota'): ['PIS/pPIS'],
    ('tabela2', 'cofins', 'st'): ['COFINS/CST'],
    ('tabela2', 'cofins', 'aliquota'): ['COFINS/pCOFINS'],
    ('tabela2', 'código de benefício fiscal', 'cbnef'): ['cBenef'],
    ('tabela2', 'código de benefício fiscal', 'uf'): [],
    ('tabela2', 'ipi', 'st'): ['IPI/CST'],
    ('tabela2', 'ipi', 'aliquota'): ['IPI/pIPI'],
    ('tabela2', 'ipi', 'codigo_enquadramento_legal'): ['IPI/cEnq'],
}


def ler_dicionario(caminho):
    telas, atual, sub = [], None, None
    for linha in Path(caminho).read_text(encoding='utf-8').splitlines():
        linha = linha.strip()
        if linha.startswith('Menu:'):
            atual = {'menu': linha[5:].strip(), 'rota': None, 'campos': []}
            telas.append(atual)
            sub = None
        elif linha.startswith('Rota:') and atual is not None:
            atual['rota'] = linha[5:].strip()
        elif re.match(r'^\[.*\]$', linha):
            sub = re.sub(r'^\[(?:Relacionada\s*-\s*)?|\]$', '', linha).strip()
            if sub.lower() == 'tabela principal':
                sub = None
        elif atual is not None and ' = ' in linha:
            nome, rotulo = linha.split(' = ', 1)
            nome = nome.strip().lstrip('_')
            if re.match(r'^[a-z][a-z0-9_]*$', nome):
                atual['campos'].append((nome, rotulo.strip(), sub))
    return telas


def grupo_de(nome, sub, doc):
    if sub and sub.lower() in SUBSECAO_GRUPO:
        return SUBSECAO_GRUPO[sub.lower()]
    for suf, g in SUFIXO_GRUPO:
        if nome.endswith(suf):
            return g
    for pre, g in PREFIXO_GRUPO:
        if nome.startswith(pre):
            if g in ('gIBSUF', 'gIBSMun', 'gCBS', 'gIBS', 'gIBSCBSMono') and '_total' in nome and doc == 'nfe':
                return 'IBSCBSTot'
            return g
    return None


def main():
    dic_txt, focus_json = sys.argv[1], sys.argv[2]
    focus = json.loads(Path(focus_json).read_text(encoding='utf-8'))
    tags = {}  # (doc, nome) -> set(tags)
    for f in focus:
        folha = re.sub(r'\[\d+\]', '', f['focus_field_path']).split('.')[-1]
        tags.setdefault((f['doc_type'], folha), set()).add(f['tag'])

    pagina = json.loads(PAGINA.read_text(encoding='utf-8'))
    rota_tela = {v['rota']: k for k, v in pagina['telas'].items()}
    saida, sem_tela, ligados, total = [], [], 0, 0
    for t in ler_dicionario(dic_txt):
        tela = rota_tela.get(t['rota'])
        if not tela:
            sem_tela.append(t['rota'])
            continue
        vistos = set()
        for nome, rotulo, sub in t['campos']:
            total += 1
            manual = MANUAL.get((tela, (sub or '').lower() or None, nome))
            achadas = list(manual) if manual is not None else []
            for doc in ([] if manual is not None else DOCS_DA_TELA.get(tela, [])):
                for tag in sorted(tags.get((doc, nome), ())):
                    g = grupo_de(nome, sub, doc)
                    # Totais da NF-e: grupo interno + IBSCBSTot ("IBSCBSTot/gIBSUF/vDif").
                    if g == 'IBSCBSTot':
                        interno = 'gMono' if 'Mono' in tag else next((gg for pre, gg in PREFIXO_GRUPO if nome.startswith(pre) and gg), None)
                        achadas.append(f'IBSCBSTot/{interno}/{tag}' if interno and interno != 'IBSCBSTot' else f'IBSCBSTot/{tag}')
                    else:
                        achadas.append(f'{g}/{tag}' if g else tag)
            achadas = sorted(set(achadas))
            if not achadas:
                continue
            campo = f'{sub}: {rotulo}' if sub else rotulo
            chave = (tela, campo)
            if chave in vistos:
                continue
            vistos.add(chave)
            ligados += 1
            saida.append({'tela': tela, 'campo': campo, 'tags': achadas})

    pagina['campos_dicionario'] = saida
    texto = json.dumps(pagina, ensure_ascii=False, indent=2) + '\n'
    PAGINA.write_text(texto, encoding='utf-8')
    FUNCAO.write_text(texto, encoding='utf-8')
    print(f'{ligados} de {total} campos do dicionário ligados a tags do XML; telas sem rota conhecida: {sem_tela or "nenhuma"}')


if __name__ == '__main__':
    main()
