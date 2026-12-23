"""Ficha de solução: a resposta de uma rejeição em campos fixos.

O NotebookLM responde em Markdown (o texto que o chat mostra) e, no fim, num
bloco ```json, a ficha. Este módulo separa o bloco do texto, completa o que o
agente já sabe (código, documento, mensagem, fontes), traduz o caminho de menu
para a tela do catálogo do CAVOK e confere tudo.

Uma ficha com erro é descartada (a resposta em texto segue valendo). Avisos não
descartam: apontam campo que o catálogo ainda não liga à tela.

Lógica pura: sem rede. Só a biblioteca padrão.
"""
from __future__ import annotations

import json
import re
import unicodedata
from pathlib import Path

CATALOGO = Path(__file__).resolve().parents[1] / 'supabase' / 'functions' / '_shared' / 'cavok_campos.json'

# Telas que valem para cada documento (as mesmas de telas_cavok.ts).
TELAS_POR_DOC = {
    'nfe': ['nfe', 'tabela2', 'pedido', 'documentoimportacao', 'cliente', 'sede', 'servico'],
    'nfce': ['nfe', 'tabela2', 'pedido', 'cliente', 'sede'],
    'cte': ['cte', 'cteos', 'cteaero', 'cliente', 'sede'],
    'cteos': ['cteos', 'cte', 'cteaero', 'cliente', 'sede'],
    'mdfe': ['mdfe', 'sede'],
    'nfse': ['nfsenacional', 'nfse', 'servico', 'cliente', 'sede'],
}
REENVIO = ('mesmo_numero', 'novo_numero', 'nao_reenviar')
MAX_PASSOS = 6
MAX_CAUSA = 600

MAX_CAMPOS = 4


def compacto(texto: str) -> str:
    """Texto em Markdown sem negrito, crase nem espaço sobrando: cabe mais no limite da pergunta."""
    t = re.sub(r'\*\*|`', '', texto)
    t = re.sub(r'^\s*[*+-]\s+', '- ', t, flags=re.M)
    t = re.sub(r'[ \t]+', ' ', t)
    return re.sub(r'\n{2,}', '\n', t).strip()


def pedido(documento: str | None, cat: dict, texto: str = '') -> str:
    """O que vai junto de cada pergunta de rejeição: a ficha, com os menus que valem para o documento.

    Com texto, só os menus que ele cita (se citar algum): o pedido fica curto."""
    telas = [t for t in TELAS_POR_DOC.get(documento or '', []) if t in cat['telas']]
    citadas = [t for t in telas if _sem_acento(cat['telas'][t]['menu'].split(' > ')[-1]) in _sem_acento(texto)]
    menus = '; '.join(f'"{cat["telas"][t]["menu"]}"' for t in (citadas or telas))
    return (
        '\n\nDepois da resposta, acrescente um bloco ```json com a ficha da solução, só com o que está acima, '
        'nestas chaves: "causa" (até 3 frases), "pergunta_antes" (opcional: uma pergunta que decide o caminho), '
        f'"telas" (só as telas em que a correção é feita, cada uma {{"menu": um destes, exatamente: {menus}, '
        f'"campos": até {MAX_CAMPOS} campos que a correção muda ou que precisam ser conferidos, cada um '
        '{"campo": rótulo do campo na tela, "conferir": o que conferir nele}}), '
        '"passos" (até 6, em ordem), "se_nao_resolver" (opcional: lista de {"se": situação, "fazer": o que fazer}) '
        'e "reenvio" ("mesmo_numero", "novo_numero" ou "nao_reenviar"). Sem Markdown dentro do JSON.'
    )

BLOCO = re.compile(r'\n*```(?:json)?[ \t]*\n(\s*\{.*?)```[ \t]*', re.S)


def _sem_acento(s: str) -> str:
    s = unicodedata.normalize('NFD', str(s)).encode('ascii', 'ignore').decode()
    return re.sub(r'\s+', ' ', s).strip().lower()


def carregar_catalogo(caminho: Path = CATALOGO) -> dict:
    dados = json.loads(Path(caminho).read_text(encoding='utf-8'))
    campos: dict[str, dict[str, set[str]]] = {}
    for c in dados['campos'] + dados.get('campos_dicionario', []):
        campos.setdefault(c['tela'], {}).setdefault(c['campo'], set()).update(c.get('tags', []))
    por_menu = {_sem_acento(t['menu']): tid for tid, t in dados['telas'].items()}
    return {'telas': dados['telas'], 'campos': campos, 'por_menu': por_menu}


