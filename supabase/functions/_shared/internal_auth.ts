// Guard for internal-only Edge Functions (scrape-normatives, sync-focus-docs).
//
// They are deployed with verify_jwt = false and run with the service role, so
// without this check anyone on the internet could trigger a scrape/sync run.
// Only callers holding the service role key (api-v1's /v1/scrape/run, after
// its own revisor/admin check, or a scheduler configured with the key) pass.

function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const x = enc.encode(a);
  const y = enc.encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

/** Returns a 401 Response when the request lacks the service role key, else null. */
export function rejectUnlessServiceRole(req: Request, serviceRoleKey: string | undefined): Response | null {
  const auth = req.headers.get('Authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice('Bearer '.length).trim() : '';
  if (serviceRoleKey && token && timingSafeEqual(token, serviceRoleKey)) return null;
  return new Response(JSON.stringify({ error: 'Função interna: requer a service role key.' }), {
    status: 401,
    headers: { 'Content-Type': 'application/json' },
  });
}
