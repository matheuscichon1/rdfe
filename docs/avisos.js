/* Avisos do KMM Sys: notificações por toast e alertas em popup.
   Compartilhado pelo revisor (index.html), pelo Painel (admin.html) e pela
   tela de login (entrar.html). Substitui o alert() e o confirm() do navegador.

   KMM.toast('Consulta apagada', { tipo: 'ok', acao: { rotulo: 'Desfazer', fazer } })
   await KMM.confirmar({ titulo, texto, confirmar: 'Apagar', perigo: true })  -> true/false
   await KMM.alertar({ titulo, texto, tipo: 'erro' })                          -> quando fechar */
(function () {
  const KMM = (window.KMM = window.KMM || {});
  const ICONES = {
    ok: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
    erro: '<path d="M12 8v5"/><path d="M12 16.5h.01"/><circle cx="12" cy="12" r="9"/>',
    alerta: '<path d="M12 4 2.8 19.5h18.4z"/><path d="M12 10v4"/><path d="M12 17h.01"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><path d="M12 8h.01"/>'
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
    x.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 18 18 6M6 6l12 12"/></svg>';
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
})();
