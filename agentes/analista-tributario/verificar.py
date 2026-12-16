#!/usr/bin/env python3
"""
Verificador do analista tributário.

Nada entra na base de conhecimento sem passar por aqui. Para cada item
candidato, o script:

  1. baixa de novo cada fonte citada e confere que o trecho literal existe
     nela (sem acento, caixa ou espaço diferentes);
  2. confere que cada base legal citada aparece nos trechos;
  3. confere que todo número da resposta (alíquota, prazo, artigo, valor,
     data) aparece nos trechos ou na pergunta;
  4. recusa resposta vazia, longa demais ou com fonte fora de https.

Itens aprovados só com fontes oficiais (.gov.br) entram publicados; os
outros entram pendentes para um revisor. Com --importar, grava os itens,
as fontes lidas e a rodada no banco pela API de gestão do Supabase.

Uso:
  python3 -I verificar.py candidatos.json            # só verifica
  python3 -I verificar.py candidatos.json --importar  # verifica e grava

Formato de candidatos.json:
  {
    "itens": [{
      "pergunta": "...?", "resposta": "...", "tema": "...",
      "tipo_fonte": "solucao_consulta", "uf": "SP", "doc_type": "nfe",
      "base_legal": ["art. 391 do RICMS/2000"], "codigos_rejeicao": [],
      "fontes": [{"url": "https://...", "titulo": "...", "trecho": "texto literal",
                  "rfb": {"tipo": 72, "numero": "177", "ano": "2026"}}]
    }],
    "fontes_lidas": [{"url": "https://...", "tipo": "solucao_consulta",
                      "orgao": "Cosit", "ref": "SC Cosit 177/2026",
                      "titulo": "...", "publicado_em": "2026-09-23",
                      "itens": 1, "observacao": "..."}],
    "rodada": {"inicio": "2026-12-11T10:00:00Z", "resumo": "..."},
    "lacunas_sem_fonte": [{"chave": "...", "nota": "o que foi procurado e onde"}],
    "reconferidas": [{"id": "<uuid de duvidas_para_revisar>", "ainda_vale": true}]
  }
Um item pode ter "lacuna": "<chave da fila_lacunas>" quando responde uma
pergunta da fila. Publicado, a lacuna é marcada como respondida.
O campo "rfb" só é preciso para atos do portal de normas da Receita, cuja
página é um aplicativo: o texto vem da API de pesquisa do próprio portal.
"""
from __future__ import annotations

import html
import json
import os
import re
import secrets
import subprocess
import sys
import tempfile
import unicodedata
import urllib.error
import urllib.request

USER_AGENT = 'CAVOK-AnalistaTributario/1.0 (verificador de fontes)'
RFB_API = 'https://normas.receita.fazenda.gov.br/api/indexacao/ato/pesquisar'
PROJECT_REF = os.environ.get('SUPABASE_PROJECT_REF', 'okgkebsridvnkyhewijk')
TIPOS_FONTE = {'solucao_consulta', 'resposta_consulta_uf', 'legislacao', 'diario_oficial',
               'nota_tecnica', 'orientacao_oficial'}


# ---------------------------------------------------------------- texto ---

def normalizar(t: str) -> str:
    """Sem acento, minúsculas, aspas/travessões unificados, um espaço só."""
    t = html.unescape(str(t or ''))
    t = unicodedata.normalize('NFKD', t)
    t = ''.join(c for c in t if not unicodedata.combining(c))
    t = t.lower()
    t = re.sub(r'[‘’‚‛`´]', "'", t)
    t = re.sub(r'[“”„‟]', '"', t)
    t = re.sub(r'[‐-―−]', '-', t)
    t = re.sub(r'\bn\s*[°º.]\s*', 'n ', t)          # nº / n° / n.
    t = re.sub(r'[°ºª]', '', t)
    t = re.sub(r'\bartigo\b', 'art', t)
    t = re.sub(r'\bart\.', 'art', t)
    t = re.sub(r'\s+', ' ', t)
    return t.strip()


def compactar(t: str) -> str:
    """Só letras e dígitos: tolera pontuação e quebras diferentes no PDF."""
    return re.sub(r'[^a-z0-9%]+', '', normalizar(t))


def html_para_texto(s: str) -> str:
    s = re.sub(r'(?is)<(script|style|noscript)\b.*?</\1>', ' ', s)
    s = re.sub(r'(?i)<br\s*/?>|</p>|</div>|</li>|</tr>|</h\d>', '\n', s)
    s = re.sub(r'<[^>]+>', ' ', s)
    return html.unescape(s)


