/* Acesso ao chat antigo (script principal do index.html). Esta camada só
   mexe nos IDs e botões que ele já expõe; nenhuma regra fiscal mora aqui. */
export const $ = <T extends Element = HTMLElement>(s: string, el: ParentNode = document) => el.querySelector<T>(s);
export const $$ = <T extends Element = HTMLElement>(s: string, el: ParentNode = document) => Array.from(el.querySelectorAll<T>(s));

declare global {
  interface Window {
    rotaDoTexto?: (t: string) => string;
    startNewConsulta?: () => void;
    reopenHistoryItem?: (id: string) => void;
    __historicoUltimo?: { vazio: string; linhas: import('./Historico').LinhaHistorico[] };
    deleteHistoryEntry?: (id: string) => void;
    cavokHistorico?: { publicar: (e: { vazio: string; linhas: import('./Historico').LinhaHistorico[] }) => void };
  }
}

export const entrada = () => $<HTMLTextAreaElement>('#jsonPayloadInput')!;
export const feed = () => $('#conversationFeed')!;

export function aviso(texto: string, tipo = 'info') {
  window.KMM?.toast?.(texto, { tipo });
}

export function focarEntrada() {
  const e = entrada();
  e.focus();
  e.setSelectionRange(e.value.length, e.value.length);
  e.scrollIntoView({ block: 'nearest' });
}

/** Põe um texto no campo como se a pessoa tivesse digitado. */
export function preencher(texto: string) {
  const e = entrada();
  e.value = texto;
  e.dispatchEvent(new Event('input', { bubbles: true }));
}

export function enviar(texto: string) {
  preencher(texto);
  $<HTMLButtonElement>('#validateBtn')?.click();
}
