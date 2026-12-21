import { useCallback, useEffect, useRef, useState } from 'react';

export type Carga<T> =
  | { status: 'carregando'; dado?: T }
  | { status: 'ok'; dado: T }
  | { status: 'erro'; erro: string; dado?: T };

/**
 * Busca dados de fora (Supabase, api-v1) e descarta respostas antigas: se as
 * dependências mudam antes da resposta chegar, o resultado velho é ignorado.
 */
export function useCarregar<T>(carregar: () => Promise<T>, deps: unknown[]) {
  const [carga, setCarga] = useState<Carga<T>>({ status: 'carregando' });
  const seq = useRef(0);
  const fn = useRef(carregar);
  fn.current = carregar;

  const recarregar = useCallback(() => {
    const meu = ++seq.current;
    setCarga((c) => ({ status: 'carregando', dado: c.dado }));
    fn.current().then(
      (dado) => { if (meu === seq.current) setCarga({ status: 'ok', dado }); },
      (e: unknown) => {
        if (meu === seq.current) setCarga((c) => ({ status: 'erro', erro: e instanceof Error ? e.message : String(e), dado: c.dado }));
      },
    );
  }, []);

  // Sincroniza com o backend sempre que os filtros mudam.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(recarregar, deps);
  return { carga, recarregar };
}

/** Converte { data, error } do Supabase em valor ou exceção. */
export async function ou<T>(p: PromiseLike<{ data: T; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await p;
  if (error) throw new Error(error.message);
  return data;
}