# ---------------------------------------------------------------- fontes ---

def baixar(url: str, dados: bytes | None = None, tipo: str | None = None) -> tuple[bytes, str]:
    req = urllib.request.Request(url, data=dados, headers={'User-Agent': USER_AGENT})
    if tipo:
        req.add_header('Content-Type', tipo)
    # Os portais da NF-e e do CT-e redirecionam até receber o cookie de sessão.
    with _ABRIDOR.open(req, timeout=90) as r:
        return r.read(), r.headers.get('Content-Type', '')


import http.cookiejar  # noqa: E402
_ABRIDOR = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))


def texto_rfb(fonte: dict) -> str:
    """Ementa do ato pela API de pesquisa do portal de normas da Receita."""
    rfb = fonte.get('rfb') or {}
    m = re.search(r'(?:externa/|idAto=)(\d+)', fonte['url'])
    if not (rfb.get('numero') and rfb.get('ano')):
        raise ValueError('ato da Receita sem "rfb": {"tipo","numero","ano"}')
    corpo = {
        'tipoData': 'dataPublicacao', 'tiposAtosSelecionados': str(rfb.get('tipo', '')),
        'orgaosSelecionados': '', 'numeroAto': str(rfb['numero']), 'anoAto': str(rfb['ano']),
        'dataInicio': '', 'dataFim': '', 'publicado': True, 'internet': True,
        'apenasAtosVigentes': False, 'apenasAtosInternos': False, 'termo': '', 'refino': {},
        'ordenacaoColuna': 'publicacao', 'ordenacaoDirecao': 'desc',
        'paginacaoPaginaAtual': 1, 'paginacaoQuantidadePorPagina': 50,
    }
    bruto, _ = baixar(RFB_API, json.dumps(corpo).encode(), 'application/json')
    atos = json.loads(bruto).get('atos') or []
    if m:
        atos = [a for a in atos if str(a.get('idAto')) == m.group(1)] or atos
    if not atos:
        raise ValueError('ato não encontrado na Receita')
    return '\n'.join(html_para_texto(a.get('ementa') or '') for a in atos)


def texto_da_base(url: str) -> str | None:
    """Texto oficial que a coleta (NTs, MOCs, leis) já guardou em legal_sources.

    Os portais da Fazenda e do CGIBS recusam a nuvem; a cópia da base foi
    baixada do mesmo endereço pelos workflows de sincronização."""
    if os.environ.get('VERIFICAR_SEM_BASE'):
        return None
    u = url.replace("'", "''")
    try:
        linhas = executar_sql(
            "select texto_extraido from legal_sources where (url = '%s' or arquivo_original_url = '%s') "
            "and coalesce(texto_extraido, '') <> '' order by data_coletada desc nulls last limit 1" % (u, u))
    except (urllib.error.URLError, ValueError, OSError):
        return None
    if isinstance(linhas, list) and linhas and linhas[0].get('texto_extraido'):
        return linhas[0]['texto_extraido']
    return None


def texto_da_fonte(fonte: dict, cache: dict) -> str:
    url = fonte['url']
    if url in cache:
        return cache[url]
    da_base = texto_da_base(url)
    if da_base:
        cache[url] = da_base
        return da_base
    if 'receita.fazenda.gov.br' in url and ('consulta/externa' in url or 'idAto=' in url):
        texto = texto_rfb(fonte)
    else:
        bruto, ctype = baixar(url)
        if 'pdf' in ctype.lower() or url.lower().endswith('.pdf') or bruto[:5] == b'%PDF-':
            with tempfile.TemporaryDirectory() as d:
                pdf = os.path.join(d, 'f.pdf')
                with open(pdf, 'wb') as f:
                    f.write(bruto)
                texto = subprocess.run(['pdftotext', '-layout', pdf, '-'], capture_output=True,
                                       text=True, timeout=180).stdout
        else:
            # Charset do cabeçalho, senão o da página (<meta>), senão UTF-8 com
            # recuo para windows-1252 (páginas antigas das secretarias de Fazenda).
            m = re.search(r'charset=([\w-]+)', ctype or '') or re.search(rb'charset=["\']?([\w-]+)', bruto[:4000])
            enc = (m.group(1).decode() if isinstance(m.group(1), bytes) else m.group(1)) if m else None
            try:
                bruto_txt = bruto.decode(enc or 'utf-8')
            except (UnicodeDecodeError, LookupError):
                bruto_txt = bruto.decode('cp1252', errors='replace')
            texto = html_para_texto(bruto_txt)
    cache[url] = texto
    return texto


