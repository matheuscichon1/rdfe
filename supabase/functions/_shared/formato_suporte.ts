// Formato padrão da resposta (pedido do suporte): duas partes.
//  1. Análise para o agente de suporte — o que a regra exige, quando a
//     rejeição acontece e as causas comuns no CAVOK.
//  2. Resposta para o cliente — explicação simples, onde fica o grupo na
//     tela, como preencher cada campo, opção alternativa e reenvio.
// O caminho de menu ("Financeiro > Notas fiscais > CTe - OS") não vem do
// modelo: a tela monta a partir dos campos do dicionário do CAVOK.

export interface PreenchimentoCampo {
  campo: string;
  instrucao: string;
}

export interface FormatoSuporte {
  analise: string;
  causas: string[];
  resposta_cliente: string;
  localizacao: string;
  preenchimento: PreenchimentoCampo[];
  alternativa: string;
  reenvio: string;
}

export const SUPORTE_PROPRIEDADES = {
  analise: { type: 'string', description: 'Análise para o agente de suporte: o que a regra exige e em que situação a rejeição ou a dúvida acontece. 2 a 4 frases.' },
  causas: { type: 'array', items: { type: 'string' }, description: 'Causas comuns no CAVOK (ex.: campo editado à mão, total recalculado sem atualizar outro campo). Vazio se não se aplica.' },
  resposta_cliente: { type: 'string', description: 'Explicação para o cliente, em linguagem simples, sem jargão: o que aconteceu e a regra. 1 a 3 frases.' },
  localizacao: { type: 'string', description: 'Onde fica, dentro da tela do documento, a aba ou seção dos campos (ex.: "aba Valores / Totais da Prestação"). Vazio se não souber.' },
  preenchimento: {
    type: 'array',
    items: {
      type: 'object',
      properties: { campo: { type: 'string' }, instrucao: { type: 'string' } },
      required: ['campo', 'instrucao'],
      additionalProperties: false,
    },
    description: 'Cada campo a conferir ou preencher, com o nome que aparece na tela e o que fazer nele.',
  },
  alternativa: { type: 'string', description: 'Outra forma de resolver no CAVOK (ex.: importar dados do cadastro). Vazio se não houver.' },
  reenvio: { type: 'string', description: 'O que fazer depois de corrigir (salvar, recalcular, retransmitir). Vazio se a pergunta é só conceitual.' },
} as const;

export const SUPORTE_OBRIGATORIOS = Object.keys(SUPORTE_PROPRIEDADES);

export const SUPORTE_REGRAS = `
Formato da resposta (duas partes):
- "analise" é para o agente de suporte: explique a regra e quando ela é violada. Em "causas", liste por que isso costuma acontecer no CAVOK.
- "resposta_cliente" é para o cliente final: linguagem simples, sem tags XML nem termos técnicos desnecessários.
- "localizacao": a aba ou seção da tela onde ficam os campos, se o material ou a lista CAMPOS DO CAVOK indicar.
- "preenchimento": um item por campo, com o nome do campo na tela e a instrução ("Ajuste para que seja igual ou menor que o Valor Total").
- "alternativa" e "reenvio": só quando fizer sentido; senão, texto vazio.
- Não escreva caminhos de menu: a tela mostra os caminhos a partir da lista CAMPOS DO CAVOK.
- Use só telas e campos do mesmo documento da pergunta (CT-e não usa tela de NF-e). Se a lista CAMPOS DO CAVOK não tiver o campo certo, deixe "localizacao" vazio e, em "preenchimento", liste os campos relativos que o usuário deve validar no documento, com o nome amigável e a tag: "Valor do serviço prestado (vTPrest)", "Valor a receber (vRec)".
- Ao citar um campo, escreva a tag do XML entre parênteses; é por ela que a tela liga o campo ao menu do CAVOK.
- Tudo segue as mesmas regras de fidelidade ao material: nenhum número, código ou prazo que não esteja no material ou na pergunta.`;

export const SUPORTE_EXEMPLO = '"analise": "...", "causas": ["..."], "resposta_cliente": "...", "localizacao": "...", "preenchimento": [{"campo": "...", "instrucao": "..."}], "alternativa": "", "reenvio": "..."';

const texto = (v: unknown, max = 800) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

/** Lê as partes do formato de suporte, tolerando o que faltar. */
export function lerFormatoSuporte(j: Record<string, unknown>): FormatoSuporte {
  const causas = Array.isArray(j.causas) ? j.causas.map((c) => texto(c, 300)).filter(Boolean).slice(0, 6) : [];
  const preenchimento = Array.isArray(j.preenchimento)
    ? j.preenchimento
      .map((p) => (p && typeof p === 'object' ? { campo: texto((p as PreenchimentoCampo).campo, 120), instrucao: texto((p as PreenchimentoCampo).instrucao, 400) } : null))
      .filter((p): p is PreenchimentoCampo => !!p && !!p.campo && !!p.instrucao)
      .slice(0, 10)
    : [];
  return {
    analise: texto(j.analise, 1200),
    causas,
    resposta_cliente: texto(j.resposta_cliente, 1200),
    localizacao: texto(j.localizacao, 300),
    preenchimento,
    alternativa: texto(j.alternativa, 500),
    reenvio: texto(j.reenvio, 500),
  };
}

/** Todo o texto do formato, para a conferência de números e citações. */
export function textoDoFormato(f: Partial<FormatoSuporte> | undefined | null): string {
  if (!f) return '';
  return [
    f.analise, ...(f.causas || []), f.resposta_cliente, f.localizacao,
    ...(f.preenchimento || []).flatMap((p) => [p.campo, p.instrucao]), f.alternativa, f.reenvio,
  ].filter(Boolean).join(' ');
}
