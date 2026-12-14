/* Batida de presença (migration 024): enquanto a página está aberta e visível,
   avisa o banco a cada minuto que a pessoa logada está usando o KMM Sys.
   O dashboard de uso (admin.html, só admin) conta como online quem bateu nos
   últimos 5 minutos. Só vai o id da própria pessoa e o nome da página; nada
   do que ela digita sai daqui. Usa o sbClient da página que carrega o script. */
(function () {
  const script = document.currentScript;
  const pagina = (script && script.getAttribute('data-pagina')) || 'revisor';
  const INTERVALO = 60 * 1000;
  let ultimo = 0;

  function cliente() {
    try { return typeof sbClient !== 'undefined' ? sbClient : null; } catch (_) { return null; }
  }

  async function bater(forcar) {
    const sb = cliente();
    if (!sb || document.visibilityState !== 'visible') return;
    if (!forcar && Date.now() - ultimo < INTERVALO - 5000) return;
    try {
      const { data } = await sb.auth.getSession();
      if (!data || !data.session) return;
      ultimo = Date.now();
      await sb.rpc('registrar_presenca', { p_pagina: pagina });
    } catch (_) { /* sem a migration 024 ou sem rede: o dashboard só não mostra online */ }
  }

  setInterval(() => bater(false), INTERVALO);
  document.addEventListener('visibilitychange', () => bater(false));
  const sb = cliente();
  if (sb) sb.auth.onAuthStateChange((evento) => { if (evento === 'SIGNED_IN') setTimeout(() => bater(true), 0); });
  setTimeout(() => bater(true), 1500);
})();
