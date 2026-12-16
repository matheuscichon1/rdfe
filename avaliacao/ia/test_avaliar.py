import unittest

from avaliar import acoes_na_fila, corrigir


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

    def test_consultor_campo_no_texto_e_fonte_obrigatoria(self):
        r = {'ferramentas': [], 'origem': 'ia', 'modelo': 'm:free', 'resposta': 'A alíquota da CBS (pCBS) é 0,90% e a IE…',
             'passos': [], 'fontes': [{'id': 'F1'}]}
        c = corrigir(self.P, r)
        self.assertEqual(c['nota'], 10.0)
        self.assertEqual(c['modelo'], 'm:free')
        sem_fonte = corrigir(self.P, {**r, 'fontes': []})
        self.assertEqual([f['tipo'] for f in sem_fonte['falhas']], ['fontes'])

    def test_consultor_nao_sei(self):
        p = {'id': 'n', 'espera': {'nao_sei': True}}
        nao_sei = {'ferramentas': [], 'origem': 'sem_solucao', 'erro': 'Não foi possível encontrar soluções coerentes.',
                   'resposta': 'Não foi possível encontrar soluções coerentes.', 'passos': [], 'fontes': []}
        self.assertEqual(corrigir(p, nao_sei)['nota'], 10.0)
        inventou = {**nao_sei, 'erro': None, 'origem': 'ia', 'resposta': 'É 17%.', 'fontes': [{'id': 'F1'}]}
        self.assertEqual(corrigir(p, inventou)['nota'], 0.0)
        p_web = {'id': 'w', 'espera': {'nao_sei': True, 'ou_web': True}}
        self.assertEqual(corrigir(p_web, inventou)['nota'], 0.0)
        da_web = {**inventou, 'fontes': [{'id': 'F1', 'tipo': 'web'}]}
        self.assertEqual(corrigir(p_web, da_web)['nota'], 10.0)

    def test_resposta_vazia_vale_zero(self):
        self.assertEqual(corrigir(self.P, {'resumo': []})['nota'], 0.0)


if __name__ == '__main__':
    unittest.main()


class Base(unittest.TestCase):
    def test_so_nota_10_da_ia_com_fonte_da_web_entra(self):
        from avaliar import itens_para_base
        perguntas = [{'id': 'a', 'pergunta': 'Qual o prazo de cancelamento?', 'doc_type': 'nfe'},
                     {'id': 'b', 'pergunta': 'Qual a alíquota da CBS?'},
                     {'id': 'c', 'pergunta': 'Pergunta com XML anexo', 'xml_arquivo': 'x.xml'}]
        web = [{'url': 'https://a.gov.br', 'titulo': 'A', 'trecho': 'x' * 40}]
        texto = 'O prazo é de 24 horas após a autorização da nota.'
        r = {'detalhes': [
            {'id': 'a', 'nota': 10.0, 'origem': 'ia', 'fontes_web': web, 'texto': texto},
            {'id': 'b', 'nota': 10.0, 'origem': 'ia', 'fontes_web': [], 'texto': texto},
            {'id': 'c', 'nota': 10.0, 'origem': 'ia', 'fontes_web': web, 'texto': texto},
        ]}
        itens = itens_para_base(perguntas, r)
        self.assertEqual([i['pergunta'] for i in itens], ['Qual o prazo de cancelamento?'])
        self.assertFalse(itens[0]['publicar'])
        r['detalhes'][0]['nota'] = 9.0
        self.assertEqual(itens_para_base(perguntas, r), [])


class Fila(unittest.TestCase):
    PERGUNTAS = [
        {'id': 'a', 'pergunta': 'Rejeição 539: Duplicidade de NF-e', 'doc_type': 'nfe'},
        {'id': 'b', 'pergunta': 'Qual a alíquota da CBS em 2026?'},
        {'id': 'c', 'pergunta': 'O que é GTIN?'},
    ]

    def test_reprovada_entra_aprovada_sai_erro_ignora(self):
        r = {'detalhes': [
            {'id': 'a', 'nota': 6.67, 'origem': 'ia',
             'falhas': [{'tipo': 'nao_contem', 'espera': ['corrija a chave'], 'achou': ['corrija a chave'], 'ok': False}]},
            {'id': 'b', 'nota': 10.0, 'origem': 'ia', 'falhas': []},
            {'id': 'c', 'nota': 0.0, 'origem': 'erro', 'erro': 'timeout', 'falhas': []},
        ]}
        acoes = acoes_na_fila(self.PERGUNTAS, r)
        self.assertEqual([a for a, _ in acoes], ['reprovada', 'aprovada'])
        rep = acoes[0][1]
        self.assertEqual(rep['p_codigo'], '539')
        self.assertEqual(rep['p_doc_type'], 'nfe')
        self.assertIn('trouxe o que não devia: corrija a chave', rep['p_falha'])
        self.assertIsNone(acoes[1][1]['p_codigo'])
        self.assertNotIn('p_falha', acoes[1][1])


class Conversa(unittest.TestCase):
    P = {'id': 'conv', 'doc_type': 'nfe', 'turnos': [
        {'pergunta': 'Erro de IE', 'espera': {'cenario': 'triagem', 'pergunta_tela': True}},
        {'pergunta': 'na tela da sede', 'espera': {'cenario': 'solucao', 'contem': [['inscricao estadual']]}},
    ]}

    def rodar(self, respostas):
        import avaliar
        pedidos = []
        original = avaliar.perguntar

        def falso(api, chave, p, modelo, **kw):
            pedidos.append(p)
            return respostas[len(pedidos) - 1], 0.1
        avaliar.perguntar = falso
        try:
            return avaliar.rodar_conversa('x', None, self.P, None), pedidos
        finally:
            avaliar.perguntar = original

    def test_triagem_da_tela_e_solucao_nota_10(self):
        (res, _), pedidos = self.rodar([
            {'ia': {'resposta': 'A IE não confere.', 'suporte': {'cenario': 'triagem', 'erro': 'IE inválida.', 'pergunta_triagem': 'Em qual tela do CAVOK o erro aparece?'}}},
            {'ia': {'resposta': 'Corrija a inscrição estadual na Sede.', 'suporte': {'cenario': 'solucao'}}},
        ])
        self.assertEqual(res['nota'], 10.0)
        # O segundo turno leva o primeiro como conversa.
        self.assertEqual(pedidos[1]['conversa'][0]['pergunta'], 'Erro de IE')
        self.assertIn('Em qual tela', pedidos[1]['conversa'][0]['resposta'])

    def test_repetir_a_triagem_perde_pontos(self):
        tri = {'ia': {'resposta': 'x', 'suporte': {'cenario': 'triagem', 'pergunta_triagem': 'Em qual tela?'}}}
        (res, _), _ = self.rodar([tri, tri])
        tipos = {f['tipo'] for f in res['falhas']}
        self.assertIn('nao_repete', tipos)
        self.assertIn('cenario', tipos)
        self.assertLess(res['nota'], 10.0)
