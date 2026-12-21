import { useEffect } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';

/* Batida de presença (migration 024), como presenca.js: enquanto a página
   está visível, avisa o banco a cada minuto. Só vai o nome da página. */
export function usePresenca(sb: SupabaseClient | null, logado: boolean, pagina: string) {
  useEffect(() => {
    if (!sb || !logado) return;
    let ultimo = 0;
    const bater = (forcar: boolean) => {
      if (document.visibilityState !== 'visible') return;
      if (!forcar && Date.now() - ultimo < 55000) return;
      ultimo = Date.now();
      sb.rpc('registrar_presenca', { p_pagina: pagina }).then(undefined, () => {});
    };
    bater(true);
    const t = setInterval(() => bater(false), 60000);
    const vis = () => bater(false);
    document.addEventListener('visibilitychange', vis);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', vis); };
  }, [sb, logado, pagina]);
}
