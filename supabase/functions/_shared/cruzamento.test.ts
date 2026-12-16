import { assertEquals, assert } from 'jsr:@std/assert@1';
import { idFromRegra, parseIdTagPairs, parseLayoutRows, parseNfseLeiaute, parseNfseRegras } from './leiaute_nt.ts';
import { familiaDoc, montarCruzamento, tagEntreParenteses, tagVerificada, type DicionarioCavok } from './cruzamento.ts';

const MOC = [
  '25 B21 tpImp Formato de Impressão do DANFE E B01 N 1-1 1 0=Sem geração de DANFE;',
  '358 X03 transporta Grupo Transportador G X01  0-1',
  '359 X04 CNPJ CNPJ do Transportador CE X03 N 0-1 14 Preencher os zeros não significativos.',
  '360 X05 CPF CPF do Transportador CE X03 N 0-1 11',
  '62 E01 dest Identificação do Destinatário da NF-e G A01  0-1',
  '63 E02 CNPJ CNPJ do destinatário CE E01 N 1-1 14',
].join('\n');

Deno.test('leiaute MOC: linhas com número, descrição antes do Ele e grupo pai', () => {
  const rows = parseLayoutRows(MOC);
  const porId = new Map(rows.map((r) => [r.id_campo, r]));
  assertEquals(porId.get('B21')?.tag, 'tpImp');
  assertEquals(porId.get('X04')?.pai, 'X03');
  assertEquals(porId.get('X04')?.tamanho, '14');
  assertEquals(porId.get('X03')?.tag, 'transporta');
  assertEquals(porId.get('E02')?.pai, 'E01');
});

Deno.test('idFromRegra e pares id/tag no texto da regra', () => {
  assertEquals(idFromRegra('X04-90'), 'X04');
  assertEquals(idFromRegra('B21-10'), 'B21');
  assertEquals(idFromRegra(null), null);
  const pares = parseIdTagPairs('Rejeição se informado (tag: CNPJ/CPF, id:X04/X05)');
  assert(pares.some((p) => p.id_campo === 'X04' && p.tag === 'CNPJ'));
});

Deno.test('Anexo VI: regras herdam caminho/campo e leiaute monta id caminho+tag', () => {
  const regras = parseNfseRegras([
    ['CAMINHO NO XML', 'CAMPO', 'REGRAS DE NEGÓCIO', 'APLIC.', 'EFEITO', 'CÓD. ERRO', 'MSG. ERRO'],
    ['DPS/infDPS/', 'dhEmi', 'Data futura', 'Todos', 'Rej.', 'E0008', 'Data de emissão posterior'],
    ['', '', 'Data muito antiga', 'Todos', 'Rej.', 'E0010', 'Data antiga'],
  ]);
  assertEquals(regras.length, 2);
  assertEquals(regras[1].tag, 'dhEmi');
  assertEquals(regras[1].caminho, 'DPS/infDPS/');
  const lay = parseNfseLeiaute([
    ['CAMINHO NO XML', 'CAMPO', 'ELE', 'TIPO', 'OCOR.', 'TAM.', 'DESCRIÇÃO'],
    ['DPS/infDPS/', 'dhEmi', 'E', 'DH', '1-1', '-', 'Data e hora da emissão'],
  ]);
  assertEquals(lay[0].id_campo, 'DPS/infDPS/dhEmi');
});

const CAVOK: DicionarioCavok = {
  telas: {
    nfe: { menu: 'NF-e', rota: '/cvk/contabil/nfe/' },
    cliente: { menu: 'Clientes', rota: '/cvk/clientes/cliente/' },
    sede: { menu: 'Sede', rota: '/cvk/sede/' },
    nfsenacional: { menu: 'NFS-e', rota: '/cvk/nfsenacional/' },
  },
  campos: [
    { tela: 'cliente', campo: 'CNPJ/CPF', tags: ['dest/CNPJ', 'dest/CPF'] },
    { tela: 'sede', campo: 'CNPJ/CPF', tags: ['emit/CNPJ'] },
    { tela: 'nfe', campo: 'Formato do DANFE', tags: ['tpImp'], confirmar: true },
    { tela: 'nfsenacional', campo: 'Data de emissão', tags: ['dhEmi'] },
  ],
};

