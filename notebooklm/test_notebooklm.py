import json, sys, unittest
from pathlib import Path
from unittest import mock
sys.path.insert(0, str(Path(__file__).parent))
import agente, importar


class T(unittest.TestCase):
    def test_classificar(self):
        doc, cods = agente.classificar('Como corrigir a rejeição 778 na NF-e?', 'Código 225 também.')
        self.assertEqual(doc, 'nfe')
        self.assertEqual(cods, ['225', '778'])
        self.assertEqual(agente.classificar('CT-e OS com erro', '')[0], 'cteos')

    def test_codigos_de_3_e_4_digitos_e_da_nfse(self):
        cods = lambda t: agente.classificar(t, '')[1]
        self.assertEqual(cods('Rejeição 1001 do CT-e e rejeição 539'), ['1001', '539'])
        self.assertEqual(cods('Rejeição E0014 da NFS-e'), ['E0014'])
        self.assertEqual(cods('Código NCM 84713012; código do ano 2026'), [])

    def test_catalogo_inteiro_reconhecido(self):
        arq = Path(agente.AQUI) / 'rejeicoes.tsv'
        linhas = [l.split('\t') for l in arq.read_text(encoding='utf-8').splitlines() if l and not l.startswith('#')]
        ps = agente.perguntas_de_rejeicao(arq, set(), len(linhas))
        self.assertEqual(len(ps), len(linhas))
        for (doc, cod, *_), p in zip(linhas, ps):
            m = agente.PERGUNTA_REJ.match(p)
            self.assertEqual((m.group(1), m.group(2)), (cod, agente.NOME_DOC[doc]))
            self.assertIn(cod, agente.classificar(p, '')[1])

    def test_rejeicoes_pula_feitas(self):
        import tempfile
        from pathlib import Path
        with tempfile.TemporaryDirectory() as d:
            arq = Path(d) / 'r.tsv'
            arq.write_text('# x\ncte\t1001\tRejeição: CNPJ inválido\nnfe\t539\tRejeição: Duplicidade\n', encoding='utf-8')
            ps = agente.perguntas_de_rejeicao(arq, {'rej:cte:1001'}, 5)
            self.assertEqual(ps, ['Rejeição 539 da NF-e (Duplicidade): o que causa e como corrigir no emissor?'])
        self.assertEqual(agente.chave('Como calcular o ICMS?'), agente.chave('como calcular o icms'))

    def test_listar_tenta_de_novo_so_em_falha_de_rede(self):
        rede = RuntimeError('notebooklm list: Network error: Request timed out calling LIST_NOTEBOOKS')
        with mock.patch.object(agente.time, 'sleep'), mock.patch('builtins.print'):
            with mock.patch.object(agente, 'cli', side_effect=[rede, {'notebooks': []}]) as c:
                self.assertEqual(agente.listar('list'), {'notebooks': []})
                self.assertEqual(c.call_count, 2)
            with mock.patch.object(agente, 'cli', side_effect=rede) as c:
                with self.assertRaises(SystemExit):
                    agente.listar('list')
                self.assertEqual(c.call_count, 4)
            with mock.patch.object(agente, 'cli', side_effect=RuntimeError('login expirado')) as c:
                with self.assertRaises(RuntimeError):
                    agente.listar('list')
                self.assertEqual(c.call_count, 1)

    def test_sem_regra(self):
        ruim = 'As fontes deste notebook **não trazem a regra de validação** nem a explicação da Rejeição 1001.'
        self.assertTrue(agente.sem_regra(ruim))
        self.assertFalse(agente.sem_regra('Segundo as fontes, a regra exige o NCM. Não envie sem CEST.'))
        item = {'pergunta': 'Rejeição 1001?', 'resposta': ruim, 'doc_type': 'cte', 'fontes': [{'titulo': 'NT'}]}
        self.assertEqual(importar.validar(item), 'as fontes não trazem a regra')

    def test_nao_consta_so_vale_para_o_catalogo(self):
        cat = 'Rejeição 1003 do CT-e (Meio de pagamento inválido): o que causa e como corrigir no emissor?'
        r = 'A regra de código **1003** do CT-e não consta detalhada textualmente nos manuais deste caderno.'
        self.assertTrue(agente.sem_regra(r, cat))
        self.assertFalse(agente.sem_regra(r, 'Como evitar as rejeições 931 e 1003?'))

    def test_catalogo_grava_so_o_proprio_codigo(self):
        cat = 'Rejeição 1039 do CT-e (Tipo de pagamento): o que causa e como corrigir no emissor?'
        self.assertEqual(agente.classificar(cat, 'Veja também a rejeição 1020 e a rejeição 1046.'), ('cte', ['1039']))
        item = {'pergunta': cat, 'resposta': 'x' * 30, 'codigos': ['1020', '1039', '1046'], 'fontes': [{'titulo': 'NT'}]}
        self.assertEqual(importar.payload(item, False)['p_codigos'], ['1039'])
        tema = {**item, 'pergunta': 'Como evitar as rejeições 931 e 946?', 'codigos': ['931', '946']}
        self.assertEqual(importar.payload(tema, False)['p_codigos'], ['931', '946'])

    def test_parte_cliente(self):
        r = ('### **1. Análise para o Agente de Suporte**\n\nInterno.\n\n---\n\n### **2. Resposta para o Cliente**\n\n'
             'Corrija a chave.\n\n* Reenvie.\n\n---\n\n🔍 Deseja que eu pesquise na web?')
        self.assertEqual(agente.parte_cliente(r), 'Corrija a chave.\n\n* Reenvie.')
        self.assertEqual(agente.parte_cliente('Sem partes. Reenvie.'), 'Sem partes. Reenvie.')
        for convite in ('📋 Se quiser, me diga o caso.', '🛡️ Quer que eu confira?', '**📊 Posso simular.**'):
            self.assertEqual(agente.parte_cliente(f'Corrija.\n\n---\n\n{convite}'), 'Corrija.')
        self.assertEqual(agente.parte_cliente('⚠️ Atenção ao prazo.\n\n✅ Confira a chave.\n\nReenvie.'),
                         '⚠️ Atenção ao prazo.\n\n✅ Confira a chave.\n\nReenvie.')

    def test_sem_fonte_so_repete_quando_pedido(self):
        import tempfile
        r = {'answer': 'As fontes não trazem a regra da Rejeição 1001. ' + 'x' * 50, 'references': [{'source_id': 's'}]}
        with tempfile.TemporaryDirectory() as d:
            cat, feitas = Path(d) / 'r.tsv', Path(d) / 'f.txt'
            cat.write_text('cte\t1001\tRejeição: CNPJ inválido\n', encoding='utf-8')
            (Path(d) / 't.txt').write_text('', encoding='utf-8')
            args = ['agente.py', '--notebook', 'N', '--rejeicoes-arq', str(cat), '--feitas', str(feitas), '--temas', str(Path(d) / 't.txt')]
            with mock.patch.object(agente, 'achar_notebook', return_value=('n', 'N')), \
                 mock.patch.object(agente, 'titulos_das_fontes', return_value={'s': 'F'}), \
                 mock.patch('builtins.print'), mock.patch.object(agente, 'perguntar', return_value=r) as ask:
                for extra, total in (([], 1), ([], 1), (['--repetir-sem-fonte'], 2)):
                    with mock.patch.object(sys, 'argv', args + extra):
                        agente.main()
                    self.assertEqual(ask.call_count, total)
            self.assertIn('semfonte:cte:1001\t', feitas.read_text(encoding='utf-8'))

    def rodar(self, d, respostas, publicar=True):
        d = Path(d)
        (d / 'nb' / 'respostas').mkdir(parents=True, exist_ok=True)
        (d / 'r.tsv').write_text(''.join(f'cte\t{c}\tRejeição: X\n' for c in range(3001, 3021)), encoding='utf-8')
        (d / 't.txt').write_text('', encoding='utf-8')
        args = ['agente.py', '--notebook', 'N', '--rejeicoes-arq', str(d / 'r.tsv'), '--feitas', str(d / 'f.txt'),
                '--temas', str(d / 't.txt')] + (['--publicar'] if publicar else [])
        with mock.patch.object(agente, 'AQUI', d / 'nb'), mock.patch.object(sys, 'argv', args), \
             mock.patch.object(agente, 'achar_notebook', return_value=('n', 'N')), mock.patch('builtins.print'), \
             mock.patch.object(agente, 'titulos_das_fontes', return_value={'s': 'F'}), \
             mock.patch.object(agente, 'publicar') as pub, mock.patch.object(agente, 'perguntar', side_effect=respostas) as ask:
            erro = None
            try:
                agente.main()
            except MemoryError as e:
                erro = e
        salvos = [i for f in (d / 'nb' / 'respostas').glob('*.json') for i in json.loads(f.read_text(encoding='utf-8'))['itens']]
        feitas = (d / 'f.txt').read_text(encoding='utf-8').count('rej:cte:') if (d / 'f.txt').exists() else 0
        return len(salvos), feitas, ask.call_count, pub.call_count, erro

    def test_salva_durante_a_rodada(self):
        import tempfile
        ok = {'answer': 'Corrija o campo e reenvie o documento. ' * 3, 'references': [{'source_id': 's'}]}
        with tempfile.TemporaryDirectory() as d:  # Ctrl+C: guarda e publica.
            self.assertEqual(self.rodar(d, [ok, ok, KeyboardInterrupt()])[:4], (2, 2, 3, 1))
        with tempfile.TemporaryDirectory() as d:  # Queda: nada do que veio se perde.
            salvos, feitas, _, pub, erro = self.rodar(d, [ok, ok, MemoryError()])
            self.assertIsNotNone(erro)
            self.assertEqual((salvos, feitas, pub), (2, 2, 0))
        with tempfile.TemporaryDirectory() as d:  # Cinco falhas seguidas param a rodada.
            self.assertEqual(self.rodar(d, [ok] + [RuntimeError('erro x')] * 19)[:4], (1, 1, 6, 1))
        with tempfile.TemporaryDirectory() as d:  # Falha isolada não para; timeout não derruba.
            tempo = agente.subprocess.TimeoutExpired('notebooklm', 300)
            self.assertEqual(self.rodar(d, [tempo, ok] * 10)[:4], (10, 10, 20, 1))

    def test_limpar(self):
        self.assertEqual(agente.limpar_resposta('Use o NCM válido [1, 2]. Veja a tabela [3].'),
                         'Use o NCM válido. Veja a tabela.')

    def test_validar_e_payload(self):
        bom = {'pergunta': 'Rejeição 778?', 'resposta': 'x' * 30, 'doc_type': 'nfe', 'fontes': [{'titulo': 'NT'}]}
        self.assertIsNone(importar.validar(bom))
        self.assertEqual(importar.validar({**bom, 'fontes': []}), 'sem fonte')
        self.assertEqual(importar.validar({**bom, 'doc_type': 'xx'}), 'doc_type inválido')
        p = importar.payload(bom, False)
        self.assertFalse(p['p_revisor'])
        self.assertIsNone(p['p_user_id'])
        self.assertEqual(p['p_fontes'][0]['titulo'], 'NotebookLM: NT')
        self.assertIsNone(p['p_ficha'])
        self.assertEqual(importar.payload({**bom, 'ficha': {'codigo': '778'}}, False)['p_ficha'], {'codigo': '778'})
        self.assertIsNone(importar.payload({**bom, 'ficha': 'texto'}, False)['p_ficha'])



