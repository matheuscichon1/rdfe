// A pergunta é do assunto do chat (fiscal, documentos eletrônicos, CAVOK)?
//
// A busca aceita palavras soltas: "capital da França" casa com "Bens de
// Capital" e "Zona Franca". Sem IA para descartar, este corte faz isso.
// Na dúvida, a pergunta é do tema: barrar uma dúvida real é pior que responder
// uma pergunta alheia. Por isso só fica de fora o que não tem NENHUM sinal.
//
// Lógica pura: sem rede e sem banco.

import { normalizar } from './resumo_base.ts';

// Começo de palavra, sem acento. "capital" e "franca" ficam de fora de
// propósito: sozinhas não dizem o assunto.
const RADICAIS = [
  // documentos e emissão
  'nota', 'nfe', 'nfse', 'nfce', 'cte', 'mdf', 'danf', 'dact', 'xml', 'json', 'rejei', 'sefaz', 'emiss', 'emit', 'transmit',
  'transmiss', 'autoriza', 'cancel', 'conting', 'inutiliz', 'chave', 'protocolo', 'evento', 'manifest', 'averba', 'certificado',
  'carta de corr', 'corrig', 'correc', 'duplic', 'schema', 'lote', 'numerac', 'homolog', 'leiaute', 'layout', 'documento',
  // tributos e regras
  'fisca', 'fisco', 'tribut', 'impost', 'icms', 'cofins', 'issqn', 'ibs', 'cbs', 'difal', 'aliquota', 'isenc', 'isent',
  'imunidade', 'credit', 'debit', 'deson', 'reduc', 'redutor', 'base de calculo', 'diferiment', 'retenc', 'retid', 'substitu',
  'monofas', 'cfop', 'csosn', 'ncm', 'cest', 'nbs', 'gtin', 'cbenef', 'cclass', 'benefic', 'incentiv', 'reforma', 'split',
  'regime', 'simples nacional', 'lucro', 'receita bruta', 'receita federal', 'taxa', 'contribui', 'sped', 'legisla', 'decreto',
  'convenio', 'norma', 'regra', 'obrigat', 'vigenc', 'multa', 'zona franca', 'loja franca', 'bens de capital', 'bem de capital',
  'integralizac', 'capital social', 'contab', 'contador', 'folha de sala', 'fator r', 'drawback', 'nanoempr',
  // operação
  'vend', 'compra', 'devol', 'remess', 'transfer', 'import', 'export', 'aduan', 'alfandeg', 'mercador', 'produto',
  'servico', 'frete', 'transport', 'carga', 'tomador', 'prestad', 'prestac', 'destinat', 'remetente', 'fornec', 'cliente', 'motorista',
  'peso', 'volume', 'valor', 'total', 'preco', 'desconto', 'pagament', 'boleto', 'fatura', 'troco', 'parcela', 'estoque', 'pedido',
  'industr', 'imove', 'alug', 'filial', 'empresa', 'cnpj', 'cpf', 'inscric', 'municip', 'interestad', 'prazo',
  // sistema
  'cavok', 'kmm', 'tela', 'campo', 'cadastr', 'parametr', 'preench', 'informar', 'erro', 'falha', 'bloque', 'invalid', 'diverg',
  'sistema', 'integrac', 'relatorio', 'usuario', 'senha', 'login', 'resolv', 'funcion',
];
/** Curtas demais para valer como começo de palavra ("lei" em "leite"). */
const PALAVRAS = ['nf', 'ct', 'iss', 'ipi', 'pis', 'cst', 'mei', 'lei', 'leis', 'ean', 'pix', 'tag', 'tags', 'ie', 'uf', 'dps', 'api', 'fcp', 'st'];
const RE_TEMA = new RegExp(`(?:^| )(?:${RADICAIS.join('|')}|(?:${PALAVRAS.join('|')})(?= |$))`);
/** Sigla (DU-E, AFRMM), tag (vICMS, pCBS) ou código. */
const RE_SIGLA = /\b[A-Z][A-Z0-9-]*[A-Z0-9]\b|\b[a-z]+[A-Z]\w*|\d{3,}/;

export function ehAssuntoFiscal(pergunta: string): boolean {
  const p = String(pergunta || '');
  return RE_SIGLA.test(p) || RE_TEMA.test(normalizar(p));
}