# ------------------------------------------------------------- checagens ---

TIPOS_NORMA = (r'\b(lei complementar|lei|decreto|ricms|ripi|riir|convenio|ajuste sinief|ajuste|protocolo|'
               r'instrucao normativa|portaria|resolucao|parecer normativo|solucao de consulta|lc|in)\b')
NUMERO = re.compile(r'\d+(?:[.,]\d+)*\s*%?')


def numeros(t: str) -> set[str]:
    """Números com 2+ dígitos ou com %: alíquotas, prazos, artigos, anos."""
    out = set()
    for n in NUMERO.findall(t or ''):
        n = re.sub(r'\s+', '', n)
        if '%' in n or len(re.sub(r'\D', '', n)) >= 2:
            out.add(n)
    return out


def oficial(url: str) -> bool:
    return bool(re.match(r'^https://([a-z0-9-]+\.)+gov\.br(/|$|[?#])', url or '', re.I))


def verificar_item(item: dict, cache: dict) -> list[str]:
    erros: list[str] = []
    pergunta = str(item.get('pergunta') or '').strip()
    resposta = str(item.get('resposta') or '').strip()
    if not (10 <= len(pergunta) <= 500):
        erros.append('pergunta precisa ter de 10 a 500 caracteres')
    if not (40 <= len(resposta) <= 1500):
        erros.append('resposta precisa ter de 40 a 1500 caracteres')
    if item.get('tipo_fonte') and item['tipo_fonte'] not in TIPOS_FONTE:
        erros.append(f'tipo_fonte inválido: {item["tipo_fonte"]}')
    fontes = item.get('fontes') or []
    if not fontes:
        return erros + ['sem fontes']

    trechos = []
    for f in fontes:
        url, trecho = str(f.get('url') or ''), str(f.get('trecho') or '').strip()
        if not url.startswith('https://'):
            erros.append(f'fonte sem https: {url}')
            continue
        if len(trecho) < 30:
            erros.append(f'trecho curto demais (30+ caracteres): {url}')
            continue
        try:
            texto = texto_da_fonte(f, cache)
        except (urllib.error.URLError, ValueError, OSError, subprocess.SubprocessError) as e:
            erros.append(f'não consegui ler a fonte {url}: {e}')
            continue
        if compactar(trecho) not in compactar(texto):
            erros.append(f'trecho não encontrado na fonte {url}: "{trecho[:90]}…"')
            continue
        trechos.append(trecho)
    if erros:
        return erros

    todos = ' '.join(trechos)
    base = compactar(todos)
    nums_trechos = {re.sub(r'\D', '', n) for n in re.findall(r'\d[\d.]*', todos)}
    texto_norm = normalizar(todos)
    for lei in item.get('base_legal') or []:
        if compactar(lei) in base:
            continue
        # Mesma norma escrita em outra ordem ("art. 3º da Lei 10.637" e "Lei
        # 10.637, art. 3º"): vale se todos os números e o tipo de norma estão
        # nos trechos.
        nums = {re.sub(r'\D', '', n) for n in re.findall(r'\d[\d.]*', lei)}
        tipos = set(re.findall(TIPOS_NORMA, normalizar(lei)))
        if nums and nums <= nums_trechos and tipos and all(re.search(rf'\b{t}\b', texto_norm) for t in tipos):
            continue
        erros.append(f'base legal não está nos trechos: {lei}')
    # Cada número da resposta tem de ser um número dos trechos ou da pergunta
    # (comparando só os dígitos: "18%", "18 %" e "18" são o mesmo número).
    conhecidos = {re.sub(r'\D', '', n) for n in NUMERO.findall(todos + ' ' + pergunta)}
    for n in numeros(resposta):
        if re.sub(r'\D', '', n) not in conhecidos:
            erros.append(f'número da resposta não está nos trechos: {n}')
    return erros


# ------------------------------------------------------------ gravação ---

def sql_json(dados) -> str:
    tag = 'j' + secrets.token_hex(6)
    corpo = json.dumps(dados, ensure_ascii=False)
    return f'${tag}${corpo}${tag}$::jsonb'