def separar(resposta: str) -> tuple[str, dict | None]:
    """Tira o último bloco ```json da resposta. Devolve (texto, ficha ou None)."""
    blocos = list(BLOCO.finditer(resposta))
    if not blocos:
        return resposta, None
    m = blocos[-1]
    texto = (resposta[:m.start()] + resposta[m.end():]).strip()
    try:
        ficha = json.loads(m.group(1))
    except json.JSONDecodeError:
        return texto, None
    return texto, ficha if isinstance(ficha, dict) else None


def _tela(menu: str, cat: dict) -> str | None:
    # Tira anotações como "Sede (edição suporte)" e aspas.
    alvo = _sem_acento(re.sub(r'\([^)]*\)', '', str(menu)).strip(' "\''))
    if alvo in cat['por_menu']:
        return cat['por_menu'][alvo]
    if alvo in cat['telas']:  # já veio o id da tela
        return alvo
    # Só o fim do caminho ("Sede", "CTe - OS"), se ele for de uma tela só.
    fim = [t for m, t in cat['por_menu'].items() if m.split(' > ')[-1] == alvo.split(' > ')[-1]]
    return fim[0] if len(fim) == 1 else None


def montar(bruta: dict, *, codigo: str, documento: str | None, mensagem: str, fontes: list[dict], cat: dict) -> tuple[dict | None, list[str], list[str]]:
    """Completa e confere a ficha. Devolve (ficha ou None, erros, avisos)."""
    erros: list[str] = []
    avisos: list[str] = []
    texto = lambda v: re.sub(r'\s+', ' ', str(v or '')).strip()

    ficha: dict = {'codigo': str(codigo), 'documento': documento, 'mensagem': texto(mensagem), 'causa': texto(bruta.get('causa'))}
    if texto(bruta.get('pergunta_antes')):
        ficha['pergunta_antes'] = texto(bruta['pergunta_antes'])

    if not re.fullmatch(r'E?\d{3,4}', ficha['codigo']):
        erros.append('código precisa ter 3 ou 4 dígitos')
    if documento not in TELAS_POR_DOC:
        erros.append(f'documento "{documento}" sem telas no catálogo')
    if not ficha['causa']:
        erros.append('falta a causa')
    elif len(ficha['causa']) > MAX_CAUSA:
        avisos.append(f'causa longa ({len(ficha["causa"])} caracteres)')

    telas = []
    for t in bruta.get('telas') or []:
        if not isinstance(t, dict):
            continue
        tid = _tela(t.get('menu') or t.get('tela') or '', cat)
        if not tid:
            erros.append(f'menu "{texto(t.get("menu"))}" não é uma tela do catálogo')
            continue
        if documento in TELAS_POR_DOC and tid not in TELAS_POR_DOC[documento]:
            erros.append(f'tela {tid} não vale para {documento}')
            continue
        campos = []
        for c in t.get('campos') or []:
            if not isinstance(c, dict) or not texto(c.get('campo')):
                continue
            nome = texto(c['campo'])
            if nome not in cat['campos'].get(tid, {}):
                avisos.append(f'campo "{nome}" não está catalogado na tela {tid}')
            campos.append({'campo': nome, 'conferir': texto(c.get('conferir'))})
        if len(campos) > MAX_CAMPOS:
            avisos.append(f'{len(campos)} campos na tela {tid}; ficam os {MAX_CAMPOS} primeiros')
            campos = campos[:MAX_CAMPOS]
        if campos:
            telas.append({'tela': tid, 'campos': campos})
    if not telas:
        erros.append('nenhuma tela do catálogo')
    ficha['telas'] = telas

    passos = [texto(p) for p in bruta.get('passos') or [] if texto(p)]
    if not passos:
        erros.append('faltam os passos')
    elif len(passos) > MAX_PASSOS:
        avisos.append(f'{len(passos)} passos; ficam os {MAX_PASSOS} primeiros')
        passos = passos[:MAX_PASSOS]
    ficha['passos'] = passos

    snr = [{'se': texto(s.get('se')), 'fazer': texto(s.get('fazer'))}
           for s in bruta.get('se_nao_resolver') or [] if isinstance(s, dict) and texto(s.get('se')) and texto(s.get('fazer'))]
    if snr:
        ficha['se_nao_resolver'] = snr

    ficha['reenvio'] = texto(bruta.get('reenvio'))
    if ficha['reenvio'] not in REENVIO:
        erros.append(f'reenvio deve ser um de {", ".join(REENVIO)}')

    ficha['fontes'] = [{'titulo': texto(f.get('titulo'))} for f in fontes if texto(f.get('titulo'))]
    if not ficha['fontes']:
        erros.append('sem fonte')

    if re.search(r'\*\*|`', json.dumps(ficha, ensure_ascii=False)):
        erros.append('Markdown dentro da ficha')
    return (None if erros else ficha), erros, avisos
