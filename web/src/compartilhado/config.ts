import { createClient, type SupabaseClient } from '@supabase/supabase-js';

// Backend de produção. A anon key é pública por design: o acesso aos dados
// é controlado por RLS e pelas checagens da api-v1.
type Config = {
  supabaseUrl: string;
  supabaseAnonKey: string;
  logoUrlClaro?: string;
  logoUrlEscuro?: string;
};

const PADRAO: Config = {
  supabaseUrl: 'https://okgkebsridvnkyhewijk.supabase.co',
  supabaseAnonKey:
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im9rZ2tlYnNyaWR2bmt5aGV3aWprIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY4OTU3NjYsImV4cCI6MjExMjQ3MTc2Nn0.BUNA7HtRWcWzcElj80htywSE4uYsjcZw-BGhin3OMx8',
};

declare global {
  interface Window {
    CAVOK_CONFIG?: Partial<Config>;
    KMM?: { cookies?: { permitePreferencias(): boolean; abrir(): void }; toast?: (t: string, o?: { tipo?: string }) => void };
  }
}

export const CONFIG: Config = { ...PADRAO, ...(window.CAVOK_CONFIG ?? {}) };

let cliente: SupabaseClient | null = null;
export function supabase(): SupabaseClient | null {
  if (!cliente && CONFIG.supabaseUrl && CONFIG.supabaseAnonKey) {
    cliente = createClient(CONFIG.supabaseUrl, CONFIG.supabaseAnonKey);
  }
  return cliente;
}
