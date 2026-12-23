#!/usr/bin/env python3
"""Agente do NotebookLM: cria perguntas no notebook e grava as respostas no repo.

Roda no computador onde o `notebooklm login` foi feito. Não guarda login nem
chave nenhuma: usa a sessão do CLI `notebooklm` instalado.

Uso:
  python3 notebooklm/agente.py --notebook "<nome ou id>" [--total 100] [--rejeicoes 90] [--publicar]

Cada rodada faz pelo menos --total perguntas: --rejeicoes delas vêm do catálogo
(rejeicoes.tsv), na ordem, pulando as já feitas; o resto vem dos temas
(temas.txt). As perguntas feitas ficam em perguntadas.txt, para não repetir.

Saída: notebooklm/respostas/AAAA-MM-DD-HHMM.json. Com --publicar o agente faz
commit e push sozinho; o workflow "Importar respostas do NotebookLM" grava
cada resposta como resolução pendente no Supabase. Para rodar a cada hora,
veja agendar.sh.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import re
import hashlib
import shutil
import subprocess
import sys
import time
from pathlib import Path

import ficha as fichas

AQUI = Path(__file__).resolve().parent
# 3 ou 4 dígitos, ou E + 4 na NFS-e Nacional. Anos (19xx e 20xx) e números maiores (NCM, CNPJ) não são código.
CODIGO_REJ = re.compile(r'(?:rejei[cç][aã]o|c[oó]digo|cStat)\D{0,12}?(?<!\d)(E\d{4}|(?!(?:19|20)\d\d(?!\d))\d{3,4})(?!\d)', re.I)
PERGUNTA_REJ = re.compile(r'Rejeição (E?\d+) d[ao] ([\w-]+) \(')
MENSAGEM_REJ = re.compile(r'\((.*)\): o que causa')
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


REDE = re.compile(r'network|timed? ?out|connect', re.I)
ESPERAS = (10, 30, 60)


def listar(*args: str) -> dict:
    """cli() para listagens: tenta de novo em falha de rede. Não use em `ask`, que gasta a cota diária."""
    for espera in (*ESPERAS, None):
        try:
            return cli(*args)
        except (RuntimeError, subprocess.TimeoutExpired) as e:
            if not REDE.search(str(e)):
                raise
            if espera is None:
                sys.exit(f'O NotebookLM não respondeu depois de {len(ESPERAS) + 1} tentativas ({e}). '
                         'Nenhuma pergunta foi feita. Confira a internet e rode "notebooklm list".')
            print(f'  Sem resposta do NotebookLM; tento de novo em {espera}s.', flush=True)
            time.sleep(espera)


def achar_notebook(nome: str) -> tuple[str, str]:
    dados = listar('list')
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
    dados = listar('source', 'list', '-n', nb)
    lista = dados.get('sources', dados if isinstance(dados, list) else [])
    return {s.get('id'): s.get('title') or s.get('url') or 'Fonte do notebook' for s in lista}


CONSULTAS = {'feitas': 0, 'max': 10**9}


def perguntar(nb: str, texto: str) -> dict:
    # Toda consulta conta no limite diário do NotebookLM, inclusive as que geram perguntas.
    if CONSULTAS['feitas'] >= CONSULTAS['max']:
        raise RuntimeError('limite de consultas da rodada atingido')
    CONSULTAS['feitas'] += 1
    return cli('ask', texto, '-n', nb)


def gerar_perguntas(nb: str, tema: str, n: int) -> list[str]:
    pedido = (f'Com base só nas fontes deste notebook, liste {n} perguntas práticas e diferentes que um '
              f'emissor de documentos fiscais faria sobre: {tema}. Uma pergunta por linha, sem numeração, '
              'sem texto antes ou depois.')
    resp = str(perguntar(nb, pedido).get('answer', ''))
    linhas = [re.sub(r'^\s*(?:[-*•]|\d+[.)])\s*', '', l).strip() for l in resp.splitlines()]
    return [l for l in linhas if l.endswith('?') and 10 <= len(l) <= 400][:n]


NOME_DOC = {'nfe': 'NF-e', 'cte': 'CT-e', 'mdfe': 'MDF-e', 'nfse': 'NFS-e'}
ARTIGO = {'nfe': 'da', 'cte': 'do', 'mdfe': 'do', 'nfse': 'da'}
# O NotebookLM admite que as fontes não trazem a regra e completa com um roteiro genérico.
SEM_REGRA = re.compile(r'fontes[^.\n]{0,80}\bnão (?:trazem|cont[êe]m|apresentam|incluem|possuem|mencionam|detalham|explicam|abordam)\b'
                       r'[^.\n]{0,40}\b(?:regra|explicação|rejeição)', re.I)
LIMITE = re.compile(r'limit|quota|429|too many|rate', re.I)


def chave(pergunta: str) -> str:
    return hashlib.sha1(re.sub(r'\W+', ' ', pergunta.lower()).strip().encode()).hexdigest()[:16]


# Só vale para pergunta do catálogo: numa pergunta de tema, com vários códigos, a ressalva pode ser de um só.
NAO_CONSTA = re.compile(r'\bnão const(?:a|am|e|em)\b[^.\n]{0,60}\b(?:detalhad|catalogad|listad|fontes|caderno|notebook)', re.I)
PARTE_CLIENTE = re.compile(r'^#+[ *\d.]*Resposta para o Cliente[ *:]*$', re.I | re.M)
# Último parágrafo, de uma linha, que começa com um emoji: "🔍 Quer que eu…", "📋 Se quiser…".
CONVITE = re.compile(r'(?:\n+-{3,})?\n+[ *]*[\U0001F300-\U0001FAFF\u2600-\u27BF][^\n]*\s*$')


def sem_regra(resposta: str, pergunta: str = '') -> bool:
    texto = resposta.replace('*', '')
    return bool(SEM_REGRA.search(texto) or (PERGUNTA_REJ.match(pergunta) and NAO_CONSTA.search(texto)))


def parte_cliente(resposta: str) -> str:
    """Tira a análise interna do suporte e o convite final do NotebookLM. Use depois de sem_regra()."""
    m = PARTE_CLIENTE.search(resposta)
    return CONVITE.sub('', resposta[m.end():] if m else resposta).strip()


def ler_feitas(arq: Path) -> set[str]:
    if not arq.exists():
        return set()
    return {l.split('\t', 1)[0] for l in arq.read_text(encoding='utf-8').splitlines() if l and not l.startswith('#')}


def perguntas_de_rejeicao(arq: Path, feitas: set[str], n: int) -> list[str]:
    saida = []
    for l in arq.read_text(encoding='utf-8').splitlines():
        if n <= len(saida) or not l or l.startswith('#'):
            continue
        doc, cod, msg = (l.split('\t') + ['', ''])[:3]
        msg = re.sub(r'^Rejei[cç][aã]o:\s*', '', msg).strip()
        p = f'Rejeição {cod} {ARTIGO.get(doc, "de")} {NOME_DOC.get(doc, doc)} ({msg}): o que causa e como corrigir no emissor?'
        if not {f'rej:{doc}:{cod}', f'semfonte:{doc}:{cod}'} & feitas:
            saida.append(p)
    return saida


MAX_FALHAS = 5


def registrar(arq: Path, linha: str) -> None:
    novo = not arq.exists()
    with arq.open('a', encoding='utf-8') as f:
        if novo:
            f.write('# Perguntas já feitas ao notebook (chave e texto). O agente não repete.\n')
        f.write(linha + '\n')


def salvar(saida: Path, dados: dict) -> None:
    # Troca o arquivo de uma vez: uma queda no meio não deixa JSON cortado.
    tmp = saida.with_suffix('.tmp')
    tmp.write_text(json.dumps(dados, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    tmp.replace(saida)


def publicar(arquivos: list[Path], n: int) -> None:
    raiz = AQUI.parent
    git = lambda *a: subprocess.run(['git', '-C', str(raiz), *a], check=True, capture_output=True, text=True)
    ramo = git('rev-parse', '--abbrev-ref', 'HEAD').stdout.strip()
    if ramo != 'main':
        print(f'Não publiquei: o clone está no ramo "{ramo}", não no main.')
        return
    git('pull', '--rebase', '--autostash', '-q', 'origin', 'main')
    git('add', *[str(a) for a in arquivos])
    if subprocess.run(['git', '-C', str(raiz), 'diff', '--cached', '--quiet']).returncode == 0:
        return
    git('commit', '-q', '-m', f'Respostas do NotebookLM ({n})')
    git('push', '-q', 'origin', 'HEAD:main')
    print('Publicado: o workflow importa as respostas.')


def classificar(pergunta: str, resposta: str) -> tuple[str | None, list[str]]:
    texto = f'{pergunta} {resposta}'
    m = PERGUNTA_REJ.match(pergunta)
    doc = next((d for d, rx in DOCS.items() if re.search(rx, pergunta, re.I)), None)
    if m:  # Pergunta do catálogo: os outros códigos citados na resposta são só referência.
        return doc, [m.group(1)]
    return doc, sorted({c.upper() for c in CODIGO_REJ.findall(texto)})


def limpar_resposta(texto: str) -> str:
    # Tira as marcas de citação do NotebookLM ([1], [2, 3]).
    return re.sub(r'\s*\[\d+(?:\s*[,-]\s*\d+)*\]', '', texto).strip()


def para_converter(pasta: Path, feitas: set[str]) -> list[dict]:
    """Respostas de rejeição já gravadas, sem ficha: a última de cada pergunta."""
    ultima: dict[str, dict] = {}
    for arq in sorted(pasta.glob('*.json')):
        for it in json.loads(arq.read_text(encoding='utf-8')).get('itens', []):
            if PERGUNTA_REJ.match(str(it.get('pergunta', ''))) and not it.get('so_ficha'):
                ultima[it['pergunta']] = it
    return [it for p, it in ultima.items() if not it.get('ficha') and f'ficha:{chave(p)}' not in feitas]


# O NotebookLM recusa pergunta com mais de uns 4.000 caracteres ("status 3").
MAX_PERGUNTA = 3950


def pedido_conversao(item: dict, doc: str, catalogo: dict) -> str | None:
    """Pedido da ficha a partir do texto aprovado; None se não couber inteiro (cortar perderia passos)."""
    texto = fichas.compacto(item['resposta'])
    ped = ('Converta esta resposta aprovada na ficha da solução, só com o que está nela. Responda só com o bloco.\n\n'
           f'{item["pergunta"]}\n{texto}' + fichas.pedido(doc, catalogo, texto))
    return ped if len(ped) <= MAX_PERGUNTA else None


def converter(nb: str, pasta: Path, arq_feitas: Path, catalogo: dict, publicar_: bool) -> None:
    """Passo 3 da ficha: gera a ficha das respostas aprovadas, a partir do texto delas."""
    itens_conv = para_converter(pasta, ler_feitas(arq_feitas))
    print(f'  respostas de rejeição sem ficha: {len(itens_conv)}')
    agora = dt.datetime.now()
    saida = pasta / f'{agora:%Y-%m-%d-%H%M}-fichas.json'
    itens, feitas_agora, falhas = [], 0, 0
    try:
        for i, it in enumerate(itens_conv, 1):
            if CONSULTAS['feitas'] >= CONSULTAS['max']:
                print('  Limite de consultas da rodada: paro aqui.')
                break
            m = PERGUNTA_REJ.match(it['pergunta'])
            doc = next((d for d, n in NOME_DOC.items() if n == m.group(2)), None)
            if not doc:
                continue
            ped = pedido_conversao(it, doc, catalogo)
            if not ped:
                # Não gasta consulta; fica marcada para não tentar de novo a cada rodada.
                registrar(arq_feitas, f'ficha:{chave(it["pergunta"])}\t(longa demais) ' + it['pergunta'][:180])
                print(f'  [{i}/{len(itens_conv)}] longa demais para converter, fica só o texto', flush=True)
                continue
            try:
                r = perguntar(nb, ped)
            except (RuntimeError, subprocess.TimeoutExpired) as e:
                print(f'  [{i}/{len(itens_conv)}] falhou: {e}', flush=True)
                falhas += 1
                if LIMITE.search(str(e)) or falhas >= MAX_FALHAS:
                    break
                continue
            falhas = 0
            _, bruta = fichas.separar(limpar_resposta(str(r.get('answer', ''))))
            msg = MENSAGEM_REJ.search(it['pergunta'])
            f, erros, avisos = fichas.montar(bruta or {}, codigo=m.group(1), documento=doc,
                                             mensagem=msg.group(1) if msg else '', fontes=it.get('fontes') or [], cat=catalogo)
            if f:
                novo = {**it, 'ficha': f, 'so_ficha': True}
                if avisos:
                    novo['ficha_avisos'] = avisos
                itens.append(novo)
                salvar(saida, {'notebook': '', 'gerado_em': agora.isoformat(timespec='seconds'), 'itens': itens})
                aviso = 'ficha ok' + (f' ({len(avisos)} avisos)' if avisos else '')
            else:
                aviso = 'sem ficha (' + ('não veio' if not bruta else '; '.join(erros[:2])) + ')'
            registrar(arq_feitas, f'ficha:{chave(it["pergunta"])}\t' + it['pergunta'][:200])
            feitas_agora += 1
            print(f'  [{i}/{len(itens_conv)}] {aviso}', flush=True)
    except KeyboardInterrupt:
        print('\n  Interrompido: guardo o que já veio.')
    if itens:
        print(f'{len(itens)} fichas em {saida.relative_to(AQUI.parent)}.')
    if publicar_ and feitas_agora:
        publicar([arq_feitas, pasta], len(itens))


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--notebook', required=True, help='nome ou id do notebook')
    ap.add_argument('--temas', default=str(AQUI / 'temas.txt'))
    ap.add_argument('--rejeicoes-arq', default=str(AQUI / 'rejeicoes.tsv'))
    ap.add_argument('--feitas', default=str(AQUI / 'perguntadas.txt'))
    ap.add_argument('--total', type=int, default=100, help='mínimo de perguntas por rodada')
    ap.add_argument('--rejeicoes', type=int, default=90, help='quantas vêm do catálogo de rejeições')
    ap.add_argument('--por-tema', type=int, default=5, help='perguntas pedidas por tema')
    ap.add_argument('--perguntas', help='arquivo com perguntas prontas (uma por linha); pula a geração')
    ap.add_argument('--max-consultas', type=int, default=100,
                    help='teto de consultas ao NotebookLM na rodada (no plano gratuito, use 50)')
    ap.add_argument('--repetir-sem-fonte', action='store_true',
                    help='pergunta de novo as rejeições sem regra nas fontes (use depois de adicionar fontes)')
    ap.add_argument('--publicar', action='store_true', help='commit e push das respostas ao terminar')
    ap.add_argument('--converter', action='store_true',
                    help='em vez de perguntar, gera a ficha das respostas de rejeição já gravadas, a partir do texto delas')
    a = ap.parse_args()
    CONSULTAS['max'] = a.max_consultas
    # As consultas que geram perguntas de tema (uma a cada --por-tema) saem do mesmo teto.
    a.total = min(a.total, a.max_consultas - -(-max(a.total - a.rejeicoes, 0) // max(a.por_tema, 1)))

    catalogo = fichas.carregar_catalogo()
    nb, titulo = achar_notebook(a.notebook)
    fontes = titulos_das_fontes(nb)
    print(f'Notebook: {titulo} ({len(fontes)} fontes)')
    arq_feitas = Path(a.feitas)
    if a.converter:
        converter(nb, AQUI / 'respostas', arq_feitas, catalogo, a.publicar)
        return
    feitas = ler_feitas(arq_feitas)
    if a.repetir_sem_fonte:
        feitas = {f for f in feitas if not f.startswith('semfonte:')}

    if a.perguntas:
        perguntas = [l.strip() for l in Path(a.perguntas).read_text(encoding='utf-8').splitlines() if l.strip()]
    else:
        rej = Path(a.rejeicoes_arq)
        perguntas = perguntas_de_rejeicao(rej, feitas, a.rejeicoes) if rej.exists() else []
        print(f'  rejeições do catálogo: {len(perguntas)} perguntas')
        temas = [l.strip() for l in Path(a.temas).read_text(encoding='utf-8').splitlines()
                 if l.strip() and not l.startswith('#')]
        # Começa num tema diferente a cada hora, para variar o assunto.
        ini = dt.datetime.now().hour % max(len(temas), 1)
        for t in temas[ini:] + temas[:ini]:
            if len(perguntas) >= a.total:
                break
            try:
                novas = [p for p in gerar_perguntas(nb, t, a.por_tema) if chave(p) not in feitas]
            except RuntimeError as e:
                print(f'  {t}: falhou ({e})')
                if LIMITE.search(str(e)):
                    break
                continue
            perguntas = list(dict.fromkeys(perguntas + novas))
            print(f'  {t}: {len(novas)} perguntas novas')
    perguntas = list(dict.fromkeys(perguntas))[:a.total]

    # Cada resposta é salva na hora: queda ou Ctrl+C no meio não perde o que já veio.
    agora = dt.datetime.now()
    pasta = AQUI / 'respostas'
    saida = pasta / f'{agora:%Y-%m-%d-%H%M}.json'
    itens, feitas_agora, falhas = [], 0, 0
    try:
        for i, p in enumerate(perguntas, 1):
            m = PERGUNTA_REJ.match(p)
            doc_rej = next((d for d, n in NOME_DOC.items() if m and n == m.group(2)), None)
            try:
                # Pergunta de rejeição: pede também a ficha da solução, num bloco à parte.
                r = perguntar(nb, p + (fichas.pedido(doc_rej, catalogo) if doc_rej else ''))
            except (RuntimeError, subprocess.TimeoutExpired) as e:
                print(f'  [{i}/{len(perguntas)}] falhou: {e}', flush=True)
                falhas += 1
                if LIMITE.search(str(e)):
                    print('  Limite de consultas do NotebookLM: paro aqui.')
                    break
                if falhas >= MAX_FALHAS:
                    print(f'  {MAX_FALHAS} falhas seguidas: paro aqui.')
                    break
                continue
            falhas = 0
            resposta, bruta = fichas.separar(limpar_resposta(str(r.get('answer', ''))))
            falta = sem_regra(resposta, p)
            resposta = parte_cliente(resposta)
            ids = list(dict.fromkeys(ref.get('source_id') for ref in r.get('references', []) if ref.get('source_id')))
            if falta:
                aviso = 'as fontes não trazem a regra, ignorada'
            elif len(resposta) < 40 or not ids:
                aviso = 'sem resposta com fonte, ignorada'
            else:
                aviso = 'ok'
                doc, codigos = classificar(p, resposta)
                item = {'pergunta': p, 'resposta': resposta[:5800], 'doc_type': doc_rej or doc, 'codigos': codigos,
                        'fontes': [{'titulo': fontes.get(s, 'Fonte do notebook'), 'url': None} for s in ids][:8]}
                if m and doc_rej:
                    msg = MENSAGEM_REJ.search(p)
                    f, erros, avisos = fichas.montar(bruta or {}, codigo=m.group(1), documento=doc_rej,
                                                     mensagem=msg.group(1) if msg else '', fontes=item['fontes'], cat=catalogo)
                    if f:
                        item['ficha'] = f
                        aviso = 'ok, com ficha' + (f' ({len(avisos)} avisos)' if avisos else '')
                    else:
                        aviso = 'ok, sem ficha (' + ('não veio' if not bruta else '; '.join(erros[:2])) + ')'
                    if avisos:
                        item['ficha_avisos'] = avisos
                itens.append(item)
                salvar(saida, {'notebook': titulo, 'gerado_em': agora.isoformat(timespec='seconds'), 'itens': itens})
            # Só marca como feita depois de salvar a resposta.
            registrar(arq_feitas, (f'{"semfonte" if falta else "rej"}:{doc_rej}:{m.group(1)}' if doc_rej else chave(p)) + '\t' + p[:200])
            feitas_agora += 1
            print(f'  [{i}/{len(perguntas)}] {aviso}', flush=True)
    except KeyboardInterrupt:
        print('\n  Interrompido: guardo o que já veio.')

    if itens:
        print(f'{len(itens)} respostas em {saida.relative_to(AQUI.parent)}.')
    if a.publicar and feitas_agora:
        # A pasta inteira: inclui respostas de uma rodada anterior que caiu antes de publicar.
        publicar([arq_feitas, pasta], len(itens))


if __name__ == '__main__':
    main()
