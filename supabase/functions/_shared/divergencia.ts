/** Avisa quando a mensagem que a pessoa digitou não parece ser a do código.
 *
 * Quem escreve "Rejeição 482: CNPJ do emitente inválido" pode ter errado o
 * número, ou a base pode descrever o código de outro jeito. Nos dois casos a
 * resposta seria sobre outro erro, então o app mostra o aviso e pede para
 * conferir. Só compara quando há texto descritivo além do código. */

export interface Divergencia {
  codigo: string;
  mensagem_base: string;
  mensagem_digitada: string;
}

const PARADAS = new Set([
  'para', 'com', 'que', 'uma', 'uns', 'umas', 'por', 'dos', 'das', 'nos', 'nas', 'nao', 'sem',
  'sobre', 'deve', 'ser', 'est', 'foi', 'tem', 'como', 'qual', 'quando', 'ate', 'entre', 'mais',
  'rejeicao', 'erro', 'codigo', 'cstat', 'xmotivo', 'documento', 'nota', 'fiscal',
]);

function palavras(texto: string): string[] {
  return texto
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((p) => p.length >= 4 && !PARADAS.has(p) && !/^\d+$/.test(p));
}

/** A parte da pergunta que descreve o erro, sem a palavra "rejeição" e o número. */
export function mensagemDigitada(pergunta: string, codigo: string): string {
  const i = pergunta.indexOf(codigo);
  if (i < 0) return '';
  const depois = pergunta.slice(i + codigo.length).replace(/^[\s:\-–—.,]+/, '').trim();
  return depois.slice(0, 200);
}

export function detectarDivergencia(
  pergunta: string,
  codigo: string,
  mensagemBase: string | null | undefined,
): Divergencia | null {
  const base = String(mensagemBase || '').trim();
  if (!base) return null;
  const digitada = mensagemDigitada(pergunta, codigo);
  const dig = [...new Set(palavras(digitada))];
  // Pouco texto (ex.: só "Rejeição 539" ou uma pergunta sobre o código): não compara.
  if (dig.length < 2) return null;
  const alvo = palavras(base);
  if (!alvo.length) return null;
  // Casa por prefixo de 5 letras: "duplicidade" e "duplicada" contam como iguais.
  const raiz = (p: string) => p.slice(0, 5);
  const raizesBase = new Set(alvo.map(raiz));
  const casadas = dig.filter((p) => raizesBase.has(raiz(p))).length;
  if (casadas / dig.length > 0.5) return null;
  return { codigo, mensagem_base: base.slice(0, 220), mensagem_digitada: digitada.slice(0, 200) };
}
