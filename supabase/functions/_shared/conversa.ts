/** Memória da conversa do Copiloto: os turnos anteriores que a tela manda
 *  junto com a mensagem nova. Só entram os últimos turnos, com tamanho
 *  limitado, para caber num pedido barato. */

export interface TurnoConversa {
  pergunta: string;
  resposta: string;
}

export interface Conversa {
  /** 'Cliente: …' e 'Copiloto: …', do mais antigo ao mais novo. */
  linhas: string[];
  /** Só o que o cliente disse, para achar código e documento na busca. */
  perguntas: string[];
}

export const MAX_TURNOS = 6;
const MAX_TEXTO = 600;

const limpo = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

export function lerConversa(bruto: unknown): Conversa {
  const vazio: Conversa = { linhas: [], perguntas: [] };
  if (!Array.isArray(bruto)) return vazio;
  const turnos = bruto
    .map((t) => (t && typeof t === 'object' ? { pergunta: limpo((t as TurnoConversa).pergunta, MAX_TEXTO), resposta: limpo((t as TurnoConversa).resposta, MAX_TEXTO) } : null))
    .filter((t): t is TurnoConversa => !!t && !!t.pergunta)
    .slice(-MAX_TURNOS);
  if (!turnos.length) return vazio;
  return {
    linhas: turnos.flatMap((t) => [`Cliente: ${t.pergunta}`, ...(t.resposta ? [`Copiloto: ${t.resposta}`] : [])]),
    perguntas: turnos.map((t) => t.pergunta),
  };
}
