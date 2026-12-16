// Cruzamento rejeição → campo do XML → campo da Focus NFe → campo/tela/rota do CAVOK.
//
// Para cada regra do catálogo (rejection_code_catalog):
//   1. o ID do campo vem da regra de validação ('X04-90' → X04) e o leiaute
//      (MOC Anexo I + NTs) diz a tag e o grupo pai (X04 = CNPJ dentro de transporta);
//      sem leiaute, a própria regra às vezes cita "(id: X04, campo: CNPJ)" ou "tag: tpImp";
//      na NFS-e Nacional a planilha Anexo VI já traz caminho e tag;
//   2. a tag leva ao campo da API Focus (focus_field_mapping); quando a tag se
//      repete (CNPJ do emitente, do destinatário, do transportador), desempata
//      pelas palavras da descrição do campo no leiaute;
//   3. a tag (ou "pai/tag", ex.: dest/CNPJ) leva à tela e ao campo do CAVOK
//      (docs/data/cavok-campos.json), dentro das telas daquele tipo de documento.
import { type CampoLeiaute, idFromRegra, parseIdTagPairs } from './leiaute_nt.ts';

export interface RegraCatalogo {
  codigo_rejeicao: string;
  doc_type: string;
  regra_validacao: string | null;
  descricao_regra: string | null;
  mensagem_oficial: string | null;
  tag_xml?: string | null; // NFS-e: já vem da planilha
  caminho_xml?: string | null;
}

export interface CampoFocus {
  id?: string;
  doc_type: string;
  focus_field_path: string;
  xml_tag_equivalente: string | null;
  descricao: string | null;
  mapping_confidence?: number | null;
}

export interface DicionarioCavok {
  telas: Record<string, { menu: string; rota: string }>;
  campos: Array<{ tela: string; campo: string; tags: string[]; confirmar?: boolean }>;
  /** Campos do dicionário de dados do CAVOK ligados à tag pelo nome do campo na Focus. */
  campos_dicionario?: Array<{ tela: string; campo: string; tags: string[]; confirmar?: boolean }>;
}

export interface LinhaCruzamento {
  codigo_rejeicao: string;
  doc_type: string;
  regra_validacao: string | null;
  id_campo: string | null;
  tag_xml: string | null;
  grupo_xml: string | null; // tag do grupo pai (dest, emit, transporta, prest...)
  descricao_campo: string | null;
  focus_field_path: string | null;
  focus_mapping_id: string | null;
  cavok_tela: string | null;
  cavok_campo: string | null;
  cavok_rota: string | null;
  cavok_menu: string | null;
  cavok_confirmar: boolean;
  origem: string; // 'leiaute' | 'regra' | 'anexo_vi' | 'texto'
}

export function familiaDoc(docType: string): string {
  if (docType === 'nfe' || docType === 'nfce') return 'nfe';
  if (docType === 'cte' || docType === 'cteos') return 'cte';
  return docType;
}

// Telas do CAVOK onde cada tipo de documento é corrigido (a tela do documento
// e os cadastros que alimentam os campos dele).
export const TELAS_POR_DOC: Record<string, string[]> = {
  nfe: ['nfe', 'tabela2', 'cliente', 'sede', 'documentoimportacao', 'pedido'],
  nfce: ['nfe', 'tabela2', 'cliente', 'sede', 'pedido'],
  nfse: ['nfsenacional', 'nfse', 'servico', 'cliente', 'sede'],
  cte: ['cte', 'cteaero', 'cteos', 'cliente', 'sede'],
  cteos: ['cteos', 'cliente', 'sede'],
  mdfe: ['mdfe', 'sede'],
  bpe: ['sede'],
};

const semAcento = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const PALAVRAS_VAZIAS = new Set(['do', 'da', 'de', 'dos', 'das', 'para', 'com', 'pelo', 'pela', 'informar', 'campo', 'valor', 'codigo', 'grupo', 'tipo']);
function palavras(s: string | null | undefined): Set<string> {
  return new Set(
    semAcento(String(s || '')).split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !PALAVRAS_VAZIAS.has(w)),
  );
}

