"""Testes do verificador, sem rede: o texto das fontes vem pronto no cache."""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import verificar as v  # noqa: E402

URL = 'https://legislacao.fazenda.sp.gov.br/Paginas/RC1_2026.aspx'
TEXTO = ('RESPOSTA À CONSULTA TRIBUTÁRIA 1/2026. Ementa: ICMS – Diferimento. '
         'I. O diferimento previsto no artigo 391 do RICMS/2000 não é aplicável em operações com peixes vivos. '
         'II. A alíquota interna é de 18%, nos termos do art. 52, I, do RICMS/2000.')


def item(**kw):
    base = {'pergunta': 'O diferimento do art. 391 do RICMS/SP vale para peixe vivo?',
            'resposta': 'Não. O diferimento previsto no artigo 391 do RICMS/2000 não vale para peixes vivos.',
            'base_legal': ['artigo 391 do RICMS/2000'],
            'fontes': [{'url': URL, 'trecho': 'O diferimento previsto no artigo 391 do RICMS/2000 não é aplicável em operações com peixes vivos.'}]}
    base.update(kw)
    return base


class Verificador(unittest.TestCase):
    def checar(self, it):
        return v.verificar_item(it, {URL: TEXTO})

    def test_item_fiel_passa(self):
        self.assertEqual(self.checar(item()), [])

    def test_trecho_inventado_recusado(self):
        it = item(fontes=[{'url': URL, 'trecho': 'Fica reduzida em 60% a base de cálculo nas operações com peixes.'}])
        self.assertTrue(any('trecho não encontrado' in e for e in self.checar(it)))

    def test_trecho_com_acento_e_espaco_diferentes_passa(self):
        it = item(fontes=[{'url': URL, 'trecho': 'o diferimento  previsto no ARTIGO 391 do RICMS/2000 nao e aplicavel em operacoes com peixes vivos'}])
        self.assertEqual(self.checar(it), [])

    def test_numero_fora_dos_trechos_recusado(self):
        it = item(resposta='Não. O diferimento do artigo 391 do RICMS/2000 não vale; a alíquota é de 12%.')
        self.assertTrue(any('12%' in e for e in self.checar(it)))

    def test_base_legal_inventada_recusada(self):
        it = item(base_legal=['art. 52 do RICMS/2000'])
        self.assertTrue(any('base legal' in e for e in self.checar(it)))

    def test_base_legal_em_outra_ordem_passa(self):
        it = item(base_legal=['RICMS/2000, art. 391'])
        self.assertEqual(self.checar(it), [])

    def test_fonte_sem_https_recusada(self):
        it = item(fontes=[{'url': 'http://x.gov.br/a', 'trecho': 'O diferimento previsto no artigo 391 do RICMS/2000'}])
        self.assertTrue(any('https' in e for e in self.checar(it)))

    def test_trecho_curto_recusado(self):
        it = item(fontes=[{'url': URL, 'trecho': 'peixes vivos'}])
        self.assertTrue(any('curto' in e for e in self.checar(it)))

    def test_oficial(self):
        self.assertTrue(v.oficial('https://legislacao.fazenda.sp.gov.br/x'))
        self.assertTrue(v.oficial('https://www.gov.br/receitafederal'))
        self.assertFalse(v.oficial('https://gov.br.exemplo.com/x'))
        self.assertFalse(v.oficial('https://blog.com.br/x'))

    def test_sql_json_nao_quebra_com_cifrao(self):
        s = v.sql_json({'a': 'texto com $$ e $j$ dentro'})
        tag = s.split('$')[1]
        self.assertEqual(s.count(f'${tag}$'), 2)


class CopiaDaBase(unittest.TestCase):
    def test_usa_copia_da_base_quando_existe(self):
        original = v.executar_sql
        v.executar_sql = lambda sql: [{'texto_extraido': TEXTO}]
        try:
            self.assertEqual(v.texto_da_fonte({'url': 'https://www.nfe.fazenda.gov.br/nt.pdf'}, {}), TEXTO)
        finally:
            v.executar_sql = original

    def test_sem_copia_na_base_volta_para_a_rede(self):
        original = v.executar_sql
        v.executar_sql = lambda sql: []
        try:
            self.assertIsNone(v.texto_da_base('https://exemplo.gov.br/x'))
        finally:
            v.executar_sql = original


if __name__ == '__main__':
    unittest.main()