def executar_sql(sql: str):
    if os.environ.get('ANALISTA_SQL_LOCAL'):
        r = subprocess.run(['docker', 'exec', '-i', 'supabase_db_rdfe', 'psql', '-U', 'postgres', '-At',
                            '-v', 'ON_ERROR_STOP=1'], input=sql, capture_output=True, text=True, timeout=120)
        if r.returncode:
            raise RuntimeError(r.stderr.strip())
        return r.stdout.strip()
    req = urllib.request.Request(
        f'https://api.supabase.com/v1/projects/{PROJECT_REF}/database/query',
        data=json.dumps({'query': sql}).encode(), headers={'Content-Type': 'application/json'})
    with urllib.request.urlopen(req, timeout=120) as r:
        return json.loads(r.read() or b'null')


def main(argv: list[str]) -> int:
    if len(argv) < 2:
        print(__doc__)
        return 2
    importar = '--importar' in argv
    with open(argv[1], encoding='utf-8') as f:
        lote = json.load(f)
    itens = lote.get('itens') or []
    cache: dict = {}
    aprovados, recusados = [], []
    for item in itens:
        erros = verificar_item(item, cache)
        if erros:
            recusados.append({'pergunta': item.get('pergunta'), 'erros': erros})
            continue
        item = dict(item)
        item['publicar'] = all(oficial(f['url']) for f in item['fontes'])
        aprovados.append(item)

    rel = {'verificados': len(aprovados), 'recusados': recusados,
           'publicaveis': sum(1 for i in aprovados if i['publicar'])}
    if importar:
        if aprovados:
            rel['importacao'] = executar_sql(f'select public.importar_duvidas_lote({sql_json(aprovados)});')
        fontes = lote.get('fontes_lidas') or []
        if fontes:
            executar_sql(
                'insert into public.analista_fontes (url, tipo, orgao, ref, titulo, publicado_em, itens, observacao) '
                f'select x.url, x.tipo, x.orgao, x.ref, x.titulo, x.publicado_em, coalesce(x.itens, 0), x.observacao '
                f'from jsonb_to_recordset({sql_json(fontes)}) as x(url text, tipo text, orgao text, ref text, '
                'titulo text, publicado_em date, itens int, observacao text) '
                'on conflict (url) do update set itens = excluded.itens, observacao = excluded.observacao, lido_em = now();')
        # Fila do que a base não sabe: item publicado responde a lacuna; item
        # pendente só anota. Lacuna procurada sem fonte sai da fila por 14 dias.
        marcas = []
        for it in aprovados:
            if not it.get('lacuna'):
                continue
            if it['publicar']:
                marcas.append({'chave': it['lacuna'], 'status': 'respondida', 'pergunta': it['pergunta'], 'nota': None})
            else:
                marcas.append({'chave': it['lacuna'], 'status': 'aberta', 'pergunta': it['pergunta'],
                               'nota': 'Item gravado aguardando revisão no Painel.'})
        for l in lote.get('lacunas_sem_fonte') or []:
            if l.get('chave'):
                marcas.append({'chave': l['chave'], 'status': 'sem_fonte', 'pergunta': None, 'nota': (l.get('nota') or '')[:1000] or None})
        if marcas:
            rel['lacunas'] = executar_sql(
                'select count(*) filter (where public.marcar_lacuna(x.chave, x.status, x.nota, '
                '(select d.id from public.duvidas_fiscais d where x.pergunta is not null '
                'and public.duvida_chave(d.pergunta) = public.duvida_chave(x.pergunta) limit 1))) as marcadas '
                f'from jsonb_to_recordset({sql_json(marcas)}) as x(chave text, status text, pergunta text, nota text);')
        # Reconferência de dúvidas antigas (duvidas_para_revisar): só com id
        # válido e um booleano; quem não vale mais volta para revisão.
        recon = [{'id': r['id'], 'vale': bool(r['ainda_vale'])} for r in (lote.get('reconferidas') or [])
                 if isinstance(r, dict) and re.fullmatch(r'[0-9a-f-]{36}', str(r.get('id', ''))) and isinstance(r.get('ainda_vale'), bool)]
        if recon:
            rel['reconferidas'] = executar_sql(
                'select count(*) filter (where public.reconferir_duvida(x.id, x.vale)) as atualizadas '
                f'from jsonb_to_recordset({sql_json(recon)}) as x(id uuid, vale boolean);')
        rodada = lote.get('rodada') or {}
        executar_sql(
            'insert into public.analista_rodadas (inicio, fim, fontes_lidas, itens_novos, itens_recusados, resumo) '
            f"select coalesce((x->>'inicio')::timestamptz, now()), now(), {len(fontes)}, {len(aprovados)}, "
            f"{len(recusados)}, left(x->>'resumo', 4000) from (select {sql_json(rodada)} as x) r;")
    print(json.dumps(rel, ensure_ascii=False, indent=2))
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv))
