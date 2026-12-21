import { $, aviso, focarEntrada, preencher } from './dom';

const raiz = document.documentElement;
export const temaAtual = () => raiz.getAttribute('data-tema') || 'claro';

export function alternarTema() {
  const t = temaAtual() === 'escuro' ? 'claro' : 'escuro';
  const aplicar = () => { raiz.setAttribute('data-tema', t); raiz.setAttribute('data-theme', t === 'escuro' ? 'dark' : 'light'); };
  // Com View Transitions a troca de tema vira um corte suave da página toda.
  if (document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) document.startViewTransition(aplicar);
  else aplicar();
  try { if (window.KMM?.cookies?.permitePreferencias()) localStorage.setItem('cavok.tema', t); } catch { /* sem armazenamento */ }
  aviso(t === 'escuro' ? 'Tema escuro' : 'Tema claro');
}

function abrirBase(aba: string) {
  const drawer = $('#scraperDrawer');
  if (drawer && drawer.getAttribute('aria-hidden') !== 'false') $('#openScraperBtn')?.click();
  const tab = $(`.drawer-tab-btn[data-tab="${aba}"]`);
  if (tab && !tab.classList.contains('hidden')) tab.click();
}

export type Acao = { rotulo: string | (() => string); fazer: () => void; visivel?: () => boolean };

// Trilho, paleta e #ir= usam as mesmas ações.
export const ACOES: Record<string, Acao> = {
  chat: { rotulo: 'Chat: colar retorno, JSON ou perguntar às normas', fazer: focarEntrada },
  // Links antigos (#ir=validar, #ir=perguntar) levam ao mesmo chat.
  validar: { rotulo: 'Chat', fazer: focarEntrada, visivel: () => false },
  perguntar: { rotulo: 'Chat', fazer: focarEntrada, visivel: () => false },
  nts: { rotulo: 'Notas Técnicas', fazer: () => abrirBase('nts') },
  reforma: { rotulo: 'Reforma tributária', fazer: () => abrirBase('reforma') },
  regras: { rotulo: 'Regras da base normativa', fazer: () => abrirBase('rules') },
  historico: { rotulo: 'Conversas anteriores', fazer: () => $('#historyBtn')?.click() },
  painel: {
    rotulo: 'Painel da equipe',
    fazer: () => { window.location.href = 'admin.html'; },
    visivel: () => !$('#trilho [data-acao="painel"]')?.classList.contains('hidden'),
  },
  ensinar: { rotulo: 'Ensinar norma', fazer: () => abrirBase('ingest') },
  nova: {
    rotulo: 'Nova conversa (limpar a tela)',
    fazer: () => {
      if (typeof window.startNewConsulta === 'function') return window.startNewConsulta();
      preencher('');
      focarEntrada();
    },
  },
  tema: { rotulo: () => (temaAtual() === 'escuro' ? 'Usar tema claro' : 'Usar tema escuro'), fazer: alternarTema },
  entrar: { rotulo: () => $('#authBtn')?.textContent?.trim() || 'Entrar', fazer: () => $('#authBtn')?.click() },
};

export const rotuloDe = (a: Acao) => (typeof a.rotulo === 'function' ? a.rotulo() : a.rotulo);