// Grupo pai → palavra que costuma aparecer no nome do campo da Focus.
const GRUPO_PALAVRA: Record<string, string[]> = {
  emit: ['emitente'], dest: ['destinatario'], transporta: ['transportador'], retirada: ['retirada'],
  entrega: ['entrega'], prest: ['prestador'], toma: ['tomador'], interm: ['intermediario'],
  autXML: ['autorizado'], rem: ['remetente'], exped: ['expedidor'], receb: ['recebedor'],
};

function escolherFocus(cands: CampoFocus[], campo: { descricao: string | null; grupo: string | null }): CampoFocus | null {
  if (cands.length <= 1) return cands[0] || null;
  const alvo = palavras(campo.descricao);
  for (const w of GRUPO_PALAVRA[campo.grupo || ''] || []) alvo.add(w);
  let melhor: CampoFocus | null = null;
  let melhorNota = -1;
  for (const c of cands) {
    const nome = palavras(c.focus_field_path.replace(/\[\d+\]/g, ' ').replace(/[._]/g, ' '));
    const desc = palavras(c.descricao);
    let nota = 0;
    for (const w of alvo) {
      if (nome.has(w)) nota += 2;
      else if (desc.has(w)) nota += 1;
    }
    nota += Number(c.mapping_confidence || 0) / 10;
    if (nota > melhorNota) {
      melhor = c;
      melhorNota = nota;
    }
  }
  return melhor;
}

type CampoCavok = { tela: string; campo: string; tags: string[]; confirmar?: boolean };

/**
 * Tag do dicionário casa com o campo do XML: "CFOP" (solta) ou "grupo/.../tag"
 * (forte), quando todos os grupos citados estão entre os grupos acima do campo.
 * Devolve quantos grupos casaram (mais grupos = mais específico), 0 para solta.
 */
function casaTag(t: string, tag: string, cadeia: string[]): number | null {
  const partes = t.split('/');
  if (partes.pop() !== tag) return null;
  if (!partes.length) return 0;
  return partes.every((p) => cadeia.includes(p)) ? partes.length : null;
}

function escolherNaLista(lista: CampoCavok[], tag: string, cadeia: string[]): { forte?: CampoCavok; solta?: CampoCavok } {
  let forte: CampoCavok | undefined;
  let nota = 0;
  let solta: CampoCavok | undefined;
  let qualificadas = false;
  for (const c of lista) {
    for (const t of c.tags) {
      if (t.endsWith(`/${tag}`)) qualificadas = true;
      const n = casaTag(t, tag, cadeia);
      if (n === null) continue;
      if (n > nota) { forte = c; nota = n; }
      else if (n === 0 && !solta) solta = c;
    }
  }
  // Tag solta só vale se nenhum campo usa a forma qualificada dela
  // (ex.: "CNPJ" sozinho não pode cair no cliente quando o erro é do emitente).
  return { forte, solta: qualificadas ? undefined : solta };
}

function escolherCavok(dic: DicionarioCavok, docType: string, tag: string, grupo: string | null, ancestrais: string[] = []) {
  const telas = TELAS_POR_DOC[docType] || [];
  const curados = dic.campos.filter((c) => telas.includes(c.tela));
  const doDicionario = (dic.campos_dicionario || []).filter((c) => telas.includes(c.tela));
  const cadeia = [grupo, ...ancestrais].filter((g): g is string => !!g);
  const a = escolherNaLista(curados, tag, cadeia);
  const b = escolherNaLista(doDicionario, tag, cadeia);
  const c = a.forte || b.forte || a.solta || b.solta;
  const saida = (x: CampoCavok, confirmar: boolean) => {
    const tela = dic.telas[x.tela];
    return { tela: x.tela, campo: x.campo, rota: tela?.rota || null, menu: tela?.menu || null, confirmar };
  };
  if (c) return saida(c, !!c.confirmar);
  // Sem a tag no dicionário: o grupo mais próximo que está nele (ex.: vDif dentro
  // de gIBSCBS cai em "IBS/CBS" da Parametrização NFe). Fica para conferir.
  for (const anc of ancestrais) {
    const g = curados.find((x) => x.tags.includes(anc)) || doDicionario.find((x) => x.tags.includes(anc));
    if (g) return saida(g, true);
  }
  return null;
}

