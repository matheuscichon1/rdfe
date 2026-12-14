/* Avisos do KMM Sys: notificações por toast e alertas em popup.
   Compartilhado pelo revisor (index.html), pelo Painel (admin.html) e pela
   tela de login (entrar.html). Substitui o alert() e o confirm() do navegador.

   KMM.toast('Consulta apagada', { tipo: 'ok', acao: { rotulo: 'Desfazer', fazer } })
   await KMM.confirmar({ titulo, texto, confirmar: 'Apagar', perigo: true })  -> true/false
   await KMM.alertar({ titulo, texto, tipo: 'erro' })                          -> quando fechar */
(function () {
  const KMM = (window.KMM = window.KMM || {});
  // Ícones no padrão Lucide (ISC): traço 2, cantos arredondados.
  const ICONES = {
    ok: '<circle cx="12" cy="12" r="10"/><path d="m16 9-5.5 5.5L8 12"/>',
    erro: '<circle cx="12" cy="12" r="10"/><path d="M12 8v4"/><path d="M12 16h.01"/>',
    alerta: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
    info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>'
  };
  const icone = (tipo) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONES[tipo] || ICONES.info}</svg>`;
  const reduz = () => window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ---------- Toasts ----------
  let pilha = null;
  function pilhaToasts() {
    if (pilha && pilha.isConnected) return pilha;
    pilha = document.createElement('div');
    pilha.className = 'toasts';
    pilha.setAttribute('role', 'region');
    pilha.setAttribute('aria-label', 'Notificações');
    document.body.appendChild(pilha);
    return pilha;
  }

  function fecharToast(el) {
    if (!el || el.dataset.fechando) return;
    el.dataset.fechando = '1';
    clearTimeout(el._timer);
    el.classList.add('saindo');
    setTimeout(() => el.remove(), reduz() ? 0 : 180);
  }

  KMM.toast = function toast(texto, opcoes = {}) {
    const tipo = opcoes.tipo || 'info';
    const el = document.createElement('div');
    el.className = `toast toast-${tipo}`;
    el.setAttribute('role', tipo === 'erro' ? 'alert' : 'status');
    el.innerHTML = `<span class="toast-icone">${icone(tipo)}</span><span class="toast-texto"></span>`;
    el.querySelector('.toast-texto').textContent = texto;
    if (opcoes.acao) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'toast-acao';
      b.textContent = opcoes.acao.rotulo;
      b.addEventListener('click', () => { fecharToast(el); opcoes.acao.fazer(); });
      el.appendChild(b);
    }
    const x = document.createElement('button');
    x.type = 'button';
    x.className = 'toast-fechar';
    x.setAttribute('aria-label', 'Fechar notificação');
    x.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';
    x.addEventListener('click', () => fecharToast(el));
    el.appendChild(x);
    const p = pilhaToasts();
    p.appendChild(el);
    // No máximo 4 na tela: os mais antigos saem.
    while (p.children.length > 4) fecharToast(p.firstElementChild) || p.firstElementChild.remove();
    const duracao = opcoes.duracao ?? (tipo === 'erro' ? 7000 : opcoes.acao ? 6000 : 3500);
    const agendar = () => { if (duracao > 0) el._timer = setTimeout(() => fecharToast(el), duracao); };
    // Parar o tempo enquanto o mouse ou o foco estão no toast.
    el.addEventListener('mouseenter', () => clearTimeout(el._timer));
    el.addEventListener('mouseleave', agendar);
    el.addEventListener('focusin', () => clearTimeout(el._timer));
    agendar();
    return { fechar: () => fecharToast(el) };
  };

  // ---------- Popups (alerta e confirmação) ----------
  function popup({ titulo, texto, tipo = 'info', confirmar = 'Entendi', cancelar = null, perigo = false }) {
    return new Promise((resolve) => {
      const anterior = document.activeElement;
      const veu = document.createElement('div');
      veu.className = 'popup-veu';
      const caixa = document.createElement('div');
      caixa.className = `popup popup-${tipo}`;
      caixa.setAttribute('role', cancelar ? 'alertdialog' : 'dialog');
      caixa.setAttribute('aria-modal', 'true');
      const id = `popup-${Date.now()}`;
      caixa.setAttribute('aria-labelledby', `${id}-t`);
      caixa.setAttribute('aria-describedby', `${id}-d`);
      caixa.innerHTML = `
        <span class="popup-icone">${icone(tipo)}</span>
        <h2 id="${id}-t"></h2>
        <p id="${id}-d"></p>
        <div class="popup-acoes"></div>`;
      caixa.querySelector('h2').textContent = titulo || '';
      caixa.querySelector('p').textContent = texto || '';
      const acoes = caixa.querySelector('.popup-acoes');
      let fechado = false;
      const fechar = (valor) => {
        if (fechado) return;
        fechado = true;
        document.removeEventListener('keydown', teclas, true);
        veu.classList.add('saindo');
        setTimeout(() => veu.remove(), reduz() ? 0 : 150);
        if (anterior && anterior.focus && anterior.isConnected) anterior.focus();
        resolve(valor);
      };
      if (cancelar) {
        const c = document.createElement('button');
        c.type = 'button';
        c.className = 'btn';
        c.textContent = cancelar;
        c.addEventListener('click', () => fechar(false));
        acoes.appendChild(c);
      }
      const ok = document.createElement('button');
      ok.type = 'button';
      ok.className = `btn ${perigo ? 'btn-perigo' : 'btn-primario'}`;
      ok.textContent = confirmar;
      ok.addEventListener('click', () => fechar(true));
      acoes.appendChild(ok);
      veu.addEventListener('mousedown', (e) => { if (e.target === veu) fechar(false); });
      function teclas(e) {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); fechar(false); return; }
        if (e.key !== 'Tab') return;
        // Mantém o foco dentro do popup.
        const focaveis = Array.from(caixa.querySelectorAll('button'));
        const i = focaveis.indexOf(document.activeElement);
        e.preventDefault();
        focaveis[(i + (e.shiftKey ? -1 : 1) + focaveis.length) % focaveis.length].focus();
      }
      document.addEventListener('keydown', teclas, true);
      veu.appendChild(caixa);
      document.body.appendChild(veu);
      // Numa ação perigosa o foco começa no "Cancelar".
      (perigo && cancelar ? acoes.firstElementChild : ok).focus();
    });
  }

  KMM.alertar = (o) => popup({ confirmar: 'Entendi', ...o });
  KMM.confirmar = (o) => popup({ tipo: o.perigo ? 'alerta' : 'info', cancelar: 'Cancelar', confirmar: 'Confirmar', ...o });

  // ---------- Dicas dos botões de ícone ----------
  // Todo botão só de ícone ganha uma dica real (não o title do navegador), no
  // hover e no foco por teclado. O texto vem de data-dica ou do aria-label, que
  // é lido na hora: botões que trocam de rótulo (ex.: recolher/expandir) acompanham.
  // data-atalho="K" acrescenta o atalho: ⌘K no Mac, Ctrl K nos outros sistemas.
  const MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || '');
  KMM.atalho = (tecla) => (MAC ? `⌘${tecla}` : `Ctrl ${tecla}`);
  const ALVO = '[data-dica], .btn-icone[aria-label], .feed-fim[aria-label], .toast-fechar[aria-label]';
  let dica = null, dono = null, timer = 0, quente = 0;
  function caixaDica() {
    if (dica && dica.isConnected) return dica;
    dica = document.createElement('div');
    dica.id = 'kmm-dica';
    dica.className = 'dica';
    dica.setAttribute('role', 'tooltip');
    dica.hidden = true;
    document.body.appendChild(dica);
    return dica;
  }
  function mostrar(el) {
    const texto = el.getAttribute('data-dica') || el.getAttribute('aria-label');
    if (!texto) return;
    const d = caixaDica();
    d.textContent = texto;
    const tecla = el.getAttribute('data-atalho');
    if (tecla) {
      const k = document.createElement('kbd');
      k.textContent = KMM.atalho(tecla);
      d.appendChild(k);
    }
    d.hidden = false;
    dono = el;
    el.setAttribute('aria-describedby', 'kmm-dica');
    const r = el.getBoundingClientRect();
    const w = d.offsetWidth, h = d.offsetHeight, m = 8;
    // Na barra lateral a dica sai à direita; no resto, acima (ou abaixo, sem espaço).
    let x, y;
    if (el.closest('.trilho') && r.right + w + m < innerWidth && innerWidth >= 900) {
      x = r.right + m; y = r.top + (r.height - h) / 2;
    } else {
      x = r.left + (r.width - w) / 2;
      y = r.top - h - m;
      if (y < m) y = r.bottom + m;
    }
    x = Math.max(m, Math.min(x, innerWidth - w - m));
    y = Math.max(m, Math.min(y, innerHeight - h - m));
    d.style.left = `${Math.round(x)}px`;
    d.style.top = `${Math.round(y)}px`;
    quente = Date.now();
  }
  function esconder() {
    clearTimeout(timer);
    if (dono) { dono.removeAttribute('aria-describedby'); quente = Date.now(); }
    dono = null;
    if (dica) dica.hidden = true;
  }
  function agendar(el) {
    clearTimeout(timer);
    // Depois de uma dica aberta há pouco, a próxima aparece sem espera.
    const espera = Date.now() - quente < 400 ? 0 : 450;
    timer = setTimeout(() => { if (el.isConnected && !el.disabled) mostrar(el); }, espera);
  }
  document.addEventListener('pointerover', (e) => {
    if (e.pointerType === 'touch') return;
    const el = e.target.closest && e.target.closest(ALVO);
    if (!el || el === dono) return;
    esconder();
    agendar(el);
  });
  document.addEventListener('pointerout', (e) => {
    const el = e.target.closest && e.target.closest(ALVO);
    if (el && !el.contains(e.relatedTarget)) esconder();
  });
  document.addEventListener('focusin', (e) => {
    const el = e.target.closest && e.target.closest(ALVO);
    if (!el) return;
    let visivel = true;
    try { visivel = el.matches(':focus-visible'); } catch (_) {}
    if (visivel) { esconder(); mostrar(el); }
  });
  document.addEventListener('focusout', esconder);
  document.addEventListener('pointerdown', esconder, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && dono) esconder(); });
  addEventListener('scroll', esconder, true);
  addEventListener('resize', esconder);
  // Atalhos escritos na tela (<kbd data-atalho-tecla="K">) seguem o sistema.
  const ajustarKbd = () => document.querySelectorAll('kbd[data-atalho-tecla]').forEach((k) => { k.textContent = KMM.atalho(k.dataset.atalhoTecla); });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ajustarKbd);
  else ajustarKbd();
})();
