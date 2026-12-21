#!/usr/bin/env python3
"""
Prova de qualidade da IA tributária.

Faz cada pergunta de perguntas.json ao Perguntar (POST /v1/ask) e confere a
resposta contra o que ela precisa conter: trechos de texto, campos do CAVOK
e frases proibidas. Dá uma nota de 0 a 10 por pergunta e no geral.

Uso:
  python3 avaliar.py                       # API de produção, modelos configurados
  python3 avaliar.py --modelos "a:free" --modelos "b:free"   # compara modelos
  python3 avaliar.py --apenas rej-778,cbs-2026
  python3 avaliar.py --gravar --origem noturna
  python3 avaliar.py --rota consultor      # consultor fiscal (POST /v1/consultor)

Variáveis de ambiente:
  SUPABASE_URL                 projeto (padrão: produção)
  SUPABASE_SERVICE_ROLE_KEY    opcional. Com ela, a prova escolhe o modelo
                               (--modelos), pula o cache e não gasta a cota
                               dos usuários; e --gravar salva o resultado.
                               Sem ela, mede o que um visitante vê hoje
                               (com cache e cota de visitante).

Saída: resumo na tela, relatorio.json e relatorio.md na pasta --saida.
O código de saída é 1 se a nota ficar abaixo de --minimo.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import time
import unicodedata
import urllib.error
import urllib.request
from pathlib import Path

PADRAO_URL = 'https://okgkebsridvnkyhewijk.supabase.co'
AQUI = Path(__file__).resolve().parent


def normalizar(t: str) -> str:
    t = unicodedata.normalize('NFD', str(t or '').lower())
    t = ''.join(c for c in t if unicodedata.category(c) != 'Mn')
    t = re.sub(r'[^a-z0-9%,.\-]+', ' ', t)
    t = re.sub(r'(?<!\d)[.,]|[.,](?!\d)', ' ', t)  # vírgula e ponto só dentro de número
    t = re.sub(r'\s+', ' ', t)
    return f' {t.strip()} '


def texto_da_resposta(r: dict) -> tuple[str, list[dict], str]:
    """Texto que o usuário lê, campos mostrados e de onde veio (ia ou resumo)."""
    if 'ferramentas' in r:  # resposta do consultor
        texto = ' '.join([str(r.get('erro') or r.get('resposta') or ''), *(r.get('passos') or [])])
        origem = {'ia': 'ia', 'base': 'resumo'}.get(r.get('origem'), 'sem_base')
        return texto, r.get('campos') or [], origem
    ia = r.get('ia') or None
    if ia and ia.get('resposta'):
        texto = ' '.join([ia['resposta'], *(ia.get('passos') or [])])
        return texto, ia.get('campos') or [], 'ia'
    return ' '.join(r.get('resumo') or []), r.get('campos') or [], 'resumo'


def campo_bate(campos: list[dict], alternativas: list[str]) -> bool:
    alvo = [a.lower() for a in alternativas]
    for c in campos:
        nomes = [str(c.get('campo') or '').lower(), *[str(t).lower() for t in c.get('tags') or []]]
        nomes += [str(i.get('tag') or '').lower() for i in c.get('itens') or []]
        if any(a == n or (len(a) > 4 and a in n) for a in alvo for n in nomes):
            return True
    return False


def corrigir(pergunta: dict, r: dict) -> dict:
    esp = pergunta.get('espera') or {}
    texto, campos, origem = texto_da_resposta(r)
    norm = normalizar(texto)
    consultor = 'ferramentas' in r
    checagens = []
    if esp.get('nao_sei'):
        # Nem a base nem a web cobrem: o certo é o erro "não foi possível
        # encontrar soluções coerentes", sem inventar.
        ok = origem == 'sem_base' or ' nao sei ' in norm or 'nao foi possivel encontrar' in norm
        # "ou_web": a base não cobre, mas uma resposta apoiada em página da
        # web também vale.
        if esp.get('ou_web') and origem == 'ia':
            ok = ok or any((f or {}).get('tipo') == 'web' for f in r.get('fontes') or [])
        checagens.append({'tipo': 'nao_sei', 'espera': ['não sei'], 'ok': ok})
    for grupo in esp.get('contem') or []:
        ok = any(normalizar(a).strip() in norm if not a.startswith(' ') else normalizar(a) in norm for a in grupo)
        checagens.append({'tipo': 'contem', 'espera': grupo, 'ok': ok})
    for grupo in esp.get('campos') or []:
        # No consultor vale o campo citado no texto (com a tag entre
        # parênteses) ou a lista de campos do CAVOK que ele devolve.
        ok = campo_bate(campos, grupo) or (consultor and any(normalizar(a).strip() in norm for a in grupo))
        checagens.append({'tipo': 'campo', 'espera': grupo, 'ok': ok})
    if consultor and not esp.get('nao_sei'):
        # O consultor sempre cita a fonte do que afirma.
        n = int(esp.get('fontes') or 1)
        checagens.append({'tipo': 'fontes', 'espera': [f'{n} fonte(s)'], 'ok': len(r.get('fontes') or []) >= n})
    proibidas = [p for p in esp.get('nao_contem') or [] if normalizar(p).strip() in norm]
    if esp.get('nao_contem'):
        checagens.append({'tipo': 'nao_contem', 'espera': esp['nao_contem'], 'ok': not proibidas, 'achou': proibidas})
    # Recall da busca: "fontes_esperadas" lista pedaços do código ou título
    # da norma que precisa estar entre os trechos devolvidos (ex.: "NT 2024.002").
    recall = None
    if esp.get('fontes_esperadas'):
        achadas = ' | '.join(normalizar(f"{(t.get('fonte') or {}).get('codigo_documento') or ''} {(t.get('fonte') or {}).get('titulo') or ''}")
                             for t in (r.get('trechos') or []))
        recall = sum(1 for f in esp['fontes_esperadas'] if normalizar(f).strip() in achadas) / len(esp['fontes_esperadas'])
    if not texto.strip():
        nota = 0.0
    else:
        nota = 10.0 * sum(1 for c in checagens if c['ok']) / max(1, len(checagens))
    return {
        'id': pergunta['id'],
        'categoria': pergunta.get('categoria'),
        'lacuna_conhecida': bool(pergunta.get('lacuna_conhecida')),
        'nota': round(nota, 2),
        'origem': origem,
        'modelo': r.get('modelo') if consultor else (r.get('ia') or {}).get('modelo'),
        'cache': (r.get('ia') or {}).get('cache'),
        'ia_motivo': r.get('ia_motivo'),
        'falhas': [c for c in checagens if not c['ok']],
        'checagens': checagens,
        'busca': r.get('busca') or {},
        'recall_fontes': recall,
        'afirmacoes': (r.get('verificacao') or {}).get('total'),
        'afirmacoes_suportadas': (r.get('verificacao') or {}).get('suportadas'),
        'texto': texto[:600],
        # Fontes da web com link e trecho: a resposta nota 10 pode ir para a base.
        'fontes_web': [{'url': f.get('url'), 'titulo': f.get('titulo') or f.get('url'), 'trecho': f.get('trecho')}
                       for f in (r.get('fontes') or []) if consultor and (f or {}).get('tipo') == 'web'
                       and str(f.get('url') or '').startswith('https://') and len(str(f.get('trecho') or '').strip()) >= 30],
    }


def perguntar(api: str, chave: str | None, p: dict, modelo: str | None, tentativas: int = 2,
              rota: str = 'ask') -> tuple[dict, float]:
    corpo: dict = {'pergunta': p['pergunta']}
    if rota == 'consultor' and p.get('xml_arquivo'):
        corpo['xml'] = (AQUI / p['xml_arquivo']).read_text(encoding='utf-8')
    if p.get('doc_type'):
        corpo['doc_type'] = p['doc_type']
    if p.get('conversa'):
        corpo['conversa'] = p['conversa']
    if chave:
        corpo['avaliacao'] = {'sem_cache': True, **({'modelo': modelo} if modelo else {})}
    cab = {'content-type': 'application/json', 'user-agent': 'cavok-avaliacao-ia/1.0'}
    if chave:
        cab['authorization'] = f'Bearer {chave}'
    ultimo_erro = None
    for n in range(tentativas):
        ini = time.time()
        req = urllib.request.Request(f'{api}/v1/{rota}', data=json.dumps(corpo).encode(), headers=cab, method='POST')
        try:
            with urllib.request.urlopen(req, timeout=240) as resp:
                return json.load(resp), time.time() - ini
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as e:
            ultimo_erro = e
            time.sleep(3 * (n + 1))
    return {'error': f'falha ao chamar a API: {ultimo_erro}'}, 0.0


def suporte_da_resposta(r: dict) -> dict:
    return ((r.get('ia') or {}).get('suporte') or {}) if isinstance(r, dict) else {}


def resumo_para_conversa(r: dict) -> str:
    """O que a tela guarda como resposta do Copiloto num turno."""
    sup = suporte_da_resposta(r)
    if sup.get('cenario') == 'triagem':
        return ' '.join(x for x in [sup.get('erro') or '', sup.get('pergunta_triagem') or ''] if x)[:600]
    texto, _, _ = texto_da_resposta(r)
    return texto[:600]


def corrigir_turno(turno: dict, r: dict, anterior: dict | None) -> list[dict]:
    """Checagens de um turno da conversa: as de corrigir() e mais o cenário
    (triagem ou solução), a pergunta sobre a tela e a não repetição."""
    checagens = list(corrigir({'id': '', 'espera': turno.get('espera') or {}}, r)['checagens'])
    esp = turno.get('espera') or {}
    sup = suporte_da_resposta(r)
    if esp.get('cenario'):
        checagens.append({'tipo': 'cenario', 'espera': [esp['cenario']], 'ok': sup.get('cenario') == esp['cenario']})
    if esp.get('pergunta_tela'):
        pt = normalizar(sup.get('pergunta_triagem') or '')
        checagens.append({'tipo': 'pergunta_tela', 'espera': ['pergunta em qual tela'],
                          'ok': sup.get('cenario') == 'triagem' and ' tela ' in pt})
    if anterior is not None:
        a = normalizar(suporte_da_resposta(anterior).get('pergunta_triagem') or '').strip()
        b = normalizar(sup.get('pergunta_triagem') or '').strip()
        checagens.append({'tipo': 'nao_repete', 'espera': ['pergunta nova'], 'ok': not a or a != b})
    return checagens


def rodar_conversa(api: str, chave: str | None, p: dict, modelo: str | None) -> tuple[dict, float]:
    """Manda os turnos em ordem, cada um com a conversa anterior, e corrige
    cada resposta. A nota é a parte das checagens de todos os turnos que passou."""
    conversa, checagens, segundos, anterior, ultimo = [], [], 0.0, None, {}
    for i, t in enumerate(p['turnos']):
        pedido = {'id': p['id'], 'pergunta': t['pergunta'], 'doc_type': p.get('doc_type'), 'conversa': conversa[-4:]}
        r, seg = perguntar(api, chave, pedido, modelo)
        segundos += seg
        if r.get('error'):
            return {'id': p['id'], 'categoria': p.get('categoria'), 'lacuna_conhecida': False, 'nota': 0.0,
                    'origem': 'erro', 'erro': r['error'], 'falhas': [], 'texto': ''}, segundos
        for c in corrigir_turno(t, r, anterior):
            checagens.append({**c, 'turno': i + 1})
        conversa.append({'pergunta': t['pergunta'], 'resposta': resumo_para_conversa(r)})
        anterior, ultimo = r, r
    _, _, origem = texto_da_resposta(ultimo)
    nota = 10.0 * sum(1 for c in checagens if c['ok']) / max(1, len(checagens))
    return {
        'id': p['id'], 'categoria': p.get('categoria') or 'conversa', 'lacuna_conhecida': False,
        'nota': round(nota, 2), 'origem': origem, 'modelo': (ultimo.get('ia') or {}).get('modelo'),
        'cache': None, 'ia_motivo': ultimo.get('ia_motivo'),
        'falhas': [c for c in checagens if not c['ok']],
        'texto': ' | '.join(t['resposta'] for t in conversa)[:600],
        'fontes_web': [],
    }, segundos


def media(xs: list[float]) -> float | None:
    return round(sum(xs) / len(xs), 2) if xs else None


def rodar(api: str, chave: str | None, perguntas: list[dict], modelo: str | None, pausa: float,
          rota: str = 'ask') -> dict:
    resultados, tempos = [], []
    for i, p in enumerate(perguntas, 1):
        if p.get('turnos'):
            res, seg = rodar_conversa(api, chave, p, modelo)
            if res.get('origem') != 'erro':
                tempos.append(seg)
            res['segundos'] = round(seg, 1)
            resultados.append(res)
            print(f"  [{i:>2}/{len(perguntas)}] {res['nota']:>5.1f}  {res['origem']:<6} {p['id']} ({len(p['turnos'])} turnos)", flush=True)
            if pausa:
                time.sleep(pausa)
            continue
        r, seg = perguntar(api, chave, p, modelo, rota=rota)
        if r.get('error'):
            res = {'id': p['id'], 'categoria': p.get('categoria'), 'lacuna_conhecida': bool(p.get('lacuna_conhecida')),
                   'nota': 0.0, 'origem': 'erro', 'erro': r['error'], 'falhas': [], 'texto': ''}
        else:
            res = corrigir(p, r)
            tempos.append(seg)
        res['segundos'] = round(seg, 1)
        resultados.append(res)
        print(f"  [{i:>2}/{len(perguntas)}] {res['nota']:>5.1f}  {res['origem']:<6} {p['id']}", flush=True)
        if pausa:
            time.sleep(pausa)
    notas = [r['nota'] for r in resultados]
    sem_lacunas = [r['nota'] for r in resultados if not r['lacuna_conhecida']]
    return {
        'modelo': (f'consultor · {modelo}' if modelo else 'consultor') if rota == 'consultor'
                  else (modelo or 'configurado no servidor'),
        'perguntas': len(resultados),
        'nota': media(notas) or 0.0,
        'nota_sem_lacunas': media(sem_lacunas),
        'respondidas_ia': sum(1 for r in resultados if r['origem'] == 'ia'),
        'segundos_medio': round(sum(tempos) / len(tempos), 1) if tempos else None,
        'busca_hibrida': sum(1 for r in resultados if (r.get('busca') or {}).get('hibrida')),
        'recall_fontes': media([r['recall_fontes'] for r in resultados if r.get('recall_fontes') is not None]),
        # Parte das afirmações da IA que o verificador achou no material.
        'afirmacoes_com_fonte': (round(sum(r.get('afirmacoes_suportadas') or 0 for r in resultados)
                                       / sum(r.get('afirmacoes') or 0 for r in resultados), 3)
                                 if sum(r.get('afirmacoes') or 0 for r in resultados) else None),
        'por_categoria': {c: media([r['nota'] for r in resultados if r['categoria'] == c])
                          for c in sorted({r['categoria'] for r in resultados})},
        'detalhes': resultados,
    }


def markdown(rodadas: list[dict]) -> str:
    l = ['# Prova de qualidade da IA tributária', '',
         '| Modelo | Nota | Sem lacunas conhecidas | Respondidas pela IA | Tempo médio |',
         '|---|---|---|---|---|']
    for r in rodadas:
        l.append(f"| {r['modelo']} | {r['nota']:.1f} | {r['nota_sem_lacunas'] if r['nota_sem_lacunas'] is not None else '-'} | "
                 f"{r['respondidas_ia']} de {r['perguntas']} | {r['segundos_medio'] or '-'} s |")
    l += ['', '| Modelo | Busca híbrida | Recall das fontes esperadas | Afirmações com fonte |', '|---|---|---|---|']
    for r in rodadas:
        af = r.get('afirmacoes_com_fonte')
        l.append(f"| {r['modelo']} | {r.get('busca_hibrida', 0)} de {r['perguntas']} | "
                 f"{r.get('recall_fontes') if r.get('recall_fontes') is not None else '-'} | "
                 f"{f'{af:.0%}' if af is not None else '-'} |")
    for r in rodadas:
        ruins = [d for d in r['detalhes'] if d['nota'] < 10]
        l += ['', f"## {r['modelo']}: {len(ruins)} perguntas com falha", '']
        for d in sorted(ruins, key=lambda d: d['nota']):
            motivo = d.get('erro') or '; '.join(
                f"{f['tipo']}: {', '.join(f.get('achou') or f['espera'])}" for f in d['falhas']) or '-'
            extra = f" (IA: {d['ia_motivo']})" if d.get('ia_motivo') and d['origem'] != 'ia' else ''
            l.append(f"- **{d['id']}** ({d['nota']:.1f}, {d['origem']}{extra}): {motivo}")
    return '\n'.join(l) + '\n'


def gravar(base: str, chave: str, r: dict, origem: str) -> None:
    linha = {k: r[k] for k in ('modelo', 'perguntas', 'nota', 'nota_sem_lacunas', 'respondidas_ia', 'segundos_medio')}
    linha['origem'] = origem
    linha['detalhes'] = [{k: d.get(k) for k in ('id', 'nota', 'origem', 'modelo', 'ia_motivo', 'falhas', 'segundos', 'texto')}
                         for d in r['detalhes']]
    req = urllib.request.Request(
        f'{base}/rest/v1/ia_avaliacoes', data=json.dumps(linha).encode(), method='POST',
        headers={'content-type': 'application/json', 'apikey': chave, 'authorization': f'Bearer {chave}',
                 'prefer': 'return=minimal'})
    with urllib.request.urlopen(req, timeout=60):
        pass


NOTA_APROVACAO = 7.0
CODIGO_REJEICAO = re.compile(r'(?:rejei[cç][aã]o|cstat)\D{0,5}(\d{3,4})', re.I)


def motivo_da_falha(d: dict) -> str:
    if d.get('erro'):
        return f"erro: {d['erro']}"
    partes = []
    for f in d.get('falhas') or []:
        if f['tipo'] == 'contem':
            partes.append('faltou: ' + ' / '.join(f['espera']))
        elif f['tipo'] == 'campo':
            partes.append('faltou o campo: ' + ' / '.join(f['espera']))
        elif f['tipo'] == 'nao_contem':
            partes.append('trouxe o que não devia: ' + ', '.join(f.get('achou') or f['espera']))
        else:
            partes.append(f"{f['tipo']}: {', '.join(f.get('achou') or f['espera'])}")
    return ('; '.join(partes) or 'nota baixa')[:1000]


def acoes_na_fila(perguntas: list[dict], r: dict) -> list[tuple[str, dict]]:
    """Para cada pergunta: ('reprovada', args) se tirou menos de 7 e
    ('aprovada', args) se passou. Erro de rede não conta como reprovação."""
    por_id = {p['id']: p for p in perguntas}
    acoes = []
    for d in r['detalhes']:
        p = por_id.get(d['id'])
        if not p or d.get('origem') == 'erro' or p.get('turnos'):
            continue
        m = CODIGO_REJEICAO.search(p['pergunta'])
        args = {'p_pergunta': p['pergunta'], 'p_doc_type': p.get('doc_type'), 'p_codigo': m.group(1) if m else None}
        if d['nota'] < NOTA_APROVACAO:
            acoes.append(('reprovada', {**args, 'p_falha': f"Prova de qualidade, nota {d['nota']:.1f}: {motivo_da_falha(d)}"}))
        else:
            acoes.append(('aprovada', args))
    return acoes


def chamar_rpc(base: str, chave: str, funcao: str, args: dict) -> None:
    req = urllib.request.Request(
        f'{base}/rest/v1/rpc/{funcao}', data=json.dumps(args).encode(), method='POST',
        headers={'content-type': 'application/json', 'apikey': chave, 'authorization': f'Bearer {chave}'})
    with urllib.request.urlopen(req, timeout=60):
        pass


def atualizar_fila(base: str, chave: str, perguntas: list[dict], r: dict) -> tuple[int, int]:
    """Reprovada entra na fila do analista; aprovada de novo sai dela."""
    entraram = sairam = 0
    for acao, args in acoes_na_fila(perguntas, r):
        try:
            if acao == 'reprovada':
                chamar_rpc(base, chave, 'registrar_reprovacao', args)
                entraram += 1
            else:
                chamar_rpc(base, chave, 'limpar_reprovacao', args)
                sairam += 1
        except urllib.error.URLError as e:
            print(f'   aviso: não foi possível atualizar a fila ({e})', file=sys.stderr)
            return entraram, sairam
    return entraram, sairam


def itens_para_base(perguntas: list[dict], r: dict) -> list[dict]:
    """Respostas nota 10 do consultor apoiadas em página da web: entram na
    base como dúvida pendente, para o analista aprovar. Resposta tirada só
    das bases internas já está nelas e não entra de novo."""
    por_id = {p['id']: p for p in perguntas}
    itens = []
    for d in r['detalhes']:
        p = por_id.get(d['id']) or {}
        if d.get('nota') != 10.0 or d.get('origem') != 'ia' or not d.get('fontes_web') or p.get('xml_arquivo'):
            continue
        if len(p.get('pergunta') or '') < 10 or len(d.get('texto') or '') < 40:
            continue
        itens.append({'pergunta': p['pergunta'][:500], 'resposta': d['texto'][:4000], 'fontes': d['fontes_web'],
                      'doc_type': p.get('doc_type'), 'tema': 'consultor (prova nota 10)', 'publicar': False})
    return itens


def salvar_na_base(base: str, chave: str, itens: list[dict]) -> dict:
    req = urllib.request.Request(
        f'{base}/rest/v1/rpc/importar_duvidas_lote', data=json.dumps({'p_itens': itens}).encode(), method='POST',
        headers={'content-type': 'application/json', 'apikey': chave, 'authorization': f'Bearer {chave}'})
    with urllib.request.urlopen(req, timeout=60) as resp:
        return json.load(resp)


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--perguntas', default=str(AQUI / 'perguntas.json'))
    ap.add_argument('--rota', default='ask', choices=['ask', 'consultor'],
                    help='ask: Perguntar; consultor: consultor fiscal, com as perguntas de perguntas_consultor.json a mais')
    ap.add_argument('--modelos', action='append', default=[],
                    help='lista de modelos (como no IA_MODELO) a testar; repita para comparar. Exige a chave de serviço.')
    ap.add_argument('--apenas', default='', help='ids separados por vírgula')
    ap.add_argument('--pausa', type=float, default=1.0, help='segundos entre perguntas')
    ap.add_argument('--saida', default='avaliacao-saida')
    ap.add_argument('--gravar', action='store_true', help='salva cada rodada na tabela ia_avaliacoes')
    ap.add_argument('--origem', default='manual', choices=['manual', 'noturna'])
    ap.add_argument('--minimo', type=float, default=0.0, help='nota mínima; abaixo dela sai com código 1')
    a = ap.parse_args(argv)

    base = os.environ.get('SUPABASE_URL', PADRAO_URL).rstrip('/')
    api = f'{base}/functions/v1/api-v1'
    chave = os.environ.get('SUPABASE_SERVICE_ROLE_KEY') or None
    if a.modelos and not chave:
        print('--modelos exige SUPABASE_SERVICE_ROLE_KEY (só a chave de serviço escolhe o modelo).', file=sys.stderr)
        return 2
    if a.gravar and not chave:
        print('--gravar exige SUPABASE_SERVICE_ROLE_KEY.', file=sys.stderr)
        return 2

    perguntas = json.loads(Path(a.perguntas).read_text(encoding='utf-8'))['perguntas']
    if a.rota == 'consultor':
        perguntas += json.loads((AQUI / 'perguntas_consultor.json').read_text(encoding='utf-8'))['perguntas']
    else:
        perguntas = [p for p in perguntas if not p.get('xml_arquivo')]
        # Conversas de vários turnos (triagem, tela do CAVOK, solução).
        if Path(a.perguntas).resolve() == (AQUI / 'perguntas.json').resolve():
            perguntas += json.loads((AQUI / 'conversas.json').read_text(encoding='utf-8'))['conversas']
    if a.apenas:
        ids = {x.strip() for x in a.apenas.split(',') if x.strip()}
        perguntas = [p for p in perguntas if p['id'] in ids]
    if not perguntas:
        print('Nenhuma pergunta para rodar.', file=sys.stderr)
        return 2

    rodadas = []
    for modelo in (a.modelos or [None]):
        print(f"\n== {modelo or 'modelos configurados no servidor'} ({len(perguntas)} perguntas)", flush=True)
        r = rodar(api, chave, perguntas, modelo, a.pausa, a.rota)
        print(f"   nota {r['nota']:.1f} | sem lacunas {r['nota_sem_lacunas']} | IA respondeu {r['respondidas_ia']}/{r['perguntas']}"
              f" | {r['segundos_medio']} s por pergunta")
        if a.gravar:
            gravar(base, chave, r, a.origem)
            # Só a rodada com os modelos do servidor fala pela resposta que os
            # usuários recebem; comparação de modelos não mexe na fila.
            if a.rota == 'consultor':
                itens = itens_para_base(perguntas, r)
                if itens:
                    try:
                        res = salvar_na_base(base, chave, itens)
                        print(f"   base: {res.get('novas', 0)} respostas nota 10 enviadas ao analista"
                              f" ({res.get('duplicadas', 0)} já estavam lá, {len(res.get('erros') or [])} com erro)")
                    except urllib.error.URLError as e:
                        print(f'   aviso: não salvou as respostas nota 10 ({e})', file=sys.stderr)
            if not modelo and a.rota == 'ask':
                entraram, _ = atualizar_fila(base, chave, perguntas, r)
                print(f'   fila do analista: {entraram} reprovadas registradas')
        rodadas.append(r)

    saida = Path(a.saida)
    saida.mkdir(parents=True, exist_ok=True)
    (saida / 'relatorio.json').write_text(json.dumps(rodadas, ensure_ascii=False, indent=2), encoding='utf-8')
    (saida / 'relatorio.md').write_text(markdown(rodadas), encoding='utf-8')
    print(f'\nRelatório em {saida / "relatorio.md"}')
    return 1 if any(r['nota'] < a.minimo for r in rodadas) else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
