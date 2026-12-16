#!/usr/bin/env python3
"""Completa "campos_dicionario" de docs/data/cavok-campos.json com os campos
das telas de emissão do CAVOK (NF-e e CT-e OS) que viram um campo da Focus.

Cada campo dessas telas diz a chave do JSON da emissão em que vira
(docs/data/cavok-nfe-json.json, cavok-cteos-json.json). As páginas de campos
da Focus (campos.focusnfe.com.br) dizem a tag do XML de cada chave. Daí:
campo do CAVOK -> chave Focus -> tag do XML. Só entram campos enviados à
Focus ("enviado" diferente de false) e tags que o dicionário ainda não liga
àquela tela.

Uso:
  python3 completar_dicionario_focus.py <focus_campos.json>
  focus_campos.json: {"nfe": [{"campo": "ibs_uf_valor", "tag": "vIBSUF"}], "cte": [...]}
  (gerado das páginas NotaFiscalXML e ConhecimentoTransporteSimpXML da Focus)
"""
import json
import sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
PAGINA = RAIZ / 'docs' / 'data' / 'cavok-campos.json'
FUNCAO = RAIZ / 'supabase' / 'functions' / '_shared' / 'cavok_campos.json'
TELAS = [('nfe', 'cavok-nfe-json.json', 'nfe'), ('cteos', 'cavok-cteos-json.json', 'cte')]


def main():
    focus = json.loads(Path(sys.argv[1]).read_text(encoding='utf-8'))
    pagina = json.loads(PAGINA.read_text(encoding='utf-8'))
    saida = pagina.setdefault('campos_dicionario', [])
    novos = 0
    for tela, arquivo, doc in TELAS:
        tags_da_chave = {}
        for r in focus.get(doc, []):
            if r.get('tag'):
                tags_da_chave.setdefault(r['campo'], set()).add(r['tag'])
        ja = {t.split('/')[-1] for c in pagina['campos'] + saida if c['tela'] == tela for t in c['tags']}
        dic = json.loads((RAIZ / 'docs' / 'data' / arquivo).read_text(encoding='utf-8'))
        for c in dic['campos']:
            if c.get('enviado') is False:
                continue
            tags = set()
            for chave in c.get('json') or []:
                folha = str(chave).split('.')[-1].split('[')[0]
                tags |= tags_da_chave.get(folha, set())
            tags -= ja
            if not tags:
                continue
            saida.append({'tela': tela, 'campo': c['rotulo'], 'tags': sorted(tags), 'confirmar': True})
            ja |= tags
            novos += 1
    texto = json.dumps(pagina, ensure_ascii=False, indent=2) + '\n'
    PAGINA.write_text(texto, encoding='utf-8')
    FUNCAO.write_text(texto, encoding='utf-8')
    print(f'{novos} campos do CAVOK ligados a tags novas pela Focus')


if __name__ == '__main__':
    main()