Deno.test('cruzamento: rejeição → campo XML → Focus → tela do CAVOK', () => {
  const lay = new Map([['nfe', new Map(parseLayoutRows(MOC).map((r) => [r.id_campo, r]))]]);
  const linhas = montarCruzamento({
    regras: [
      { codigo_rejeicao: '207', doc_type: 'nfe', regra_validacao: 'E02-10', descricao_regra: '', mensagem_oficial: 'CNPJ do destinatário inválido' },
      { codigo_rejeicao: '213', doc_type: 'nfe', regra_validacao: 'X04-90', descricao_regra: '', mensagem_oficial: 'CNPJ do transportador inválido' },
      { codigo_rejeicao: '465', doc_type: 'nfe', regra_validacao: 'B21-10', descricao_regra: '', mensagem_oficial: 'tpImp' },
      { codigo_rejeicao: '999', doc_type: 'nfe', regra_validacao: null, descricao_regra: 'Rejeição se tag:indPres inválida', mensagem_oficial: 'x' },
      { codigo_rejeicao: 'E0008', doc_type: 'nfse', regra_validacao: null, descricao_regra: 'x', mensagem_oficial: 'x', tag_xml: 'dhEmi', caminho_xml: 'DPS/infDPS/' },
    ],
    leiaute: lay,
    focus: [
      { id: 'f1', doc_type: 'nfe', focus_field_path: 'cnpj_destinatario', xml_tag_equivalente: 'CNPJ', descricao: 'CNPJ do destinatário' },
      { id: 'f2', doc_type: 'nfe', focus_field_path: 'cnpj_transportador', xml_tag_equivalente: 'CNPJ', descricao: 'CNPJ do transportador' },
      { id: 'f3', doc_type: 'nfe', focus_field_path: 'cnpj_emitente', xml_tag_equivalente: 'CNPJ', descricao: 'CNPJ do emitente' },
      { id: 'f4', doc_type: 'nfe', focus_field_path: 'formato_impressao_danfe', xml_tag_equivalente: 'tpImp', descricao: null },
    ],
    cavok: CAVOK,
  });
  const por = new Map(linhas.map((l) => [l.codigo_rejeicao, l]));
  assertEquals(por.get('207')?.grupo_xml, 'dest');
  assertEquals(por.get('207')?.focus_field_path, 'cnpj_destinatario');
  assertEquals(por.get('207')?.cavok_tela, 'cliente');
  assertEquals(por.get('213')?.focus_field_path, 'cnpj_transportador');
  // CNPJ do transportador não pode cair no cadastro do cliente nem da sede.
  assertEquals(por.get('213')?.cavok_tela, null);
  assertEquals(por.get('465')?.cavok_rota, '/cvk/contabil/nfe/');
  assertEquals(por.get('465')?.cavok_confirmar, true);
  assertEquals(por.get('999')?.tag_xml, 'indPres');
  assertEquals(por.get('999')?.origem, 'texto');
  assertEquals(por.get('E0008')?.cavok_tela, 'nfsenacional');
  assertEquals(por.get('E0008')?.origem, 'anexo_vi');
  assertEquals(familiaDoc('nfce'), 'nfe');
});

Deno.test('cruzamento: campo da Reforma sem tag no dicionário cai no grupo IBS/CBS', () => {
  const lay = new Map([['nfe', new Map(parseLayoutRows([
    'UB12 IBSCBS Grupo IBS/CBS G UB01  0-1',
    'UB15 gIBSCBS Grupo de informações do IBS e CBS G UB12  0-1',
    'UB40 gDif Grupo de diferimento G UB15  0-1',
    'UB41 pDif Percentual do diferimento E UB40 N 1-1 3v2-4',
  ].join('\n')).map((r) => [r.id_campo, r]))]]);
  const cavok: DicionarioCavok = {
    telas: { tabela2: { menu: 'Parametrizações NFe', rota: '/cvk/contabil/tabela2/' } },
    campos: [{ tela: 'tabela2', campo: 'IBS/CBS: Situação Tributária e cClassTrib', tags: ['cClassTrib', 'gIBSCBS', 'IBSCBS'] }],
  };
  const [l] = montarCruzamento({
    regras: [{ codigo_rejeicao: '1120', doc_type: 'nfe', regra_validacao: 'UB41-10', descricao_regra: '', mensagem_oficial: 'x' }],
    leiaute: lay, focus: [], cavok,
  });
  assertEquals(l.tag_xml, 'pDif');
  assertEquals(l.cavok_rota, '/cvk/contabil/tabela2/');
  assertEquals(l.cavok_confirmar, true);
});