const conhecidasCache = new WeakMap<DicionarioCavok, Map<string, Set<string>>>();
/** Tags (só o nome final) que o dicionário do CAVOK liga às telas do documento. */
function tagsConhecidas(dic: DicionarioCavok, docType: string): Set<string> {
  let porDoc = conhecidasCache.get(dic);
  if (!porDoc) conhecidasCache.set(dic, porDoc = new Map());
  let s = porDoc.get(docType);
  if (!s) {
    const telas = TELAS_POR_DOC[docType] || [];
    s = new Set<string>();
    for (const c of [...dic.campos, ...(dic.campos_dicionario || [])]) {
      if (!telas.includes(c.tela)) continue;
      for (const t of c.tags) s.add(t.split('/').pop()!);
    }
    porDoc.set(docType, s);
  }
  return s;
}

/** Tags dos grupos acima do campo, do mais próximo ao mais distante. */
function ancestraisDe(lay: Map<string, CampoLeiaute>, campo: CampoLeiaute | undefined): string[] {
  const out: string[] = [];
  let pai = campo?.pai || null;
  for (let i = 0; pai && i < 12; i++) {
    const g = lay.get(pai);
    if (!g) break;
    out.push(g.tag);
    pai = g.pai;
  }
  return out;
}

/** Primeira tag citada no texto da regra ("tag:tpImp", "tag: finNFe"). */
function tagDoTexto(texto: string): string | null {
  const m = String(texto || '').match(/\btag\s*:?\s*<?([A-Za-z][A-Za-z0-9_]{1,40})>?/);
  return m && !/^(xml|de|do|da)$/i.test(m[1]) ? m[1] : null;
}

/**
 * Tags entre parênteses no texto da regra, como as NTs do CT-e escrevem
 * ("grupo IBS da UF (gIBSUF): a alíquota (pIBSUF) deverá ser", "(tag: IBSCBS/CST)").
 * Devolve a primeira tag de campo (não de grupo) que o dicionário do CAVOK
 * conhece para o documento, com o grupo citado antes dela; senão, a primeira
 * tag de campo citada. Grupo = tag que começa com "g" + maiúscula.
 */
export function tagEntreParenteses(
  texto: string,
  conhecidas: Set<string>,
): { tag: string; grupo: string | null; grupos: string[] } | null {
  const re = /\(\s*(?:tag\s*:?\s*)?([A-Za-z][A-Za-z0-9]{1,30}(?:\/[A-Za-z][A-Za-z0-9]{1,30})*)\s*\)/g;
  const ehGrupo = (t: string) => /^g[A-Z]/.test(t);
  // Formato de tag do XML (pIBSUF, cClassTrib) ou uma tag que o CAVOK conhece (CST);
  // "(Normal)", "(EPEC)", "(AM)" são palavras e siglas do texto.
  const ehTag = (t: string) => conhecidas.has(t) || /^[a-z]+[A-Z]/.test(t);
  const grupos: string[] = []; // do mais recente ao mais antigo
  let primeira: { tag: string; grupo: string | null; grupos: string[] } | null = null;
  for (const m of String(texto || '').matchAll(re)) {
    const partes = m[1].split('/');
    const tag = partes.pop()!;
    if (!ehTag(tag)) continue;
    if (ehGrupo(tag)) { grupos.unshift(tag); continue; }
    const cadeia = [...partes.reverse(), ...grupos];
    const achado = { tag, grupo: cadeia[0] || null, grupos: cadeia };
    if (conhecidas.has(tag)) return achado;
    primeira = primeira || achado;
  }
  return primeira;
}

/** Tags conferidas à mão: o campo do CAVOK, "não usado" ou a explicação da tag. */
export type TagVerificada = { nota: string; campo?: string; tela?: string; sem_campo?: boolean };
export type TagsVerificadas = { tags: Record<string, Record<string, TagVerificada>> };

export function tagVerificada(v: TagsVerificadas | undefined, docType: string, tag: string): TagVerificada | null {
  if (!v) return null;
  const doc = familiaDoc(docType);
  return v.tags[doc]?.[tag] || null;
}

