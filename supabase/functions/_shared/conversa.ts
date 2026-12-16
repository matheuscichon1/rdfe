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

const limpo = (v: unknown, max: number) => (typeof v === 'string' ? mascararSensiveis(v.replace(/\s+/g, ' ').trim().slice(0, max)) : '');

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

/** Máscara LGPD: CNPJ, CPF e chave de acesso nunca saem por extenso. */
export function mascararSensiveis(t: string): string {
  return t
    .replace(/\b\d{44}\b/g, (m) => `chave final ...${m.slice(-4)}`)
    .replace(/\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/g, 'CNPJ **.***.***/****-**')
    .replace(/\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g, 'CPF ***.***.***-**');
}

/** Controle de sessão que entra no prompt: turno atual e circuit breaker
 *  (6 turnos, ou 3 perguntas de triagem sem fechar a causa). */
export function linhaDeTurno(linhas: string[]): string {
  const turno = linhas.filter((l) => l.startsWith('Cliente:')).length + 1;
  const triagens = linhas.filter((l) => l.startsWith('Copiloto:') && l.includes(' Pergunta:')).length;
  // A conversa livre não tem limite de turnos (a janela guarda os últimos);
  // só uma sequência de 3 triagens sem fechar a causa vira resumo técnico.
  const estourou = triagens >= 3;
  return `TURNO ATUAL: ${turno} de ${MAX_TURNOS}.${estourou ? ' LIMITE ATINGIDO: não faça nova pergunta; use o cenário "resumo" agora.' : ''}`;
}

/** Resumo dos campos do JSON que o cliente colou junto da pergunta (a tela
 *  monta; aqui só limpa, mascara e limita). Entra na conversa como contexto. */
export function lerContextoJson(bruto: unknown): string[] {
  const t = limpo(bruto, 1500);
  return t ? [`JSON enviado pelo cliente (campos principais): ${t}`] : [];
}
