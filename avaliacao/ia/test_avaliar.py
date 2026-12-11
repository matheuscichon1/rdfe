import unittest

from avaliar import corrigir


class Corrigir(unittest.TestCase):
    P = {'id': 'x', 'categoria': 'rejeicao', 'espera': {
        'contem': [['0,9'], ['inscricao estadual', ' ie ']],
        'campos': [['pCBS']],
        'nao_contem': ['corrija a chave de acesso'],
    }}

    def test_resposta_da_ia_completa(self):
        r = {'ia': {'resposta': 'A alíquota é 0,90% e a IE do emitente…', 'passos': [],
                    'campos': [{'campo': 'IBS/CBS: alíquotas', 'tags': ['pCBS', 'pIBSUF']}]}}
        c = corrigir(self.P, r)
        self.assertEqual(c['nota'], 10.0)
        self.assertEqual(c['origem'], 'ia')

    def test_sem_ia_usa_resumo_e_aponta_falhas(self):
        r = {'ia': None, 'ia_motivo': 'cota', 'resumo': ['Corrija a chave de acesso. Alíquota 0,9%.'], 'campos': []}
        c = corrigir(self.P, r)
        self.assertEqual(c['origem'], 'resumo')
        self.assertEqual(c['nota'], 2.5)  # 1 de 4: só o 0,9
        self.assertEqual({f['tipo'] for f in c['falhas']}, {'contem', 'campo', 'nao_contem'})

    def test_ie_nao_casa_dentro_de_palavra(self):
        p = {'id': 'y', 'espera': {'contem': [[' ie ']]}}
        self.assertEqual(corrigir(p, {'resumo': ['Confira a série da nota.']})['nota'], 0.0)
        self.assertEqual(corrigir(p, {'resumo': ['Confira a IE.']})['nota'], 10.0)

    def test_resposta_vazia_vale_zero(self):
        self.assertEqual(corrigir(self.P, {'resumo': []})['nota'], 0.0)


if __name__ == '__main__':
    unittest.main()
