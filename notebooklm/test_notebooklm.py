import sys, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
import agente, importar, conferir_saida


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

    def test_conferir_saida_barra_credencial(self):
        import json, tempfile
        from pathlib import Path
        with tempfile.TemporaryDirectory() as d:
            d = Path(d); (d / 'respostas').mkdir()
            (d / 'respostas' / '2026-12-21-1200.json').write_text(json.dumps({'itens': [{'pergunta': 'p', 'resposta': 'r'}]}))
            (d / 'perguntadas.txt').write_text('k\tpergunta\n')
            self.assertEqual(conferir_saida.conferir(d), [])
            (d / 'perguntadas.txt').write_text('k\taas_et/abc\n')
            self.assertTrue(conferir_saida.conferir(d))
            (d / 'perguntadas.txt').write_text('k\tok\n'); (d / 'outro.txt').write_text('')
            self.assertTrue(conferir_saida.conferir(d))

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
