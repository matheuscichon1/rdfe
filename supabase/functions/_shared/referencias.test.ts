import { assertEquals } from 'jsr:@std/assert@1';
import { buscarReferencias, ordenarPorDocType } from './referencias.ts';

// Cliente falso: devolve as linhas da tabela pedida filtradas por eq/in/is.
function fakeDb(tabelas: Record<string, any[]>) {
  const consultas: string[] = [];
  return {
    consultas,
    from(tabela: string) {
      consultas.push(tabela);
      let rows = [...(tabelas[tabela] || [])];
      const q: any = {
        select: () => q,
        eq: (c: string, v: unknown) => ((rows = rows.filter((r) => r[c] === v)), q),
        is: (c: string, v: unknown) => ((rows = rows.filter((r) => (r[c] ?? null) === v)), q),
        in: (c: string, vs: unknown[]) => ((rows = rows.filter((r) => vs.includes(r[c]))), q),
        order: () => q,
        limit: (n: number) => ((rows = rows.slice(0, n)), q),
        then: (res: (v: { data: any[] }) => unknown) => res({ data: rows }),
      };
      return q;
    },
  } as any;
}

Deno.test('ordenarPorDocType: mesmo documento primeiro, depois genéricos', () => {
  const r = ordenarPorDocType([{ doc_type: 'cte' }, { doc_type: null }, { doc_type: 'nfe' }], 'nfe');
  assertEquals(r.map((x) => x.doc_type), ['nfe', null, 'cte']);
});

Deno.test('buscarReferencias: artigo da rejeição puxa os campos XML das tags citadas', async () => {
  const db = fakeDb({
    rejeicoes_explicadas: [
      { codigo_rejeicao: '1001', ativo: true, fonte: 'webmania', titulo: 'Rejeição 1001', doc_type: 'nfe',
        motivo: 'Se finNFe=5, tag: finNFe ...', solucao: 'Use só IBS/CBS.', referencia_normativa: 'NT 2025.002',
        url: 'https://ajuda.webmania.com.br/pt-BR/articles/13746583', tags_xml: ['finNFe'] },
      { codigo_rejeicao: '1001', ativo: true, fonte: 'webmania', titulo: 'Rejeição 1001 CT-e', doc_type: 'cte',
        motivo: 'x', solucao: 'y', referencia_normativa: null, url: 'https://x/cte', tags_xml: [] },
    ],
    focus_field_mapping: [
      { doc_type: 'nfe', focus_field_path: 'finalidade_emissao', xml_tag_equivalente: 'finNFe', descricao: 'Finalidade',
        obrigatorio: true, status: 'pending_review', vigencia_fim: null },
      { doc_type: 'nfe', focus_field_path: 'antigo', xml_tag_equivalente: 'finNFe', descricao: 'velho',
        obrigatorio: true, status: 'approved', vigencia_fim: '2026-01-01' },
    ],
  });
  const ref = await buscarReferencias(db, { codigo: '1001', docType: 'nfe', texto: 'Rejeição 1001: NF-e com finalidade de débito' });
  assertEquals(ref.rejeicoes.length, 1);
  assertEquals(ref.rejeicoes[0].fonte, 'WebMania');
  assertEquals(ref.rejeicoes[0].solucao, 'Use só IBS/CBS.');
  assertEquals(ref.campos_xml, [{
    doc_type: 'nfe', campo_focus: 'finalidade_emissao', tag_xml: 'finNFe', descricao: 'Finalidade',
    obrigatorio: true, revisado: false, url: 'https://campos.focusnfe.com.br/nfe/NotaFiscalXML.html',
  }]);
  assertEquals(ref.cclasstrib, []);
  // Sem cClassTrib/IBGE no texto, não consulta essas tabelas.
  assertEquals(db.consultas.includes('cff_classificacao_tributaria'), false);
  assertEquals(db.consultas.includes('nfse_municipios_integrados'), false);
});

Deno.test('buscarReferencias: cClassTrib e município da NFS-e citados no erro', async () => {
  const db = fakeDb({
    cff_classificacao_tributaria: [{ cclasstrib: '200034', cst: '200', nome: 'Redução 60%', perc_red_ibs: 60, perc_red_cbs: 60,
      inicio_vigencia: '2026-01-01', fim_vigencia: null, doc_types: ['nfse'] }],
    nfse_municipios_integrados: [{ codigo_ibge: '4106902', municipio: 'Curitiba', uf: 'PR', ambiente_nacional: null,
      url_guia: null, ativo: true }],
  });
  const ref = await buscarReferencias(db, {
    codigo: null, docType: 'nfse', texto: 'cClassTrib 200034 incompatível; município 4106902 não habilitado',
  });
  assertEquals(ref.cclasstrib.map((c) => c.cclasstrib), ['200034']);
  assertEquals(ref.municipios_nfse[0].municipio, 'Curitiba');
  assertEquals(ref.municipios_nfse[0].url, 'https://focusnfe.com.br/guides/nfse/municipios-integrados/');
});
