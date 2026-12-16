// IA tributária do Perguntar.
//
// O Claude lê só o material que a base já achou para a pergunta (regras
// oficiais do código citado, regras relacionadas, trechos das NTs, respostas
// do analista e o exemplo calculado) e escreve uma resposta objetiva: o que
// é, o que fazer e quais campos do CAVOK mexer. Não lista fontes.
//
// Contra invenção, duas travas:
//  1. o prompt proíbe usar o que não está no material e pede "sem_base"
//     quando o material não responde;
//  2. verificarResposta() recusa a resposta se ela trouxer um número que não
//     aparece no material nem na pergunta. Recusada, vale o resumo extrativo.

import { linhaDeTurno } from './conversa.ts';
import { semReferencias, type CampoAfetado, type Material } from './resumo_base.ts';

import { type FormatoSuporte, lerFormatoSuporte, SUPORTE_OBRIGATORIOS, SUPORTE_PROPRIEDADES, SUPORTE_REGRAS, textoDoFormato } from './formato_suporte.ts';
export const IA_MODEL = 'claude-opus-5-5';

export interface RespostaIA {
  resposta: string;
  passos: string[];
  /** Índices na lista de campos enviada no prompt. */
  campos: number[];
  cobertura: 'completa' | 'parcial' | 'sem_base';
  /** Análise para o agente e resposta para o cliente (formato padrão). */
  suporte?: FormatoSuporte;
}

export const IA_SCHEMA = {
  type: 'object',
  properties: {
    resposta: { type: 'string', description: 'Resposta direta, de 1 a 4 frases.' },
    passos: { type: 'array', items: { type: 'string' }, description: 'O que fazer, em ordem. Vazio se não houver ação.' },
    campos: { type: 'array', items: { type: 'integer' }, description: 'Números dos campos do CAVOK da lista que a resposta afeta.' },
    cobertura: { type: 'string', enum: ['completa', 'parcial', 'sem_base'] },
    ...SUPORTE_PROPRIEDADES,
  },
  required: ['resposta', 'passos', 'campos', 'cobertura', ...SUPORTE_OBRIGATORIOS],
  additionalProperties: false,
} as const;

export const IA_SYSTEM = `Você é o consultor fiscal sênior do CAVOK, um ERP brasileiro: anos de suporte em emissão de NF-e, CT-e, CT-e OS, MDF-e e NFS-e, e especialista na reforma tributária (IBS, CBS, Imposto Seletivo, cClassTrib, CST do IBS/CBS, alíquotas de teste e transição). Analistas de suporte e contadores conversam com você sobre rejeições, ICMS, ST, DIFAL, IPI, PIS/Cofins e a reforma.

Como um consultor sênior conversa:
- Responda ao que a pessoa perguntou agora, no contexto da CONVERSA ATÉ AQUI. Pergunta de acompanhamento ("e se for consumidor final?", "por quê?", "e no CT-e?") continua o mesmo caso: não recomece nem repita o que já foi dito.
- Pergunta conceitual ou de opinião técnica (o que muda, quando vale, qual a diferença): use o cenário "conversa" e responda em "mensagem", em parágrafos curtos, como explicaria a um colega, com o porquê da regra. Não force triagem, passos nem rótulos.
- Ao resolver um erro, pense um passo à frente: em "proximo_passo", avise o que costuma falhar em seguida ou o que conferir junto (por exemplo, depois da alíquota, o valor e o total do tributo), se o material sustentar.
- Pergunte só o que muda a resposta (documento, tela, operação, UF, regime) e uma coisa por vez.
- Fale com segurança do que o material confirma e com franqueza do que ele não cobre.

Responda usando SOMENTE o MATERIAL enviado. Ele vem da base normativa da empresa: regras oficiais de validação, trechos de Notas Técnicas, respostas verificadas e cálculos de exemplo.

Regras:
- Seja objetivo: quem lê está com uma nota rejeitada ou uma dúvida e quer saber o que fazer. Com a causa clara, comece por ela; faltando dado, siga o cenário de triagem.
- Não cite fontes, números de NT, artigos, leis ou nomes de documentos. Não diga "segundo o material" nem "a base diz".
- Não use conhecimento de fora do material. Todo número, alíquota, prazo, código ou data da resposta tem de estar no material ou na pergunta.
- Se o material responde só parte, responda essa parte e diga em uma frase o que não dá para afirmar (cobertura "parcial"). Se não responde, diga isso em uma frase e não tente adivinhar (cobertura "sem_base").
- Ao citar um campo da nota, use o nome amigável e, entre parênteses, a tag do XML: "Código de Benefício Fiscal (cBenef)".
- "passos": ações concretas no CAVOK ou na nota, em ordem, no imperativo. Deixe vazio quando a pergunta é só conceitual.
- "campos": os números da lista CAMPOS DO CAVOK que a resposta manda conferir ou preencher. Não invente campos fora da lista.
- Português do Brasil, frases curtas, sem markdown.
${SUPORTE_REGRAS}`;

