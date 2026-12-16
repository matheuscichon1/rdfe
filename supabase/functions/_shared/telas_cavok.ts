// Telas do CAVOK na conversa do chat.
//
// Quando o erro aponta um campo que o catálogo ainda não liga a nenhuma tela,
// o chat pergunta em qual tela do CAVOK o erro aparece. A resposta do cliente
// ("na tela de parametrizações") escolhe a tela; os campos dela que combinam
// com o erro viram a lista CAMPOS DO CAVOK da próxima resposta.
//
// Lógica pura: sem rede e sem banco.

import dicionario from './cavok_campos.json' with { type: 'json' };
import { type CampoAfetado, normalizar, rotuloDaTag } from './resumo_base.ts';

interface Tela {
  id: string;
  nome: string;
  menu: string;
  rota: string;
}

interface CampoDicionario {
  tela: string;
  campo: string;
  tags: string[];
  termos?: string[];
  confirmar?: boolean;
}

const TELAS = (dicionario as unknown as { telas: Record<string, { menu: string; rota: string }> }).telas;
const DICIONARIO: CampoDicionario[] = [
  ...((dicionario as unknown as { campos: CampoDicionario[] }).campos || []),
  ...((dicionario as unknown as { campos_dicionario?: CampoDicionario[] }).campos_dicionario || []),
];

// Telas que valem para cada documento, na ordem em que aparecem na pergunta.
const TELAS_POR_DOC: Record<string, string[]> = {
  nfe: ['nfe', 'tabela2', 'pedido', 'documentoimportacao', 'cliente', 'sede', 'servico'],
  cte: ['cte', 'cteos', 'cteaero', 'cliente', 'sede'],
  cteos: ['cteos', 'cte', 'cteaero', 'cliente', 'sede'],
  mdfe: ['mdfe', 'sede'],
  nfse: ['nfsenacional', 'nfse', 'servico', 'cliente', 'sede'],
};

// Como o cliente costuma chamar cada tela. Sem o nome do documento sozinho
// ("NF-e"), que aparece em qualquer pergunta.
const APELIDOS: Record<string, string[]> = {
  tabela2: ['parametrizacao', 'parametrizacoes', 'parametros fiscais', 'regra fiscal', 'regras fiscais', 'configuracao da nf', 'configuracoes da nf'],
  cliente: ['cadastro de cliente', 'cadastro do cliente', 'cadastro de clientes', 'tela de cliente', 'tela do cliente', 'tela de clientes', 'no cliente', 'destinatario', 'tomador'],
  sede: ['sede', 'emitente', 'dados da empresa', 'cadastro da empresa'],
  servico: ['cadastro de servico', 'cadastro de servicos', 'tela de servico', 'tela de servicos', 'no servico'],
  pedido: ['pedido', 'pedidos', 'faturamento'],
  documentoimportacao: ['documento de importacao', 'importacao', 'declaracao de importacao'],
  nfe: ['tela da nf', 'tela de nf', 'tela da nota', 'emissao da nf', 'emissao da nota', 'na nota fiscal', 'notas fiscais > nf-e', 'tela de emissao'],
  cte: ['tela do cte', 'tela do ct-e', 'emissao do cte', 'emissao do ct-e'],
  cteos: ['cte os', 'ct-e os', 'cte-os', 'cteos', 'outros servicos'],
  cteaero: ['cte aereo', 'ct-e aereo', 'aereo'],
  mdfe: ['tela do mdfe', 'tela do mdf-e', 'emissao do mdfe', 'emissao do mdf-e', 'manifesto'],
  nfse: ['nfs-e municipal', 'nfse municipal', 'abrasf', 'tela da nfs-e', 'tela da nfse'],
  nfsenacional: ['nfs-e nacional', 'nfse nacional', 'padrao nacional'],
};

function tela(id: string): Tela | null {
  const t = TELAS[id];
  if (!t) return null;
  const nome = t.menu.split('>').pop()!.trim();
  return { id, nome, menu: t.menu, rota: t.rota };
}

/** Telas do CAVOK do documento, com o nome curto e o menu. */
export function telasDoDocumento(docType: string | null | undefined): Tela[] {
  const ids = TELAS_POR_DOC[docType || ''] || TELAS_POR_DOC.nfe;
  return ids.map(tela).filter((t): t is Tela => !!t);
}

/**
 * Tela que o cliente disse na conversa: o nome do menu ("Parametrizações
 * NFe", "Cadastro de clientes") ou um apelido. Lê só as mensagens do cliente
 * depois da primeira, que é onde ele responde à pergunta sobre a tela.
 */
export function telaInformada(respostas: string[], docType: string | null | undefined): Tela | null {
  const texto = ` ${normalizar(respostas.join(' '))} `;
  if (!texto.trim()) return null;
  let melhor: { t: Tela; pos: number } | null = null;
  for (const t of telasDoDocumento(docType)) {
    const nomes = [t.nome, ...(APELIDOS[t.id] || [])].map(normalizar).filter((n) => n.length >= 4);
    for (const n of nomes) {
      const pos = texto.lastIndexOf(n);
      // A mais recente vale: o cliente pode corrigir a tela na mensagem seguinte.
      if (pos >= 0 && (!melhor || pos > melhor.pos)) melhor = { t, pos };
    }
  }
  return melhor ? melhor.t : null;
}

/**
 * Campos da tela informada que combinam com o erro: a tag ou um termo do campo
 * aparece na conversa ou nas regras do código. Sem nenhum, a lista fica vazia
 * e a IA indica a área da tela sem inventar campo.
 */
export function camposDaTela(t: Tela, textos: string[], max = 8): CampoAfetado[] {
  const bruto = textos.join(' ');
  const norm = normalizar(bruto);
  const out: CampoAfetado[] = [];
  for (const c of DICIONARIO) {
    if (c.tela !== t.id) continue;
    if (out.some((x) => x.campo === c.campo)) continue;
    const porTag = c.tags.some((tag) => new RegExp(`\\b${tag.replace(/[^A-Za-z0-9]/g, '')}\\b`, 'i').test(bruto));
    const porTermo = (c.termos || []).some((x) => norm.includes(normalizar(x)))
      || norm.includes(normalizar(c.campo)) && normalizar(c.campo).length >= 6;
    if (!porTag && !porTermo) continue;
    out.push({
      tela: t.id, menu: t.menu, rota: t.rota, campo: c.campo, grau: porTag ? 'afetado' : 'possivel',
      tags: c.tags, itens: c.tags.map((tag) => ({ tag, rotulo: rotuloDaTag(tag) })), confirmar: !!c.confirmar,
    });
    if (out.length >= max) break;
  }
  return out;
}

/** Linhas do prompt sobre a tela: a informada ou as opções para perguntar. */
export function linhasDeTela(informada: Tela | null, opcoes: Tela[], camposVazios: boolean): string[] {
  if (informada) return ['', `TELA DO CAVOK INFORMADA PELO CLIENTE: ${informada.nome} (${informada.menu})`];
  if (!camposVazios) return [];
  return ['', `TELAS DO CAVOK DESTE DOCUMENTO: ${opcoes.map((t) => t.nome).join('; ')}`];
}
