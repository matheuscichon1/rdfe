import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { rejectUnlessServiceRole } from './internal_auth.ts';

const req = (auth?: string) =>
  new Request('https://x/functions/v1/scrape-normatives', { method: 'POST', headers: auth ? { Authorization: auth } : {} });

Deno.test('regressão: função interna rejeita chamada sem token ou com anon key', () => {
  assertEquals(rejectUnlessServiceRole(req(), 'svc')?.status, 401);
  assertEquals(rejectUnlessServiceRole(req('Bearer anon'), 'svc')?.status, 401);
  assertEquals(rejectUnlessServiceRole(req('Bearer svc'), undefined)?.status, 401);
});

Deno.test('função interna aceita a service role key', () => {
  assertEquals(rejectUnlessServiceRole(req('Bearer svc'), 'svc'), null);
});
