// Referências externas para um erro de validação: junta o que os raspadores
// gravaram (WebMania, campos XML da Focus, tabelas SVRS de cClassTrib e de
// locais de operação, municípios da NFS-e) e devolve com o link de cada fonte.
// Usado por GET /v1/referencias e por POST /v1/validate (api-v1).
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { extractPistasErro, extractTagsXml } from './fontes_referencia.ts';

export const LINKS_FONTES = {
  cclasstrib: 'https://dfe-portal.svrs.rs.gov.br/CFF/ClassificacaoTributaria',
  locais: 'https://dfe-portal.svrs.rs.gov.br/CFF/TabelaIndicadoresDosLocaisDeOperacao',
  municipios: 'https://focusnfe.com.br/guides/nfse/municipios-integrados/',
  webmania: 'https://ajuda.webmania.com.br/pt-BR/collections/16303406-rejeicoes',
} as const;

// Página de campos da Focus por tipo de documento (para o link "ver campo").
export const CAMPOS_FOCUS_URL: Record<string, string> = {
  nfe: 'https://campos.focusnfe.com.br/nfe/NotaFiscalXML.html',
  nfce: 'https://campos.focusnfe.com.br/nfe/NotaFiscalXML.html',
  nfse: 'https://campos.focusnfe.com.br/nfse_nacional/EmissaoDPSXml.html',
  cte: 'https://campos.focusnfe.com.br/cte_cteos/ConhecimentoTransporteXML.html',
  cteos: 'https://campos.focusnfe.com.br/cte_cteos/ConhecimentoTransporteXML.html',
  mdfe: 'https://campos.focusnfe.com.br/mdfe/MDFeXML.html',
};

export interface Referencias {
  rejeicoes: Array<{ fonte: string; titulo: string; motivo: string | null; solucao: string | null; referencia_normativa: string | null; url: string }>;
  campos_xml: Array<{ doc_type: string; campo_focus: string; tag_xml: string | null; descricao: string | null; obrigatorio: boolean; revisado: boolean; url: string | null }>;
  cclasstrib: Array<{ cclasstrib: string; cst: string; nome: string; perc_red_ibs: number | null; perc_red_cbs: number | null; inicio_vigencia: string | null; fim_vigencia: string | null; doc_types: string[]; url: string }>;
  locais_operacao: Array<{ codigo: string; nome: string; local_operacao: string | null; local_fornecedor: string | null; caracteristica_fornecedor: string | null; url: string }>;
  municipios_nfse: Array<{ codigo_ibge: string; municipio: string; uf: string; ambiente_nacional: string | null; integrado: boolean; url: string | null }>;
}

export function referenciasVazias(): Referencias {
  return { rejeicoes: [], campos_xml: [], cclasstrib: [], locais_operacao: [], municipios_nfse: [] };
}

/** Ordena artigos: mesmo tipo de documento, depois genéricos, depois os outros. */
export function ordenarPorDocType<T extends { doc_type: string | null }>(rows: T[], docType: string): T[] {
  const peso = (d: string | null) => (d === docType ? 0 : d === null ? 1 : (docType === 'nfce' && d === 'nfe') ? 2 : 3);
  return [...rows].sort((a, b) => peso(a.doc_type) - peso(b.doc_type));
}

export async function buscarReferencias(
  db: SupabaseClient,
  opts: { codigo: string | null; docType: string; texto: string; mensagemOficial?: string | null },
): Promise<Referencias> {
  const out = referenciasVazias();
  const docType = opts.docType || 'nfe';
  const pistas = extractPistasErro(`${opts.texto || ''}\n${opts.mensagemOficial || ''}`);
  const tags = new Set(pistas.tags_xml);

  if (opts.codigo) {
    const { data } = await db
      .from('rejeicoes_explicadas')
      .select('fonte, titulo, motivo, solucao, referencia_normativa, url, doc_type, tags_xml')
      .eq('codigo_rejeicao', opts.codigo)
      .eq('ativo', true)
      .limit(10);
    const rows = ordenarPorDocType((data || []) as any[], docType)
      .filter((r) => !r.doc_type || r.doc_type === docType || (docType === 'nfce' && r.doc_type === 'nfe'))
      .slice(0, 3);
    for (const r of rows) {
      out.rejeicoes.push({
        fonte: r.fonte === 'webmania' ? 'WebMania' : r.fonte,
        titulo: r.titulo,
        motivo: r.motivo,
        solucao: r.solucao,
        referencia_normativa: r.referencia_normativa,
        url: r.url,
      });
      for (const t of (r.tags_xml || []).concat(extractTagsXml(r.motivo || ''))) tags.add(t);
    }
  }

  const listaTags = [...tags].slice(0, 12);
  if (listaTags.length) {
    const { data } = await db
      .from('focus_field_mapping')
      .select('doc_type, focus_field_path, xml_tag_equivalente, descricao, obrigatorio, status')
      .eq('doc_type', docType)
      .is('vigencia_fim', null)
      .in('xml_tag_equivalente', listaTags)
      .order('mapping_confidence', { ascending: false })
      .limit(12);
    for (const r of (data || []) as any[]) {
      out.campos_xml.push({
        doc_type: r.doc_type,
        campo_focus: r.focus_field_path,
        tag_xml: r.xml_tag_equivalente,
        descricao: r.descricao ? String(r.descricao).slice(0, 600) : null,
        obrigatorio: !!r.obrigatorio,
        revisado: r.status === 'approved',
        url: CAMPOS_FOCUS_URL[r.doc_type] || null,
      });
    }
  }

  if (pistas.cclasstrib.length) {
    const { data } = await db
      .from('cff_classificacao_tributaria')
      .select('cclasstrib, cst, nome, perc_red_ibs, perc_red_cbs, inicio_vigencia, fim_vigencia, doc_types')
      .in('cclasstrib', pistas.cclasstrib);
    for (const r of (data || []) as any[]) out.cclasstrib.push({ ...r, url: LINKS_FONTES.cclasstrib });
  }

  if (pistas.cind_op.length) {
    const { data } = await db
      .from('cff_locais_operacao')
      .select('codigo, nome, local_operacao, local_fornecedor, caracteristica_fornecedor')
      .in('codigo', pistas.cind_op);
    for (const r of (data || []) as any[]) out.locais_operacao.push({ ...r, url: LINKS_FONTES.locais });
  }

  if (pistas.codigos_ibge.length && (docType === 'nfse' || /nfs-?e|munic/i.test(opts.texto || ''))) {
    const { data } = await db
      .from('nfse_municipios_integrados')
      .select('codigo_ibge, municipio, uf, ambiente_nacional, url_guia, ativo')
      .in('codigo_ibge', pistas.codigos_ibge);
    for (const r of (data || []) as any[]) {
      out.municipios_nfse.push({
        codigo_ibge: r.codigo_ibge,
        municipio: r.municipio,
        uf: r.uf,
        ambiente_nacional: r.ambiente_nacional,
        integrado: !!r.ativo,
        url: r.url_guia || LINKS_FONTES.municipios,
      });
    }
  }
  return out;
}
