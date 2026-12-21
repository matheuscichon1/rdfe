import { useEffect, useState } from 'react';
import type { Session, SupabaseClient } from '@supabase/supabase-js';

export type Papel = 'leitor' | 'revisor' | 'admin';
export type EstadoSessao =
  | { status: 'carregando' }
  | { status: 'fora' }
  | { status: 'dentro'; sessao: Session; email: string; papel: Papel };

async function lerPapel(sb: SupabaseClient, sessao: Session): Promise<Papel> {
  try {
    const { data } = await sb.from('user_roles').select('role').eq('user_id', sessao.user.id).maybeSingle();
    const r = data?.role;
    return r === 'admin' || r === 'revisor' ? r : 'leitor';
  } catch {
    return 'leitor';
  }
}

/** Acompanha a sessão do Supabase e o papel da pessoa (user_roles). */
export function useSessao(sb: SupabaseClient | null): EstadoSessao {
  const [estado, setEstado] = useState<EstadoSessao>({ status: sb ? 'carregando' : 'fora' });
  useEffect(() => {
    if (!sb) return;
    let ultimo: string | null | undefined;
    let vivo = true;
    const aplicar = async (s: Session | null) => {
      const id = s?.access_token ?? null;
      if (id === ultimo) return;
      ultimo = id;
      if (!s) { if (vivo) setEstado({ status: 'fora' }); return; }
      const papel = await lerPapel(sb, s);
      if (vivo && ultimo === id) setEstado({ status: 'dentro', sessao: s, email: s.user.email ?? '', papel });
    };
    const { data: sub } = sb.auth.onAuthStateChange((_e, s) => { setTimeout(() => aplicar(s), 0); });
    sb.auth.getSession().then(({ data }) => aplicar(data.session));
    return () => { vivo = false; sub.subscription.unsubscribe(); };
  }, [sb]);
  return estado;
}
