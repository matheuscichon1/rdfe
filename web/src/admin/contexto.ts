import { createContext, useContext } from 'react';
import type { Session, SupabaseClient } from '@supabase/supabase-js';

export type Painel = {
  sb: SupabaseClient;
  sessao: Session;
  email: string;
  ehAdmin: boolean;
  dias: number;
};

export const PainelCtx = createContext<Painel | null>(null);

export function usePainel(): Painel {
  const p = useContext(PainelCtx);
  if (!p) throw new Error('usePainel fora do Painel');
  return p;
}

export const PAPEIS: Record<string, string> = { leitor: 'Leitor', revisor: 'Revisor', admin: 'Admin' };
