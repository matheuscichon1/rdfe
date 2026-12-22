import sys, unittest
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