class Ficha(unittest.TestCase):
    import ficha as F
    CAT = F.carregar_catalogo()
    BRUTA = {'causa': 'Já existe um CT-e autorizado com o mesmo número.',
             'pergunta_antes': 'O autorizado é o mesmo documento?',
             'telas': [{'menu': 'Financeiro > Notas fiscais > CTe',
                        'campos': [{'campo': 'Número', 'conferir': 'Se já pertence a outro CT-e.'},
                                   {'campo': 'Série', 'conferir': 'Compare com os autorizados.'}]}],
             'passos': ['Abra o CT-e rejeitado.', 'Consulte a chave na SEFAZ.'],
             'se_nao_resolver': [{'se': 'É o mesmo documento', 'fazer': 'Peça ao suporte para sincronizar.'}],
             'reenvio': 'nao_reenviar'}

    def montar(self, bruta, **kw):
        args = dict(codigo='204', documento='cte', mensagem='Duplicidade de CT-e',
                    fontes=[{'titulo': 'MOC CT-e 4.00'}], cat=self.CAT)
        args.update(kw)
        return self.F.montar(bruta, **args)

    def test_separa_o_bloco_do_texto(self):
        texto, bruta = self.F.separar('**Como corrigir**\n* Confira.\n\n```json\n{"causa": "x", "reenvio": "mesmo_numero"}\n```\n')
        self.assertEqual(texto, '**Como corrigir**\n* Confira.')
        self.assertEqual(bruta, {'causa': 'x', 'reenvio': 'mesmo_numero'})
        self.assertEqual(self.F.separar('Sem bloco.'), ('Sem bloco.', None))
        texto, bruta = self.F.separar('Texto.\n```json\n{quebrado\n```')
        self.assertEqual((texto, bruta), ('Texto.', None))

    def test_ficha_boa_vira_tela_do_catalogo(self):
        ficha, erros, avisos = self.montar(self.BRUTA)
        self.assertEqual((erros, avisos), ([], []))
        self.assertEqual(ficha['telas'][0]['tela'], 'cte')
        self.assertEqual(ficha['codigo'], '204')
        self.assertEqual(ficha['fontes'], [{'titulo': 'MOC CT-e 4.00'}])

    def test_menu_sem_acento_e_campo_fora_do_catalogo(self):
        b = json.loads(json.dumps(self.BRUTA))
        b['telas'][0]['menu'] = 'financeiro > notas fiscais > cte'
        b['telas'][0]['campos'].append({'campo': 'Campo Inventado', 'conferir': 'x'})
        ficha, erros, avisos = self.montar(b)
        self.assertEqual(erros, [])
        self.assertEqual(avisos, ['campo "Campo Inventado" não está catalogado na tela cte'])

    def test_ficha_ruim_e_descartada(self):
        b = json.loads(json.dumps(self.BRUTA))
        b['telas'] = [{'menu': 'Estoque > Produtos', 'campos': [{'campo': 'NCM'}]}]
        b['reenvio'] = 'talvez'
        b['causa'] = '**Duplicidade**'
        ficha, erros, _ = self.montar(b, fontes=[])
        self.assertIsNone(ficha)
        self.assertTrue(any('não é uma tela' in e for e in erros))
        self.assertTrue(any('reenvio' in e for e in erros))
        self.assertIn('sem fonte', erros)
        self.assertIn('Markdown dentro da ficha', erros)

    def test_menu_anotado_ou_so_o_fim(self):
        self.assertEqual(self.F._tela('Sede (edição suporte)', self.CAT), 'sede')
        self.assertEqual(self.F._tela('CTe - OS', self.CAT), 'cteos')
        self.assertIsNone(self.F._tela('Configurações', self.CAT))

    def test_campos_demais_ficam_4(self):
        b = json.loads(json.dumps(self.BRUTA))
        b['telas'][0]['campos'] = [{'campo': 'Série', 'conferir': str(i)} for i in range(6)]
        ficha, erros, avisos = self.montar(b)
        self.assertEqual(len(ficha['telas'][0]['campos']), 4)
        self.assertIn('6 campos na tela cte; ficam os 4 primeiros', avisos)

    def test_tela_de_outro_documento(self):
        b = json.loads(json.dumps(self.BRUTA))
        b['telas'][0]['menu'] = 'nfe'
        self.assertTrue(any('não vale para cte' in e for e in self.montar(b)[1]))

    def test_pedido_vai_so_nas_perguntas_de_rejeicao(self):
        ped = self.F.pedido('cte', self.CAT)
        self.assertIn('```json', ped)
        self.assertIn('"Financeiro > Notas fiscais > CTe"', ped)
        self.assertNotIn('NF-e"', ped)
        p = 'Rejeição 204 do CT-e (Duplicidade de CT-e): o que causa e como corrigir no emissor?'
        self.assertEqual(agente.MENSAGEM_REJ.search(p).group(1), 'Duplicidade de CT-e')