Deno.test('cruzamento: dicionário de dados do CAVOK com grupo do XML (UF x município, item x total)', () => {
  const lay = new Map([['nfe', new Map(parseLayoutRows([
    'UB12 IBSCBS Grupo IBS/CBS G UB01  0-1',
    'UB15 gIBSCBS Grupo de informações do IBS e CBS G UB12  0-1',
    'UB17 gIBSUF Grupo IBS UF G UB15  1-1',
    'UB18 pIBSUF Alíquota do IBS UF E UB17 N 1-1 3v2-4',
    'UB36 gIBSMun Grupo IBS Município G UB15  1-1',
    'UB37 pIBSMun Alíquota do IBS Município E UB36 N 1-1 3v2-4',
    'W34 IBSCBSTot Totais do IBS e CBS G W01  0-1',
    'W37 gIBS Grupo total do IBS G W34  1-1',
    'W38 gIBSUF Grupo total do IBS UF G W37  1-1',
    'W39 vDif Total do diferimento E W38 N 1-1 13v2',
  ].join('\n')).map((r) => [r.id_campo, r]))]]);
  const cavok: DicionarioCavok = {
    telas: { tabela2: { menu: 'Parametrizações NFe', rota: '/cvk/contabil/tabela2/' }, nfe: { menu: 'NF-e', rota: '/cvk/contabil/nfe/' } },
    campos: [],
    campos_dicionario: [
      { tela: 'tabela2', campo: 'IBS CBS: Alíquota IBS uf (%)', tags: ['gIBSUF/pIBSUF'] },
      { tela: 'tabela2', campo: 'IBS CBS: Alíquota IBS municipal (%)', tags: ['gIBSMun/pIBSMun'] },
      { tela: 'nfe', campo: 'Total IBS do diferimento UF', tags: ['IBSCBSTot/gIBSUF/vDif'] },
    ],
  };
  const linhas = montarCruzamento({
    regras: [
      { codigo_rejeicao: '1101', doc_type: 'nfe', regra_validacao: 'UB18-10', descricao_regra: '', mensagem_oficial: 'x' },
      { codigo_rejeicao: '1102', doc_type: 'nfe', regra_validacao: 'UB37-10', descricao_regra: '', mensagem_oficial: 'x' },
      { codigo_rejeicao: '1103', doc_type: 'nfe', regra_validacao: 'W39-10', descricao_regra: '', mensagem_oficial: 'x' },
    ],
    leiaute: lay, focus: [], cavok,
  });
  const por = new Map(linhas.map((l) => [l.codigo_rejeicao, l]));
  assertEquals(por.get('1101')?.cavok_campo, 'IBS CBS: Alíquota IBS uf (%)');
  assertEquals(por.get('1102')?.cavok_campo, 'IBS CBS: Alíquota IBS municipal (%)');
  assertEquals(por.get('1103')?.cavok_campo, 'Total IBS do diferimento UF');
  assertEquals(por.get('1103')?.cavok_confirmar, false);
});

Deno.test('CT-e: tag entre parênteses na regra leva ao campo do CAVOK', () => {
  const cavok: DicionarioCavok = {
    telas: { cteos: { menu: 'CT-e OS', rota: '/cvk/cteos/' } },
    campos: [],
    campos_dicionario: [{ tela: 'cteos', campo: 'Alíquota IBS UF', tags: ['gIBSUF/pIBSUF'] }],
  };
  const regras = [{
    codigo_rejeicao: '316', doc_type: 'cte', regra_validacao: null, mensagem_oficial: 'Rejeição: Alíquota do IBS da UF inválida',
    descricao_regra: 'Se informado grupo IBS de competência das Unidades Federadas (gIBSUF): A alíquota de IBS da UF (pIBSUF) deverá ser: 0,1% (Art. 343 da LC 214/25)',
  }];
  const [l] = montarCruzamento({ regras, leiaute: new Map(), focus: [], cavok });
  assertEquals(l.tag_xml, 'pIBSUF');
  assertEquals(l.grupo_xml, 'gIBSUF');
  assertEquals(l.cavok_tela, 'cteos');
  assertEquals(l.cavok_campo, 'Alíquota IBS UF');
});

Deno.test('tagEntreParenteses ignora palavras comuns e aceita "tag: grupo/campo"', () => {
  const k = new Set(['CST']);
  assertEquals(tagEntreParenteses('A regra (exceto) vale para CST (tag: IBSCBS/CST)', k), { tag: 'CST', grupo: 'IBSCBS', grupos: ['IBSCBS'] });
  assertEquals(tagEntreParenteses('sem tags (nenhuma) aqui (Normal) (EPEC)', k), null);
});

Deno.test('tags verificadas: campo do CAVOK, explicação e "não usado"', () => {
  const v = { tags: { cte: { pCBS: { nota: 'Alíquota CBS', campo: 'Alíquota CBS', tela: 'cteos' }, xJustMotivo: { nota: 'Insucesso na entrega', sem_campo: true } } } };
  assertEquals(tagVerificada(v, 'cteos', 'pCBS')?.campo, 'Alíquota CBS');
  assertEquals(tagVerificada(v, 'cte', 'xJustMotivo')?.sem_campo, true);
  assertEquals(tagVerificada(v, 'nfe', 'pCBS'), null);
  assertEquals(tagVerificada(undefined, 'cte', 'pCBS'), null);
});