export function montarCruzamento(opts: {
  regras: RegraCatalogo[];
  leiaute: Map<string, Map<string, CampoLeiaute>>; // familia → id → campo
  focus: CampoFocus[];
  cavok: DicionarioCavok;
  verificadas?: TagsVerificadas;
}): LinhaCruzamento[] {
  const focusPorDocTag = new Map<string, CampoFocus[]>();
  for (const f of opts.focus) {
    if (!f.xml_tag_equivalente) continue;
    const k = `${f.doc_type}|${f.xml_tag_equivalente}`;
    (focusPorDocTag.get(k) || focusPorDocTag.set(k, []).get(k)!).push(f);
  }
  const out: LinhaCruzamento[] = [];
  const vistos = new Set<string>();
  for (const r of opts.regras) {
    const chave = `${r.doc_type}|${r.codigo_rejeicao}|${r.regra_validacao || ''}`;
    if (vistos.has(chave)) continue;
    vistos.add(chave);
    const lay = opts.leiaute.get(familiaDoc(r.doc_type)) || new Map<string, CampoLeiaute>();
    let id: string | null = null;
    let tag: string | null = null;
    let grupo: string | null = null;
    let descricao: string | null = null;
    let origem = 'texto';
    let ancestrais: string[] = [];

    if (r.tag_xml) {
      tag = r.tag_xml;
      const partes = String(r.caminho_xml || '').split('/').filter(Boolean);
      grupo = partes[partes.length - 1] || null;
      id = r.caminho_xml ? `${r.caminho_xml}${tag}` : null;
      descricao = (id && lay.get(id)?.descricao) || null;
      origem = 'anexo_vi';
      ancestrais = partes.slice().reverse();
    } else {
      id = idFromRegra(r.regra_validacao);
      const campo = id ? lay.get(id) : undefined;
      if (campo) {
        tag = campo.tag;
        grupo = campo.pai ? lay.get(campo.pai)?.tag || null : null;
        descricao = campo.descricao;
        ancestrais = ancestraisDe(lay, campo);
        origem = 'leiaute';
      } else {
        const par = parseIdTagPairs(r.descricao_regra || '').find((p) => !id || p.id_campo === id);
        tag = par?.tag || tagDoTexto(r.descricao_regra || '') || null;
        origem = par ? 'regra' : 'texto';
        if (!tag) {
          const ent = tagEntreParenteses(r.descricao_regra || '', tagsConhecidas(opts.cavok, r.doc_type));
          if (ent) {
            tag = ent.tag;
            grupo = ent.grupo;
            ancestrais = ent.grupos;
          }
        }
      }
    }
    if (!tag) continue;

    const focus = escolherFocus(focusPorDocTag.get(`${r.doc_type}|${tag}`) || [], { descricao, grupo });
    let cavok = escolherCavok(opts.cavok, r.doc_type, tag, grupo, ancestrais);
    const ver = tagVerificada(opts.verificadas, r.doc_type, tag);
    if (ver) {
      if (!descricao && ver.nota !== ver.campo) descricao = ver.sem_campo ? `${ver.nota} (o CAVOK não usa este campo)` : ver.nota;
      if (!cavok && ver.campo && ver.tela) {
        const t = opts.cavok?.telas?.[ver.tela];
        cavok = { tela: ver.tela, campo: ver.campo, rota: t?.rota || null, menu: t?.menu || null, confirmar: false } as any;
      }
    }
    out.push({
      codigo_rejeicao: r.codigo_rejeicao,
      doc_type: r.doc_type,
      regra_validacao: r.regra_validacao,
      id_campo: id,
      tag_xml: tag,
      grupo_xml: grupo,
      descricao_campo: descricao,
      focus_field_path: focus?.focus_field_path || null,
      focus_mapping_id: focus?.id || null,
      cavok_tela: cavok?.tela || null,
      cavok_campo: cavok?.campo || null,
      cavok_rota: cavok?.rota || null,
      cavok_menu: cavok?.menu || null,
      cavok_confirmar: cavok?.confirmar || false,
      origem,
    });
  }
  return out;
}