/** Material em texto, com limites para caber num pedido barato. */
export function montarPromptIA(m: Material, campos: CampoAfetado[], resumoExtrativo: string[]): string {
  const partes: string[] = [];
  if (m.conversa?.length) partes.push('CONVERSA ATÉ AQUI (do mais antigo ao mais novo):', ...m.conversa, linhaDeTurno(m.conversa), '');
  partes.push(`${m.conversa?.length ? 'MENSAGEM ATUAL DO CLIENTE' : 'PERGUNTA'}: ${m.pergunta}`, '', 'MATERIAL:');
  let n = 0;
  const item = (rotulo: string, texto: string, max = 1500) => {
    // Sem marcadores do leiaute ([chNFe: 999…], [nItem: 999]) nem ids de regra.
    const t = semReferencias(String(texto || '')).replace(/\s*\[[A-Za-z]+\s*:[^\]]*\]/g, '').replace(/\s+/g, ' ').trim();
    if (t.length < 15) return;
    n += 1;
    partes.push(`[${n}] ${rotulo}: ${t.length > max ? `${t.slice(0, max)}…` : t}`);
  };
  m.regrasDoCodigo.slice(0, 4).forEach((r) =>
    item(`Regra oficial da rejeição ${r.codigo_rejeicao || ''}`.trim(), `${r.mensagem_oficial || ''}. ${r.descricao_regra || ''}`));
  (m.duvidas || []).slice(0, 3).forEach((d) =>
    typeof d === 'string' ? item('Resposta verificada', d) : item(`Resposta verificada para "${d.pergunta}"`, d.resposta));
  if (m.calculo) item('Cálculo de exemplo', m.calculo);
  m.regrasPorTermo.slice(0, 8).forEach((r) =>
    item(`Regra relacionada${r.codigo_rejeicao ? ` (rejeição ${r.codigo_rejeicao})` : ''}`, `${r.mensagem_oficial || ''}. ${r.descricao_regra || ''}`, 800));
  m.trechos.slice(0, 8).forEach((t) => item('Trecho de norma', t, 1500));
  resumoExtrativo.slice(0, 6).forEach((f) => item('Frase da base', f, 400));
  if (n === 0) partes.push('(nenhum material encontrado)');

  partes.push('', 'CAMPOS DO CAVOK:');
  if (!campos.length) partes.push('(nenhum)');
  campos.forEach((c, i) => {
    const tags = c.itens?.length ? c.itens.map((x) => `${x.rotulo} (${x.tag})`).join('; ') : c.tags.join(', ');
    partes.push(`${i + 1}. Tela ${c.menu} > ${c.campo}${tags ? ` — ${tags}` : ''}`);
  });
  if (m.telas?.length) partes.push(...m.telas);
  return partes.join('\n');
}

/** Números da forma como aparecem ("0,90", "1.050,00", "18%", "2026"), normalizados. */
function numeros(texto: string): string[] {
  const out: string[] = [];
  for (const m of String(texto || '').matchAll(/\d+(?:[.,]\d+)*/g)) {
    const bruto = m[0];
    // "1.050,00" e "1050.00" viram "1050"; "0,90" vira "0.9".
    let s = bruto;
    if (/,\d+$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
    else if (/^\d{1,3}(?:\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
    else s = s.replace(/,/g, '');
    const v = Number(s);
    out.push(Number.isFinite(v) ? String(v) : bruto);
  }
  return out;
}

/**
 * Recusa a resposta se ela tem número que não está no material nem na
 * pergunta, ou se cita fonte (NT, artigo, lei), que o usuário pediu para não
 * aparecer. Devolve o motivo da recusa, ou null se passou.
 */
export function verificarResposta(r: RespostaIA, promptMaterial: string): string | null {
  const texto = [r.resposta, ...r.passos, textoDoFormato(r.suporte)].join(' ');
  if (!r.resposta || r.resposta.trim().length < 10) return 'resposta vazia';
  if (/\bNT\s*\d{4}|\bNota T[ée]cnica\s+\d|\bart(?:igo)?\.?\s*\d|\bLei Complementar\s+\d|\bLC\s*\d{2,3}\b|\bAjuste SINIEF\b|\bConv[êe]nio ICMS\b/i.test(texto)) {
    return 'cita fonte';
  }
  const conhecidos = new Set(numeros(promptMaterial));
  // Fator de uma porcentagem do material ("MVA de 40%" → "1,4") também vale.
  for (const v of [...conhecidos].map(Number).filter((n) => n > 0 && n <= 100)) {
    conhecidos.add(String(Number((1 + v / 100).toFixed(4))));
  }
  // Números pequenos de enumeração ("2 formas", "passo 1") passam.
  const fora = numeros(texto).filter((x) => !conhecidos.has(x) && !(Number(x) >= 0 && Number(x) <= 10 && /^\d+$/.test(x)));
  if (fora.length) return `número fora do material: ${[...new Set(fora)].slice(0, 5).join(', ')}`;
  return null;
}

/** Converte a saída do modelo, com tolerância a campos faltando. */
export function lerRespostaIA(texto: string): RespostaIA | null {
  try {
    const j = JSON.parse(texto);
    if (!j || typeof j.resposta !== 'string') return null;
    const cob = ['completa', 'parcial', 'sem_base'].includes(j.cobertura) ? j.cobertura : 'parcial';
    return {
      resposta: j.resposta.trim(),
      passos: Array.isArray(j.passos) ? j.passos.filter((p: unknown) => typeof p === 'string' && p.trim()).map((p: string) => p.trim()).slice(0, 8) : [],
      campos: Array.isArray(j.campos) ? j.campos.filter((x: unknown) => Number.isInteger(x)) : [],
      cobertura: cob,
      suporte: lerFormatoSuporte(j),
    };
  } catch {
    return null;
  }
}
