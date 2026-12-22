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


if __name__ == '__main__':
    unittest.main()
