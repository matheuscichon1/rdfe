// End-to-end test of api-v1 against a LOCAL Supabase stack (never production:
// it creates users, and legal_sources rows cannot be deleted).
//
//   supabase start && supabase functions serve
//   eval "$(supabase status -o env --override-name api.url=SUPABASE_URL \
//     --override-name auth.anon_key=SUPABASE_ANON_KEY \
//     --override-name auth.service_role_key=SUPABASE_SERVICE_ROLE_KEY)"
//   deno test -A supabase/tests/api_v1.integration.test.ts
import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';

const URL_ = Deno.env.get('SUPABASE_URL') ?? 'http://127.0.0.1:54321';
const ANON = Deno.env.get('SUPABASE_ANON_KEY')!;
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
if (!ANON || !SERVICE) throw new Error('Set SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY (see header).');
if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(URL_)) {
  throw new Error(`Refusing to run against non-local SUPABASE_URL: ${URL_}`);
}

const API = `${URL_}/functions/v1/api-v1/v1`;
const RUN = crypto.randomUUID().slice(0, 8);

type Res = { status: number; body: any };

async function call(method: string, url: string, token = ANON, body?: unknown): Promise<Res> {
  const resp = await fetch(url, {
    method,
    headers: { apikey: ANON, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await resp.text();
  let parsed: any = text;
  try { parsed = JSON.parse(text); } catch { /* keep text */ }
  return { status: resp.status, body: parsed };
}

async function service(method: string, path: string, body?: unknown, prefer?: string): Promise<Res> {
  const resp = await fetch(`${URL_}${path}`, {
    method,
    headers: {
      apikey: SERVICE,
      Authorization: `Bearer ${SERVICE}`,
      'Content-Type': 'application/json',
      ...(prefer ? { Prefer: prefer } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await resp.text();
  let parsed: any = text;
  try { parsed = JSON.parse(text); } catch { /* keep text */ }
  return { status: resp.status, body: parsed };
}

let userSeq = 0;
async function createUser(role: 'admin' | 'revisor' | 'leitor'): Promise<{ id: string; token: string }> {
  const email = `${role}-${RUN}-${++userSeq}@example.test`;
  const password = `pw-${RUN}-${role}`;
  const created = await service('POST', '/auth/v1/admin/users', { email, password, email_confirm: true });
  assertEquals(created.status, 200, JSON.stringify(created.body));
  const id = created.body.id;
  if (role !== 'leitor') {
    const r = await service('POST', '/rest/v1/user_roles', { user_id: id, role });
    assert(r.status < 300, JSON.stringify(r.body));
  }
  const login = await call('POST', `${URL_}/auth/v1/token?grant_type=password`, ANON, { email, password });
  assertEquals(login.status, 200, JSON.stringify(login.body));
  return { id, token: login.body.access_token };
}

Deno.test({
  name: 'api-v1 fluxo completo (ingest → revisão → LGPD → consulta pública)',
  sanitizeOps: false,
  sanitizeResources: false,
  fn: async (t) => {
    const admin = await createUser('admin');
    const revisor = await createUser('revisor');
    const leitor = await createUser('leitor');
    const marker = `ZZTESTE${RUN}`;
    let sourceId = '';
    let ruleId = '';
    let fieldLabel = '';

    await t.step('ingest exige revisor/admin', async () => {
      const payload = { titulo: 'x', texto_extraido: 'y' };
      assertEquals((await call('POST', `${API}/rules/ingest`, ANON, payload)).status, 403);
      assertEquals((await call('POST', `${API}/rules/ingest`, leitor.token, payload)).status, 403);
    });

    await t.step('revisor ingere fonte → regras pending_review', async () => {
      const r = await call('POST', `${API}/rules/ingest`, revisor.token, {
        titulo: `RICMS-SP teste ${marker}`,
        url: `https://www.fazenda.sp.gov.br/teste/${RUN}`,
        texto_extraido: `Rejeição 930: Código de Benefício Fiscal (cBenef) obrigatório. ${marker}`,
      });
      assertEquals(r.status, 201, JSON.stringify(r.body));
      sourceId = r.body.source_id;
      assert(r.body.rules.length >= 1);
      ruleId = r.body.rules[0].id;
      fieldLabel = r.body.rules[0].field_label;
      assertEquals(r.body.rules[0].status, 'pending_review');
    });

    await t.step('regra pendente: invisível ao anônimo, visível ao revisor', async () => {
      const anon = await call('GET', `${API}/rules?q=${marker}`);
      assertEquals(anon.status, 200);
      assertEquals(anon.body.total, 0);
      const rev = await call('GET', `${API}/rules?q=${marker}`, revisor.token);
      assertEquals(rev.body.total, 1, JSON.stringify(rev.body));
      assertEquals((await call('GET', `${API}/rules/${ruleId}/history`, leitor.token)).status, 403);
      assertEquals((await call('GET', `${API}/rules/${ruleId}/history`, revisor.token)).status, 200);
    });

    await t.step('aprovação exige revisor/admin', async () => {
      assertEquals((await call('POST', `${API}/rules/${ruleId}/approve`, leitor.token, {})).status, 403);
      const r = await call('POST', `${API}/rules/${ruleId}/approve`, revisor.token, {});
      assertEquals(r.status, 200, JSON.stringify(r.body));
      assertEquals(r.body.status, 'approved');
    });

    await t.step('aprovada mas fonte com PII pendente: /validate não expõe', async () => {
      const v = await call('GET', `${API}/validate?campo=${encodeURIComponent(fieldLabel)}`);
      assertEquals(v.status, 200);
      assert(!JSON.stringify(v.body).includes(sourceId), 'fonte pendente de PII vazou em /validate');
      assertEquals((await call('GET', `${API}/sources/${sourceId}`)).status === 200, false);
      assertEquals((await call('GET', `${API}/sources/${sourceId}`, revisor.token)).status, 200);
    });

    await t.step('mark_pii_clean só admin', async () => {
      const rpc = (token: string) =>
        call('POST', `${URL_}/rest/v1/rpc/mark_pii_clean`, token, { p_source_id: sourceId });
      assert((await rpc(revisor.token)).status >= 400, 'revisor não deveria marcar PII como clean');
      const ok = await rpc(admin.token);
      assert(ok.status < 300, JSON.stringify(ok.body));
    });

    await t.step('após PII clean: regra pública em /rules e /validate', async () => {
      const anon = await call('GET', `${API}/rules?q=${marker}`);
      assertEquals(anon.body.total, 1, JSON.stringify(anon.body));
      assertEquals((await call('GET', `${API}/sources/${sourceId}`)).status, 200);
      const v = await call('GET', `${API}/validate?campo=${encodeURIComponent(fieldLabel)}&uf=sp`);
      assertEquals(v.status, 200);
      assertEquals(v.body.found, true, JSON.stringify(v.body));
    });

    await t.step('histórico de regra aprovada é público; rotas admin restritas', async () => {
      assertEquals((await call('GET', `${API}/rules/${ruleId}/history`)).status, 200);
      for (const p of ['admin/metrics', 'admin/coverage-gaps', 'admin/parser-samples']) {
        assertEquals((await call('GET', `${API}/${p}`, leitor.token)).status, 403, p);
        const r = await call('GET', `${API}/${p}`, revisor.token);
        assertEquals(r.status, 200, `${p}: ${JSON.stringify(r.body)}`);
      }
    });

    await t.step('POST /validate + client-summary só para o autor ou revisor', async () => {
      const v = await call('POST', `${API}/validate`, leitor.token, {
        erro_sefaz: 'Rejeição 930: Código de Benefício Fiscal (cBenef) obrigatório',
        payload: { items: [{ cfop: '5102' }] },
        uf: 'SP',
      });
      assertEquals(v.status, 200, JSON.stringify(v.body));
      const id = v.body.validation_id;
      assert(id);
      const summary = (token: string) => call('POST', `${API}/validate/${id}/client-summary`, token, {});
      assertEquals((await summary(ANON)).status, 401);
      const other = await createUser('leitor');
      assertEquals((await summary(other.token)).status, 403);
      assertEquals((await summary(leitor.token)).status, 200);
      assertEquals((await summary(revisor.token)).status, 200);
    });

    await t.step('arquivo original: só via URL assinada, bucket não é público', async () => {
      const objectPath = `teste/${RUN}.txt`;
      const up = await fetch(`${URL_}/storage/v1/object/legal-sources/${objectPath}`, {
        method: 'POST',
        headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, 'Content-Type': 'text/plain' },
        body: `original ${marker}`,
      });
      assert(up.ok, await up.text());
      const upd = await service(
        'PATCH',
        `/rest/v1/legal_sources?id=eq.${sourceId}`,
        { arquivo_original_url: `${URL_}/storage/v1/object/legal-sources/${objectPath}` },
      );
      assert(upd.status < 300, JSON.stringify(upd.body));

      const pub = await fetch(`${URL_}/storage/v1/object/public/legal-sources/${objectPath}`);
      await pub.body?.cancel();
      assert(pub.status >= 400, `bucket público serviu o arquivo (${pub.status})`);

      const f = await call('GET', `${API}/sources/${sourceId}/file`);
      assertEquals(f.status, 200, JSON.stringify(f.body));
      const signedUrl = String(f.body.url).replace(/^https?:\/\/[^/]+/, URL_);
      const dl = await fetch(signedUrl);
      assertEquals(await dl.text(), `original ${marker}`);
    });

    await t.step('scrape: /scrape/run só revisor; function interna exige service key', async () => {
      assertEquals((await call('POST', `${API}/scrape/run`, leitor.token, {})).status, 403);
      const run = await call('POST', `${API}/scrape/run`, revisor.token, {});
      assertEquals(run.status, 200, JSON.stringify(run.body));
      const direct = await call('POST', `${URL_}/functions/v1/scrape-normatives`, ANON, {});
      assertEquals(direct.status, 401);
      const sync = await call('POST', `${URL_}/functions/v1/sync-focus-docs`, admin.token, {});
      assertEquals(sync.status, 401);
    });

    await t.step('LGPD: anonymize_incidental_pii redige CPF e e-mail', async () => {
      const ins = await service('POST', '/rest/v1/legal_sources', {
        url: `manual://teste/${RUN}/pii`,
        tipo_fonte: 'Legislações',
        titulo: `PII ${marker}`,
        texto_extraido: 'Contato: fulano@exemplo.com.br, CPF 123.456.789-09.',
        texto_hash: `pii-${RUN}`,
        coletado_por: 'teste',
      }, 'return=representation');
      assert(ins.status < 300, JSON.stringify(ins.body));
      const id = ins.body[0].id;
      const r = await call('POST', `${URL_}/rest/v1/rpc/anonymize_incidental_pii`, admin.token, { p_source_id: id });
      assert(r.status < 300, JSON.stringify(r.body));
      const after = await service('GET', `/rest/v1/legal_sources?id=eq.${id}&select=texto_extraido,pii_review_status`);
      const row = after.body[0];
      assertEquals(row.pii_review_status, 'anonymized');
      assert(!row.texto_extraido.includes('fulano@exemplo.com.br'), row.texto_extraido);
      assert(!row.texto_extraido.includes('123.456.789-09'), `CPF não foi anonimizado: ${row.texto_extraido}`);
    });

    await t.step('legal_sources é append-only (DELETE bloqueado)', async () => {
      const d = await service('DELETE', `/rest/v1/legal_sources?id=eq.${sourceId}`);
      assert(d.status >= 400, `DELETE deveria falhar, veio ${d.status}`);
    });
  },
});
