// Referências externas para um erro de validação: junta o que os raspadores
// gravaram (WebMania, campos XML da Focus, tabelas SVRS de cClassTrib e de
// locais de operação, municípios da NFS-e) e devolve com o link de cada fonte.
// Usado por GET /v1/referencias e por POST /v1/validate (api-v1).
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.120.0';
import { extractPistasErro, extractTagsXml } from './fontes_referencia.ts';

export const NOMES_FONTES: Record<string, string> = { webmania: 'WebMania', oobj: 'Oobj' };

export const LINKS_FONTES = {
  cclasstrib: 'https://dfe-portal.svrs.rs.gov.br/CFF/ClassificacaoTributaria',
  locais: 'https://dfe-portal.svrs.rs.gov.br/CFF/TabelaIndicadoresDosLocaisDeOperacao',
  municipios: 'https://focusnfe.com.br/guides/nfse/municipios-integrados/',
  webmania: 'https://ajuda.webmania.com.br/pt-BR/collections/16303406-rejeicoes',
  oobj: 'https://oobj.com.br/bc/cat/legislacao-fiscal/',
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
  /** Onde corrigir: rejeição → campo do XML → campo da Focus → tela/campo/rota do CAVOK. */
  cruzamento: Array<{
    regra_validacao: string | null; id_campo: string | null; tag_xml: string; grupo_xml: string | null; descricao_campo: string | null;
    focus_field_path: string | null; cavok_tela: string | null; cavok_campo: string | null; cavok_rota: string | null;
    cavok_menu: string | null; cavok_confirmar: boolean;
  }>;
  /** Regra oficial (NT/MOC/Anexo VI): serve de explicação quando não há artigo. */
  regras_oficiais: Array<{ regra_validacao: string | null; mensagem_oficial: string; descricao_regra: string | null; aplicacao: string | null }>;
  /** Erro sem código: artigos e regras com texto parecido. */
  parecidos: Array<{ origem: string; codigo_rejeicao: string; doc_type: string | null; titulo: string; trecho: string | null; url: string | null }>;
}

export function referenciasVazias(): Referencias {
  return { rejeicoes: [], campos_xml: [], cclasstrib: [], locais_operacao: [], municipios_nfse: [], cruzamento: [], regras_oficiais: [], parecidos: [] };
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
      .limit(20);
    const rows = ordenarPorDocType((data || []) as any[], docType)
      .filter((r) => !r.doc_type || r.doc_type === docType || (docType === 'nfce' && r.doc_type === 'nfe'))
      .slice(0, 3);
    for (const r of rows) {
      out.rejeicoes.push({
        fonte: NOMES_FONTES[r.fonte] || r.fonte,
        titulo: r.titulo,
        motivo: r.motivo,
        solucao: r.solucao,
        referencia_normativa: r.referencia_normativa,
        url: r.url,
      });
      for (const t of (r.tags_xml || []).concat(extractTagsXml(r.motivo || ''))) tags.add(t);
    }
  }

  if (opts.codigo) {
    // NFC-e usa as regras da NF-e quando não há linha própria.
    const docs = docType === 'nfce' ? ['nfce', 'nfe'] : [docType];
    const { data: cruz } = await db
      .from('rejeicao_cruzamento')
      .select('doc_type, regra_validacao, id_campo, tag_xml, grupo_xml, descricao_campo, focus_field_path, cavok_tela, cavok_campo, cavok_rota, cavok_menu, cavok_confirmar')
      .eq('codigo_rejeicao', opts.codigo)
      .in('doc_type', docs)
      .limit(30);
    const vistos = new Set<string>();
    for (const r of ordenarPorDocType((cruz || []) as any[], docType)) {
      const k = `${r.grupo_xml || ''}/${r.tag_xml}`;
      if (vistos.has(k) || out.cruzamento.length >= 6) continue;
      vistos.add(k);
      const { doc_type: _d, ...linha } = r;
      out.cruzamento.push({ ...linha, cavok_confirmar: !!r.cavok_confirmar });
      tags.add(r.tag_xml);
    }

    const { data: regras } = await db
      .from('rejection_code_catalog')
      .select('doc_type, regra_validacao, mensagem_oficial, descricao_regra, aplicacao')
      .eq('codigo_rejeicao', opts.codigo)
      .eq('vigente', true)
      .in('doc_type', docs)
      .limit(20);
    const vistas = new Set<string>();
    for (const r of ordenarPorDocType((regras || []) as any[], docType)) {
      const k = `${r.regra_validacao || ''}|${r.descricao_regra || r.mensagem_oficial}`;
      if (vistas.has(k) || out.regras_oficiais.length >= 3) continue;
      vistas.add(k);
      out.regras_oficiais.push({
        regra_validacao: r.regra_validacao,
        mensagem_oficial: r.mensagem_oficial,
        descricao_regra: r.descricao_regra ? String(r.descricao_regra).slice(0, 1200) : null,
        aplicacao: r.aplicacao,
      });
    }
  } else if ((opts.texto || '').trim().length >= 12 && typeof (db as any).rpc === 'function') {
    const { data } = await db.rpc('buscar_referencia_texto', { p_texto: opts.texto.slice(0, 500), p_doc_type: docType, p_limite: 5 });
    for (const r of ((data || []) as any[]).slice(0, 6)) {
      out.parecidos.push({
        origem: r.origem, codigo_rejeicao: r.codigo_rejeicao, doc_type: r.doc_type,
        titulo: r.titulo, trecho: r.trecho || null, url: r.url || null,
      });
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

  // Tag genérica (CNPJ, cMun...) aparece em vários grupos: fica só o campo da Focus
  // que o cruzamento ligou a esta rejeição.
  const caminhos = new Set(out.cruzamento.map((c) => c.focus_field_path).filter(Boolean));
  const tagsCruz = new Set(out.cruzamento.filter((c) => c.focus_field_path).map((c) => c.tag_xml));
  if (caminhos.size) out.campos_xml = out.campos_xml.filter((c) => caminhos.has(c.campo_focus) || !tagsCruz.has(c.tag_xml || ''));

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
