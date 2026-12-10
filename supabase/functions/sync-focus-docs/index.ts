import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { parseFocusMarkdown } from './markdown-parser.ts';
import { extractTextFromHtml, sha256Hex } from '../_shared/pdf_extractor.ts';
import { dispatchReviewerNotification } from '../_shared/notifications.ts';
import { rejectUnlessServiceRole } from '../_shared/internal_auth.ts';

interface FocusDocTarget {
  doc_type: string;
  md_urls: string[];
  campos_xml_url: string;
}

const FOCUS_DOC_TARGETS: FocusDocTarget[] = [
  {
    doc_type: 'nfe',
    md_urls: ['https://doc.focusnfe.com.br/docs/nf-e-modelo-55-guia-de-integracao.md'],
    campos_xml_url: 'https://campos.focusnfe.com.br/nfe/NFeXML.html',
  },
  {
    doc_type: 'nfce',
    md_urls: ['https://doc.focusnfe.com.br/docs/nfc-e-modelo-65-guia-de-integracao.md'],
    campos_xml_url: 'https://campos.focusnfe.com.br/nfce/NFCeXML.html',
  },
  {
    doc_type: 'cte',
    md_urls: ['https://doc.focusnfe.com.br/docs/ct-e-guia-de-integracao.md'],
    campos_xml_url: 'https://campos.focusnfe.com.br/cte/CTeXML.html',
  },
  {
    doc_type: 'cteos',
    md_urls: ['https://doc.focusnfe.com.br/docs/ct-e-os-guia-de-integracao.md'],
    campos_xml_url: 'https://campos.focusnfe.com.br/cteos/CTeOSXML.html',
  },
  {
    doc_type: 'mdfe',
    md_urls: ['https://doc.focusnfe.com.br/docs/mdf-e-guia-de-integracao.md'],
    campos_xml_url: 'https://campos.focusnfe.com.br/mdfe/MDFeXML.html',
  },
  {
    doc_type: 'nfse',
    md_urls: ['https://doc.focusnfe.com.br/docs/nfs-e-guia-de-integracao.md'],
    campos_xml_url: 'https://campos.focusnfe.com.br/nfse/NFSeXML.html',
  },
  {
    doc_type: 'nfsenacional',
    md_urls: ['https://doc.focusnfe.com.br/docs/nfs-e-nacional-guia-de-integracao.md'],
    campos_xml_url: 'https://campos.focusnfe.com.br/nfsenacional/NFSeNacionalXML.html',
  },
];

Deno.serve(async (req) => {
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const denied = rejectUnlessServiceRole(req, serviceRoleKey);
  if (denied) return denied;
  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, serviceRoleKey);

  const summary = { synced: 0, updated_sources: 0, proposed_mappings: 0, errors: 0 };

  for (const target of FOCUS_DOC_TARGETS) {
    const urls = [...target.md_urls, target.campos_xml_url];
    for (const url of urls) {
      try {
        const resp = await fetch(url, {
          headers: { 'User-Agent': 'CAVOK-FocusDocs-Sync/1.0' },
        });
        if (!resp.ok) {
          summary.errors += 1;
          continue;
        }

        const raw = await resp.text();
        const isHtml = url.endsWith('.html');
        const cleanText = isHtml ? extractTextFromHtml(raw) : raw;
        const hash = await sha256Hex(cleanText);

        const { data: prev } = await supabase
          .from('legal_sources')
          .select('id, texto_hash')
          .eq('url', url)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();

        if (prev && prev.texto_hash === hash) {
          summary.synced += 1;
          continue;
        }

        const { data: newSource } = await supabase
          .from('legal_sources')
          .insert({
            url,
            tipo_fonte: 'Documentação Focus NFe',
            esfera: 'Nacional',
            titulo: `Focus NFe (${target.doc_type.toUpperCase()}) - ${url.split('/').pop()}`,
            orgao_emissor: 'Focus NFe',
            texto_extraido: cleanText,
            texto_hash: hash,
            coletado_por: 'scraper',
            status_validacao: 'nao_revisado',
            vigente: true,
            versao_anterior_id: prev?.id || null,
          })
          .select('id')
          .single();

        if (!newSource) continue;
        summary.updated_sources += 1;

        if (prev) {
          await supabase
            .from('focus_field_mapping')
            .update({ precisa_revisao: true })
            .eq('documentation_source_id', prev.id);

          await dispatchReviewerNotification(supabase, 'source_hash_changed', {
            doc_type: target.doc_type,
            url,
            old_source_id: prev.id,
            new_source_id: newSource.id,
          });
        }

        const parsedFields = parseFocusMarkdown(raw);
        const today = new Date().toISOString().slice(0, 10);

        for (const f of parsedFields) {
          const { data: activeRow } = await supabase
            .from('focus_field_mapping')
            .select('id, xml_tag_equivalente, descricao, obrigatorio')
            .eq('doc_type', target.doc_type)
            .eq('focus_field_path', f.focus_field_path)
            .is('vigencia_fim', null)
            .order('vigencia_inicio', { ascending: false })
            .limit(1)
            .maybeSingle();

          if (activeRow) {
            const changed =
              activeRow.xml_tag_equivalente !== f.xml_tag_equivalente ||
              activeRow.descricao !== f.descricao ||
              activeRow.obrigatorio !== f.obrigatorio;
            if (!changed) continue;

            // Close old version's vigencia_fim instead of overwriting
            await supabase
              .from('focus_field_mapping')
              .update({ vigencia_fim: today })
              .eq('id', activeRow.id);
          }

          await supabase.from('focus_field_mapping').insert({
            doc_type: target.doc_type,
            focus_field_path: f.focus_field_path,
            xml_tag_equivalente: f.xml_tag_equivalente,
            descricao: f.descricao,
            obrigatorio: f.obrigatorio,
            rejection_codes_relacionados: f.regras_relacionadas,
            documentation_source_id: newSource.id,
            mapping_confidence: f.mapping_confidence,
            vigencia_inicio: today,
            vigencia_fim: null,
            versao_anterior_id: activeRow?.id || null,
            precisa_revisao: true,
            status: 'pending_review',
          });
          summary.proposed_mappings += 1;
        }

        summary.synced += 1;
      } catch (_) {
        summary.errors += 1;
      }
    }
  }

  return new Response(JSON.stringify({ ok: true, summary }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
});
