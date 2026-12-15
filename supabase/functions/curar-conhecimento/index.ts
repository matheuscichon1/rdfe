// Agente curador: processa fontes coletadas pelos raspadores que ainda não
// foram curadas (legal_sources sem entendimento), em lotes pequenos por causa
// do limite de tempo. Chamado pelo workflow depois do raspador.
//   POST /curar-conhecimento?limite=4   (service role)
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.120.0';
import { rejectUnlessServiceRole } from '../_shared/internal_auth.ts';
import { perguntarCompativelComFormato } from '../_shared/ia_client.ts';
import {
  curarItem, FORMATO_CURADOR, FORMATO_LEITURA, type ItemColeta, MAX_RODADAS, type PontasDoCurador,
} from '../_shared/curador.ts';

const ORCAMENTO_MS = 100_000;
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const denied = rejectUnlessServiceRole(req, serviceRoleKey);
  if (denied) return denied;
  const baseUrl = Deno.env.get('IA_API_URL');
  const apiKey = Deno.env.get('IA_API_KEY');
  const modelos = Deno.env.get('IA_MODELO');
  if (!baseUrl || !apiKey || !modelos) return json({ ok: false, error: 'IA não configurada (IA_API_URL, IA_API_KEY, IA_MODELO).' }, 500);

  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, serviceRoleKey);
  const limite = Math.min(6, Math.max(1, Number(new URL(req.url).searchParams.get('limite')) || 4));
  const inicio = Date.now();

  // Fontes vigentes ainda sem entendimento, as mais novas primeiro.
  const { data: curadas } = await supabase.from('entendimentos_curados').select('source_id').not('source_id', 'is', null);
  const jaFeitas = new Set((curadas || []).map((c: { source_id: string }) => c.source_id));
  const { data: fontes, error } = await supabase
    .from('legal_sources')
    .select('id, titulo, tipo_fonte, url, codigo_documento, texto_hash, texto_extraido, versao_anterior_id, uf')
    .eq('vigente', true)
    .order('created_at', { ascending: false })
    .limit(200);
  if (error) return json({ ok: false, error: error.message }, 500);
  const pendentes = (fontes || []).filter((f: { id: string }) => !jaFeitas.has(f.id)).slice(0, limite);

  const pontas: PontasDoCurador = {
    curador: async (prompt) => (await perguntarCompativelComFormato(baseUrl, apiKey, modelos, prompt, FORMATO_CURADOR)).resposta,
    leituraDoChat: async (item, replica) => {
      const prompt = `FONTE: ${item.tipoFonte} | ${item.metadados}\n\n${item.conteudo.slice(0, 8000)}${replica ? `\n\nRÉPLICA DO CURADOR: ${replica}` : ''}`;
      return (await perguntarCompativelComFormato(baseUrl, apiKey, modelos, prompt, FORMATO_LEITURA)).resposta?.leitura || '';
    },
  };

  const resumo = { processados: 0, publicados: 0, revisao: 0, descartados: 0, pendentes: Math.max(0, (fontes || []).filter((f: { id: string }) => !jaFeitas.has(f.id)).length - pendentes.length) };
  for (const f of pendentes as Array<Record<string, string | null>>) {
    if (Date.now() - inicio > ORCAMENTO_MS) { resumo.pendentes += 1; continue; }
    const item: ItemColeta = {
      statusNovidade: f.versao_anterior_id ? 'atualizacao_hash' : 'novo_documento',
      tipoFonte: String(f.tipo_fonte || ''),
      metadados: [f.codigo_documento, f.titulo, f.url, f.texto_hash ? `hash ${String(f.texto_hash).slice(0, 12)}` : ''].filter(Boolean).join(' | '),
      conteudo: String(f.texto_extraido || ''),
    };
    const { decisao, rodadas } = await curarItem(item, pontas, MAX_RODADAS);
    resumo.processados += 1;
    const ent = decisao.entendimento_consolidado;
    if (!ent) {
      // Descartado ou ignorado: registra a decisão para não reprocessar.
      if (decisao.status === 'descartado_escopo' || decisao.status === 'ignorado_sem_novidade') resumo.descartados += 1;
      else resumo.revisao += 1;
      await supabase.from('entendimentos_curados').insert({
        source_id: f.id, titulo: String(f.titulo || 'Fonte sem título').slice(0, 200), tipo_registro: 'norma_nt',
        regra_e_condicoes: decisao.motivo_decisao || decisao.status, status: 'consolidado_com_ressalva',
        requer_revisao_humana: decisao.requer_revisao_humana, motivo_decisao: `${decisao.status}: ${decisao.motivo_decisao}`.slice(0, 500),
        rodadas, publicado: false, ativo: false,
      });
      continue;
    }
    const publicado = decisao.publicar && !decisao.requer_revisao_humana;
    // Norma que substitui outra: a anterior sai de vigor sem derrubar o chat.
    let substituiId: string | null = null;
    if (publicado && decisao.substitui_referencia) {
      const { data: antigos } = await supabase.from('entendimentos_curados').select('id').eq('ativo', true).eq('referencia_fonte', decisao.substitui_referencia);
      if (antigos?.length) {
        substituiId = antigos[0].id;
        await supabase.from('entendimentos_curados').update({ ativo: false, updated_at: new Date().toISOString() }).in('id', antigos.map((a: { id: string }) => a.id));
      }
    }
    const { error: insErr } = await supabase.from('entendimentos_curados').insert({
      source_id: f.id, titulo: ent.titulo, tipo_registro: ent.tipo_registro, modelos: ent.modelos, uf: ent.uf, municipio_ibge: ent.municipio_ibge,
      padrao_nfse: ent.padrao_nfse, referencia_fonte: ent.referencia_fonte, regra_e_condicoes: ent.regra_e_condicoes,
      excecoes_e_limites: ent.excecoes_e_limites, orientacao_resposta_chat: ent.orientacao_resposta_chat,
      dados_estruturados: ent.dados_estruturados, pontos_em_aberto: ent.pontos_em_aberto,
      status: decisao.status === 'alinhado' ? 'alinhado' : 'consolidado_com_ressalva', requer_revisao_humana: decisao.requer_revisao_humana,
      motivo_decisao: decisao.motivo_decisao, rodadas, publicado, ativo: true, substitui_id: substituiId,
    });
    if (insErr) { console.warn(`entendimentos_curados: ${insErr.message}`); continue; }
    if (publicado) resumo.publicados += 1; else resumo.revisao += 1;
  }
  return json({ ok: true, ...resumo });
});
