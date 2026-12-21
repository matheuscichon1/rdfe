/* Aviso de cookies do KMM Tecnologia (LGPD).
   Carregado por todas as páginas. Guarda a escolha da pessoa em
   localStorage 'kmm.cookies.v1' = { preferencias: boolean, em: ISO }.
   - Essenciais (login, sessão, histórico local): sempre ativos, sem consentimento.
   - Preferências (tema claro/escuro): só são gravadas se a pessoa aceitar.
   API: KMM.cookies.permitePreferencias(), KMM.cookies.abrir() (reabrir o aviso). */
(function () {
  const KMM = (window.KMM = window.KMM || {});
  const CHAVE = 'kmm.cookies.v1';
  const ler = () => { try { return JSON.parse(localStorage.getItem(CHAVE) || 'null'); } catch (_) { return null; } };
  const gravar = (preferencias) => {
    try { localStorage.setItem(CHAVE, JSON.stringify({ preferencias, em: new Date().toISOString() })); } catch (_) {}
    if (!preferencias) { try { localStorage.removeItem('cavok.tema'); } catch (_) {} }
  };
  KMM.cookies = {
    permitePreferencias: () => { const c = ler(); return !!(c && c.preferencias); },
    abrir: () => montar(true),
  };

  const CSS = `
  .kmm-ck{position:fixed;left:16px;right:16px;bottom:16px;z-index:2147483000;max-width:560px;margin:0 auto 0 0;
    background:#fff;color:#2a2d45;border:1px solid #e3e4f0;border-radius:18px;padding:18px;box-shadow:0 18px 44px -18px rgba(60,64,110,.28);animation:kmm-ck-in .5s cubic-bezier(.22,1.2,.36,1) both;
    font:14px/1.5 Inter,system-ui,-apple-system,Segoe UI,sans-serif;box-shadow:0 8px 28px rgba(15,23,42,.18)}
  html[data-tema="escuro"] .kmm-ck{background:#1d1f29;color:#e8e9f3;border-color:#30334a}@keyframes kmm-ck-in{from{opacity:0;transform:translateY(12px) scale(.97)}}@media (prefers-reduced-motion:reduce){.kmm-ck{animation:none}}
  .kmm-ck h2{margin:0 0 6px;font-size:15px;font-weight:600}
  .kmm-ck p{margin:0 0 12px;color:inherit;opacity:.85}
  .kmm-ck a{color:#3b4fc4;text-decoration:underline;text-underline-offset:2px}
  html[data-tema="escuro"] .kmm-ck a{color:#8fa0ff}
  .kmm-ck-acoes{display:flex;gap:8px;flex-wrap:wrap}
  .kmm-ck button{font:inherit;font-weight:500;min-height:36px;padding:0 14px;border-radius:6px;cursor:pointer;
    border:1px solid #d6d8ea;background:transparent;color:inherit;border-radius:999px}
  .kmm-ck button.kmm-ck-ok{background:#6b7cf0;border-color:#6b7cf0;color:#fff}
  .kmm-ck button:focus-visible,.kmm-ck a:focus-visible{outline:2px solid #3b4fc4;outline-offset:2px}
  @media (max-width:520px){
    .kmm-ck{left:8px;right:8px;bottom:8px;padding:12px;font-size:13px;line-height:1.4}
    .kmm-ck h2{font-size:14px;margin-bottom:4px}
    .kmm-ck p{margin-bottom:10px}
    .kmm-ck .kmm-ck-longo{display:none}
    .kmm-ck-acoes{flex-wrap:nowrap}
    .kmm-ck button{flex:1 1 0;min-height:40px;padding:0 8px}
  }`;

  function montar(forcar) {
    if (document.getElementById('kmmCk')) return;
    if (!forcar && ler()) return;
    if (!document.getElementById('kmmCkCss')) {
      const s = document.createElement('style'); s.id = 'kmmCkCss'; s.textContent = CSS; document.head.appendChild(s);
    }

    const el = document.createElement('div');
    el.id = 'kmmCk'; el.className = 'kmm-ck'; el.setAttribute('role', 'dialog');
    el.setAttribute('aria-labelledby', 'kmmCkT'); el.setAttribute('aria-live', 'polite');
    el.innerHTML = `<h2 id="kmmCkT">Cookies e armazenamento no navegador</h2>
      <p>Usamos o navegador para manter você conectado e guardar o histórico (essenciais).<span class="kmm-ck-longo"> Com a sua permissão, também lembramos o tema claro ou escuro. Não usamos cookies de publicidade nem de rastreamento.</span>
      Veja a <a href="cookies.html">Política de cookies</a> e os <a href="termos.html">Termos de uso</a>.</p>
      <div class="kmm-ck-acoes">
        <button type="button" class="kmm-ck-ok" data-r="sim">Aceitar</button>
        <button type="button" data-r="nao">Somente essenciais</button>
      </div>`;
    el.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-r]'); if (!b) return;
      gravar(b.dataset.r === 'sim'); el.remove();
      if (b.dataset.r === 'sim') { try { const t = document.documentElement.getAttribute('data-tema'); if (t) localStorage.setItem('cavok.tema', t); } catch (_) {} }
    });
    document.body.appendChild(el);
  }
  const iniciar = () => montar(false);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar); else iniciar();
  document.addEventListener('click', (e) => { if (e.target.closest('[data-abrir-cookies]')) { e.preventDefault(); montar(true); } });
})();