class Converter(unittest.TestCase):
    P = 'Rejeição 204 do CT-e (Duplicidade de CT-e): o que causa e como corrigir no emissor?'

    def test_pega_a_ultima_sem_ficha_e_pula_feitas(self):
        import tempfile
        with tempfile.TemporaryDirectory() as d:
            pasta = Path(d)
            item = lambda r, **k: {'pergunta': self.P, 'resposta': r, 'doc_type': 'cte', 'codigos': ['204'], 'fontes': [{'titulo': 'MOC'}], **k}
            (pasta / '2026-12-01-1000.json').write_text(json.dumps({'itens': [item('velha'), {'pergunta': 'Tema livre?', 'resposta': 'x'}]}))
            (pasta / '2026-12-02-1000.json').write_text(json.dumps({'itens': [item('nova')]}))
            lista = agente.para_converter(pasta, set())
            self.assertEqual([i['resposta'] for i in lista], ['nova'])
            self.assertEqual(agente.para_converter(pasta, {f'ficha:{agente.chave(self.P)}'}), [])
            (pasta / '2026-12-03-1000-fichas.json').write_text(json.dumps({'itens': [item('nova', ficha={'codigo': '204'}, so_ficha=True)]}))
            self.assertEqual(len(agente.para_converter(pasta, set())), 1)  # a ficha não conta como resposta nova
            (pasta / '2026-12-04-1000.json').write_text(json.dumps({'itens': [item('com', ficha={'codigo': '204'})]}))
            self.assertEqual(agente.para_converter(pasta, set()), [])

    def test_pedido_leva_o_texto_aprovado(self):
        import ficha
        ped = agente.pedido_conversao({'pergunta': self.P, 'resposta': 'Texto aprovado.'}, 'cte', ficha.carregar_catalogo())
        self.assertIn('Texto aprovado.', ped)
        self.assertIn('só com o que está nela', ped)
        self.assertIn('"Financeiro > Notas fiscais > CTe"', ped)
        cat = ficha.carregar_catalogo()
        so_os = agente.pedido_conversao({'pergunta': self.P, 'resposta': 'Acesse **Financeiro > Notas fiscais > CTe - OS**.'}, 'cte', cat)
        self.assertIn('"Financeiro > Notas fiscais > CTe - OS"', so_os)
        self.assertNotIn('Configurações > Sede', so_os)
        self.assertNotIn('**', so_os)
        self.assertIsNone(agente.pedido_conversao({'pergunta': self.P, 'resposta': 'x' * 5000}, 'cte', cat))

    def test_importar_so_ficha_usa_a_mesma_chave(self):
        item = {'pergunta': f'  {self.P} ', 'resposta': 'x' * 30, 'doc_type': 'cte', 'fontes': [{'titulo': 'MOC'}],
                'ficha': {'codigo': '204'}, 'so_ficha': True}
        pf, pr = importar.payload_ficha(item), importar.payload(item, False)
        self.assertEqual((pf['p_pergunta'], pf['p_doc_type']), (pr['p_pergunta'], pr['p_doc_type']))
        self.assertEqual(pf['p_ficha'], {'codigo': '204'})

if __name__ == '__main__':
    unittest.main()
