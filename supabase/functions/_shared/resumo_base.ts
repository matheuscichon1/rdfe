// Modo "Perguntar": monta, a partir de tudo o que a base devolveu (regras
// oficiais de rejeição, regras do catálogo, trechos das normas e exemplo de
// cálculo), um resumo curto e a lista de campos do CAVOK afetados.
//
// A resposta não cita de onde cada frase veio: o usuário quer o conteúdo, não
// a bibliografia. Referências a Nota Técnica, MOC e versão saem do texto; a
// base legal (lei, artigo, convênio) fica, porque é conteúdo.
//
// Lógica pura: sem rede e sem banco, para ser testada isoladamente.

import dicionario from './cavok_campos.json' with { type: 'json' };

export interface MaterialRegra {
  mensagem_oficial?: string | null;
  descricao_regra?: string | null;
  codigo_rejeicao?: string | null;
}

export interface MaterialRegraCavok {
  /** true quando casou pelo código citado ou por 2+ termos da pergunta. */
  forte?: boolean;
  screen_key?: string | null;
  field_label?: string | null;
  rule_desc?: string | null;
  correction_suggestion?: string | null;
}

export interface Material {
  pergunta: string;
  /** Linhas sobre a tela do CAVOK: a que o cliente informou ou as opções para perguntar. */
  telas?: string[];
  /** Documento em foco (escolhido, citado ou deduzido do código); sem ele vale o da pergunta. */
  docType?: string | null;
  /** Regras oficiais dos códigos de rejeição citados na pergunta. */
  regrasDoCodigo: MaterialRegra[];
  /** Regras oficiais achadas pelos termos da pergunta (sem código). */
  regrasPorTermo: MaterialRegra[];
  /** Regras aprovadas do catálogo CAVOK (já apontam tela e campo). */
  regrasCavok: MaterialRegraCavok[];
  /** Texto dos trechos das normas, do mais ao menos relevante. */
  trechos: string[];
  /** Frase-resumo do exemplo de cálculo, quando houver. */
  calculo?: string | null;
  /** Respostas das dúvidas fiscais aprovadas que casam com a pergunta. */
  duvidas?: (string | DuvidaAprovada)[];
  /** Turnos anteriores da conversa ('Cliente: ...' / 'Copiloto: ...'), do mais antigo ao mais novo. */
  conversa?: string[];
}

export interface CampoAfetado {
  tela: string;
  menu: string;
  rota: string;
  campo: string;
  grau: 'afetado' | 'possivel';
  tags: string[];
  /** As tags com o nome amigável: { tag: 'pCBS', rotulo: 'Alíquota da CBS (%)' }. */
  itens: { tag: string; rotulo: string }[];
  confirmar: boolean;
}

interface EntradaDicionario {
  tela: string;
  campo: string;
  tags: string[];
  termos: string[];
  confirmar?: boolean;
}

const TELAS = (dicionario as { telas: Record<string, { menu: string; rota: string }> }).telas;
const CAMPOS = (dicionario as { campos: EntradaDicionario[] }).campos;
const ROTULOS = (dicionario as { rotulos: Record<string, string> }).rotulos;

/** Nome amigável de uma tag do XML, ou a própria tag se não houver. */
export function rotuloDaTag(tag: string): string {
  return ROTULOS[tag] || tag;
}

// Tags cujo rótulo é diferente da própria sigla, da mais longa à mais curta
// (vICMSUFDest antes de vICMS).
const TAGS_COM_ROTULO = Object.keys(ROTULOS)
  .filter((t) => normalizar(ROTULOS[t]) !== normalizar(t))
  .sort((a, b) => b.length - a.length);
const RE_TAGS = new RegExp(
  `(?<![A-Za-z0-9_])(${TAGS_COM_ROTULO.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![A-Za-z0-9_])`,
  'g',
);

/**
 * Troca o nome bruto do campo (tag do XML) pelo nome amigável com a tag entre
 * parênteses: "o pCBS deve ser zero" vira "Alíquota da CBS (pCBS) deve ser
 * zero". Se a tag já vem entre parênteses depois do nome, fica como está.
 * Na segunda vez que a mesma tag aparece, só o nome amigável.
 */
export function comNomesAmigaveis(texto: string): string {
  const vistas = new Set<string>();
  // O artigo antes da tag ("o pCBS") sai: o nome amigável tem outro gênero.
  const re = new RegExp(`(?:(?<![A-Za-zÀ-ú])([oaOA]|[Gg]rupo|[Cc]ampo|[Tt]ag|[Aa]o|[àÀ]|[DdNn][oa]|[Pp]el[oa])\\s+)?${RE_TAGS.source}`, 'g');
  return String(texto || '').replace(re, (todo: string, antesDaTag: string | undefined, tag: string, pos: number, src: string) => {
    // "grupo gIBSCBS" com rótulo "Grupo do IBS/CBS": a palavra repetida sai.
    // Artigo ("o pCBS") também sai: o nome amigável tem outro gênero.
    // "ao CST" vira "à Situação Tributária (CST)": a contração segue o gênero do nome.
    if (antesDaTag && CONTRACOES[antesDaTag.toLowerCase()]) {
      const resto = comNomesAmigaveisUma(tag, vistas, pos + todo.length - tag.length, src);
      return resto === tag ? todo : `${contracao(antesDaTag, ROTULOS[tag])} ${resto}`;
    }
    if (antesDaTag && !/^[oaOA]$/.test(antesDaTag) &&
        !ROTULOS[tag].toLowerCase().startsWith(antesDaTag.toLowerCase())) {
      const resto = comNomesAmigaveisUma(tag, vistas, pos + todo.length - tag.length, src);
      return resto === tag ? todo : `${antesDaTag} ${resto}`;
    }
    const r = comNomesAmigaveisUma(tag, vistas, pos + todo.length - tag.length, src);
    return r === tag ? todo : r;
  });
}

/** Contrações e suas formas masculina e feminina. */
const CONTRACOES: Record<string, [string, string]> = {
  ao: ['ao', 'à'], 'à': ['ao', 'à'], do: ['do', 'da'], da: ['do', 'da'],
  no: ['no', 'na'], na: ['no', 'na'], pelo: ['pelo', 'pela'], pela: ['pelo', 'pela'],
};
const FEMININOS = new Set(['base', 'chave', 'serie', 'uf', 'unidade', 'classe', 'forma', 'origem', 'finalidade',
  'quantidade', 'modalidade', 'natureza', 'data', 'aliquota', 'situacao', 'classificacao', 'inscricao', 'reducao',
  'descricao', 'identificacao', 'razao', 'operacao', 'presenca']);

/** O nome amigável é feminino? Decide pela primeira palavra. */
export function nomeFeminino(rotulo: string): boolean {
  const w = normalizar(String(rotulo || '').split(/\s+/)[0]);
  if (FEMININOS.has(w)) return true;
  return /(cao|dade|gem|ura|ncia|a)$/.test(w) && !/^(sistema|programa|tema|esquema|dia|cnpja)$/.test(w);
}

function contracao(original: string, rotulo: string): string {
  const [m, f] = CONTRACOES[original.toLowerCase()];
  const forma = nomeFeminino(rotulo) ? f : m;
  return original[0] === original[0].toUpperCase() ? forma[0].toUpperCase() + forma.slice(1) : forma;
}

function comNomesAmigaveisUma(tag: string, vistas: Set<string>, iTag: number, src: string): string {
  const antes = src.slice(Math.max(0, iTag - 1), iTag);
  const depois = src.slice(iTag + tag.length, iTag + tag.length + 1);
  // Já está entre parênteses ("Finalidade (finNFe)", "(finNFe, )"): fica como está.
  if (antes === '(' && /[),]/.test(depois)) { vistas.add(tag); return tag; }
  const rotulo = ROTULOS[tag].replace(/\s*\(%\)$/, '');
  if (vistas.has(tag)) return rotulo;
  vistas.add(tag);
  return `${rotulo} (${tag})`;
}

const STOP = new Set(
  ('a o e é de da do das dos em no na nos nas um uma uns umas para por com sem que como qual quais quando onde ' +
    'se ser são está estão ao aos à às ou mais menos muito pelo pela pelos pelas seu sua seus suas este esta isso ' +
    'esse essa me te lhe nos vos eles elas ele ela já não sim também entre sobre até após cada deve devem pode podem ' +
    'funciona funcionam fazer faço faz preciso precisa quero saber explique explica explicar existe tem ter há ' +
    'nota notas fiscal fiscais campo campos valor valores documento documentos regra regras caso casos informar informado informada')
    .split(' '),
);

/** Minúsculas, sem acento, só letras/dígitos separados por espaço. */
export function normalizar(t: string): string {
  return String(t || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Termos significativos da pergunta (sem palavras vazias). */
export function termosDaPergunta(pergunta: string): string[] {
  // "base simples" (sem ST) não é o regime Simples Nacional.
  const n = normalizar(pergunta).replace(/\b(base|calculo)\s+simples\b/g, '$1');
  return Array.from(new Set(n.split(' ').filter((t) => t.length >= 3 && !STOP.has(t))));
}

const contemTermo = (textoNorm: string, termoNorm: string) =>
  termoNorm.length > 0 && ` ${textoNorm} `.includes(` ${termoNorm} `);

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Tag do XML no texto, como palavra inteira e respeitando maiúsculas. */
function contemTag(texto: string, tag: string): boolean {
  if (tag.includes('/')) return false; // caminho (dest/CNPJ): só documentação
  return new RegExp(`(?<![A-Za-z0-9])${escapeRe(tag)}(?![A-Za-z0-9])`).test(texto);
}
// Siglas curtas em maiúsculas (II, DI, IM, CST, PIS...) aparecem em qualquer
// texto (Anexo II, CST do PIS): nos trechos e regras só contam se escritas
// como tag ("tag: X", "id:X", "<X>"). Na pergunta valem sempre.
const siglaCurta = (tag: string) => /^[A-Z]{1,4}$/.test(tag);
function contemTagComoTag(texto: string, tag: string): boolean {
  if (!siglaCurta(tag)) return contemTag(texto, tag);
  return new RegExp(`(?:tag:?\\s*|<\\/?)${escapeRe(tag)}(?![A-Za-z0-9])`).test(texto);
}

// ---------------------------------------------------------------------------
// Limpeza de texto
// ---------------------------------------------------------------------------

/** Tira referências ao documento de origem (NT, MOC, versão, página, id do leiaute). */
export function semReferencias(t: string): string {
  return String(t || '')
    .replace(/\[\s*nItem\s*:\s*\d+\s*\]/gi, '')
    .replace(/\s*\[[A-Za-z]+\s*:[^\]]*(?:\]|$)/g, '') // marcador do leiaute, mesmo cortado ("[nItem:999")
    .replace(/\(\s*id\s*:\s*[A-Z]{1,3}\d+[a-z]?(?:-\d+)?\s*\)/g, '')
    .replace(/\(\s*(?:id\s*:\s*[A-Z]{1,3}\d+[a-z]?\s*)?,?\s*grupo\s*:[^()]*\)/gi, '')
    .replace(/\bid\s*:\s*[A-Z]{1,3}\d+[a-z]?\b/g, '')
    .replace(/\(\s*tag\s*:\s*([A-Za-z0-9]+)\s*\)/g, '($1)')
    .replace(/\btag\s*:\s*/gi, '')
    .replace(/,?\s*(?:conforme|segundo|vide|ver|de acordo com)\s+(?:a\s+|o\s+)?(?:NT|Nota T[ée]cnica|MOC|Manual de Orienta[çc][ãa]o do Contribuinte)\s*(?:n[º°.]?\s*)?[\d./-]*(?:\s*v?\d+\.\d+)?/gi, '')
    .replace(/\b(?:NT|Nota T[ée]cnica)\s*(?:n[º°.]?\s*)?\d{4}[./]\d{3}(?:\s*[-–]?\s*[A-Z]{2,4})?(?:\s*(?:v(?:ers[ãa]o)?\.?\s*)?\d+\.\d+)?/gi, '')
    .replace(/\bMOC\b(?:\s*(?:vers[ãa]o\s*)?\d+(?:\.\d+)?)?/g, '')
    .replace(/\bp[áa]gina\s+\d+\b/gi, '')
    .replace(/^\s*Rejei[çc][ãa]o\s*:\s*/i, '')
    .replace(/\(\s*\)/g, '')
    .replace(/\s+([,.;:])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** Junta linhas quebradas do PDF e devolve frases candidatas. */
export function frases(texto: string): string[] {
  const corrido = String(texto || '')
    .replace(/-\n(?=[a-zà-ú])/g, '')
    .replace(/\s*\n\s*/g, ' ')
    .replace(/\s{2,}/g, ' ')
    // "… VÁLIDA PARA 2026: a alíquota…" vira frase própria.
    .replace(/\s+V[ÁA]LIDA PARA (\d{4}):\s*/g, '. Para $1: ')
    // Código da rejeição da tabela antes da condição ("… calculado 015 Se informado…").
    .replace(/\s+\d{3}\s+(?=Se\s)/g, '. ')
    // Colunas da tabela coladas sem pontuação ("… inválida Se informado…",
    // "… no CCG Exceção: a RV…"): cada uma vira frase.
    .replace(/(?<=[A-Za-zà-ú)])\s+(Se\s+(?=[A-ZÀ-Úa-z(])|(?:Exce[çc](?:ão|ões)|Observa[çc](?:ão|ões)|Nota|Função)(?:\s+\d)?:)/g, '. $1')
    // Artigo citado no começo da frase sai (a resposta não lista fontes).
    .replace(/(^|[.;]\s+)\(Art\.[^)]{1,60}\)\s*/g, '$1');
  return corrido
    .split(/(?<=[.;!?])\s+(?=[A-ZÀ-Ú(\-–•])|\s+(?=[-–•]\s)|(?<=\.)\s+(?=\d+(?:[.,]\d+)?\s?%\s)/)
    .map((f) => cortarCauda(limparPrefixoTabela(f.replace(/^[-–•]\s*/, '').trim())))
    .filter(Boolean);
}

/**
 * Corta o pedaço de tabela que a extração do PDF grudou no fim da frase:
 * "… de acordo com a tabela abaixo: 01=Transferência…", "… valor. 103 I04
 * xProd Descrição…", "… RNTRC Facult 684 Rej…", "… preenchido F139 Se…".
 * Só corta se sobrar uma frase com pelo menos 40 caracteres.
 */
export function cortarCauda(f: string): string {
  const sinais = [
    /,?\s+(?:de acordo com|conforme)\s+(?:a\s+)?tabela abaixo\b.*$/i,
    /\s+[A-Z]{1,3}\d{2,3}[a-z]?(?:-\d{1,3})?\s+Se\b.*$/,
    /\s+\d{1,3}\s+[A-Z]{1,2}\d{2}[a-z]?\s+[a-z]\w*\s+[A-ZÀ-Ú].*$/,
    /\s+(?:Obrig|Facult)\s+\d{3}\b.*$/,
    /\s+Valida[çc][õo]es\s+de\s+[A-ZÀ-Ú].*$/,
    /\s+\d\s+(?:Total|Grupo|Identifica[çc][ãa]o|Informa[çc][õo]es)\b.*$/,
  ];
  let out = f;
  for (const re of sinais) {
    const m = out.match(re);
    if (m && m.index !== undefined && m.index >= 20) out = out.slice(0, m.index).replace(/[\s.,:;–-]+$/, '') + '.';
  }
  return out
    .replace(/\s+[A-Z]{1,2}\d{1,3}[a-z]?\.$/, '.') // id de campo no fim ("… incompatível GN17.")
    .replace(/\s+\d{3}\s+[a-z]\.?$/, '.') // código e alínea da tabela no fim ("… do CBS 024 a")
    .replace(/\(\s*,\s*/g, '(').replace(/,\s*\)/g, ')').replace(/\(\s*\)/g, '')
    .replace(/\s{2,}/g, ' ');
}

/**
 * Tira o começo de linha de tabela do leiaute colado na frase: id da regra
 * (I05.20, 9I03-10, 2B08-10, F65, HP17), modelos (55/65) e código de 3
 * dígitos, quando o que sobra é a condição ("Se informado...").
 */
export function limparPrefixoTabela(f: string): string {
  const m = f.match(/^(?:(?:[A-Z]{0,3}\d{0,2}[A-Z]{0,2}\d{1,3}[a-z]?(?:[.-]\d{1,3})?|\d{3}[a-z]?)\s+)?(?:\d{2}(?:\/\d{2})*\s+)?(?:[a-z]\s+)?(?=(?:Se|Rejeitar|Validar|Verificar|Informado|Obrigatório|Exceção|Observação)\b)/);
  return m && m[0] ? f.slice(m[0].length) : f;
}

/** Linha de tabela do leiaute colada pela extração do PDF. */
function linhaDeTabela(f: string): boolean {
  return /\b[A-Z]{1,3}\d{1,3}[a-z]?-\d{1,3}\b/.test(f) // id de regra (E16a-35)
    || /\S\s+Rejeitar\b/.test(f) // "Rejeitar" no meio: colunas coladas (G014 Rejeitar)
    || /\b\d{3}\s+Se\b/.test(f) // código da rejeição antes da condição
    || /\s\/\s\d{1,3}\s/.test(f) // célula de tabela ("Transporte Aéreo / 83")
    || /^\d{3}:/.test(f) // lista de outras rejeições ("516: Rejeição…")
    || /^Msg\b|\bDescrição Erro\b|\bEfeito Descrição\b|\bFunção:/.test(f) // cabeçalho da tabela
    || /\b\d{2}\/\d{2}\b/.test(f) // coluna de modelos (55/65)
    || (f.match(/\b[A-Z]{1,2}\d[A-Z]?\d{1,3}[a-z]?\b/g) || []).length >= 2 // vários ids de campo (P23, G1B08)
    || /(?:^|\s)\d\.\d\s+[A-ZÀ-Ú]/.test(f) // numeração de seção (5.3 Eliminação)
    || (f.match(/Rejeição:/g) || []).length >= 2 // lista de rejeições
    || /\b\d{3}\s+[a-z]?\s*(?:Se|VÁLIDA|Validar|Verificar)\b/.test(f) // número da regra antes da condição
    || /^(?:Projeto\b|Esta (?:NT|Nota Técnica|versão)\b|Sistemática de Cálculo\b)/.test(f) // cabeçalho ou texto sobre a própria NT
    || /\b(?:e|ou|de|da|do|ser|será|deverá ser|conforme|com|para|que)\.?$/.test(f) // frase cortada
    || /^[a-zà-ú]/.test(f) // começa no meio de outra frase
    || /^\d+\s+\d+\s/.test(f); // colunas numéricas no começo
}

/** Frase curta sem verbo: descrição de campo do leiaute, não explicação. */
function descricaoDeCampo(f: string): boolean {
  if (f.length >= 70) return false;
  return !/\b(?:é|são|está|estão|deve|devem|deverá|deverão|será|serão|pode|podem|poderá|ocorre|aplica|aplica-se|incide|incidem|informa|informar|informado|rejeita|rejeitar|não|há|tem|têm|fica|ficam|exige|exigem|permite|permitem|corresponde)\b/i.test(f);
}

/** Descarta pedaço de tabela, cabeçalho e frase sem conteúdo. */
export function fraseBoa(f: string): boolean {
  if (f.length < 40 || f.length > 420) return false;
  if (linhaDeTabela(f) || descricaoDeCampo(f)) return false;
  const palavras = f.split(/\s+/);
  if (palavras.length < 7) return false;
  const letras = (f.match(/[A-Za-zÀ-ú]/g) || []).length;
  const digitos = (f.match(/\d/g) || []).length;
  if (letras < f.length * 0.55 || digitos > f.length * 0.15) return false;
  const maiusculas = (f.match(/[A-ZÀ-Ú]/g) || []).length;
  if (maiusculas > letras * 0.45) return false; // cabeçalho em caixa-alta
  if (!/[a-zà-ú]{3,}\s+(?:[a-zà-ú]{2,}\s+){2,}/.test(f)) return false; // precisa de prosa
  if (/\.{4,}|_{3,}|\|/.test(f)) return false; // sumário, formulário, tabela
  if (/\b(?:Obrig|Rej|Ocor|Tam|Dec|Ele|Pai)\.(?:\s|$)/.test(f)) return false; // linha da tabela do leiaute
  if (/^\d+\s*[-–.)]/.test(f)) return false; // item de lista de códigos
  if (/(?:\b\d+\b\s+){3,}/.test(f)) return false; // colunas numéricas
  return true;
}

function finalizar(f: string): string {
  let t = f.trim().replace(/^[,;:\s]+/, '')
    .replace(/\(\s*,\s*/g, '(').replace(/,\s*\)/g, ')').replace(/\(\s*\)/g, '')
    .replace(/\((\w+)\)\s*\(\1\)/g, '($1)')
    .replace(/\.{2}(?!\.)/g, '.')
    .replace(/\s{2,}/g, ' ');
  if (!t) return t;
  t = t[0].toUpperCase() + t.slice(1);
  if (!/[.!?]$/.test(t)) t = t.replace(/[,;:]$/, '') + '.';
  return t;
}

function semelhantes(a: string, b: string): boolean {
  const A = new Set(normalizar(a).split(' ').filter((w) => w.length > 2));
  const B = new Set(normalizar(b).split(' ').filter((w) => w.length > 2));
  if (!A.size || !B.size) return false;
  let comum = 0;
  A.forEach((w) => { if (B.has(w)) comum += 1; });
  return comum / Math.min(A.size, B.size) >= 0.6;
}

// ---------------------------------------------------------------------------
// Resumo
// ---------------------------------------------------------------------------

/**
 * Até `max` frases: primeiro o que a regra oficial do código diz, depois a
 * síntese do cálculo, depois as frases das regras e normas que mais cobrem os
 * termos da pergunta.
 */
/** Dúvida publicada pelo analista tributário, com o rank da busca. */
export interface DuvidaAprovada {
  pergunta: string;
  resposta: string;
  rank?: number;
}

const textoDuvida = (d: string | DuvidaAprovada) => (typeof d === 'string' ? d : d.resposta || '');

/**
 * A dúvida publicada que responde a mesma pergunta: rank alto na busca, ou
 * pergunta gravada com metade ou mais dos termos da pergunta do usuário.
 */
export function duvidaQueResponde(pergunta: string, duvidas: (string | DuvidaAprovada)[] = []): DuvidaAprovada | null {
  let melhor: { d: DuvidaAprovada; nota: number } | null = null;
  duvidas.forEach((d) => {
    if (typeof d === 'string' || !d.resposta) return;
    const uu = ufsDoTexto(pergunta).ufs;
    const ug = ufsDoTexto(d.pergunta || '').ufs;
    if (uu.size && ug.size && ![...uu].some((u) => ug.has(u))) return; // outro estado
    const { ida, volta, hits } = coberturaDePerguntas(pergunta, d.pergunta || '');
    // A nota da busca sozinha não basta: "ICMS-ST na base do PIS" tem nota
    // alta para "base do ICMS" sem responder a pergunta.
    if (ida >= 0.75 && volta >= 0.4 && hits >= 2) {
      const nota = ida + volta + (d.rank || 0);
      if (!melhor || nota > melhor.nota) melhor = { d, nota };
    }
  });
  return melhor ? (melhor as { d: DuvidaAprovada }).d : null;
}

/**
 * Quanto da pergunta do usuário aparece na pergunta gravada (ida) e quanto da
 * pergunta gravada aparece na do usuário (volta).
 */
const UF_NOMES: Record<string, string> = {
  'acre': 'AC', 'alagoas': 'AL', 'amapa': 'AP', 'amazonas': 'AM', 'bahia': 'BA', 'ceara': 'CE', 'distrito federal': 'DF',
  'espirito santo': 'ES', 'goias': 'GO', 'maranhao': 'MA', 'mato grosso do sul': 'MS', 'mato grosso': 'MT',
  'minas gerais': 'MG', 'para': 'PA', 'paraiba': 'PB', 'parana': 'PR', 'pernambuco': 'PE', 'piaui': 'PI',
  'rio de janeiro': 'RJ', 'rio grande do norte': 'RN', 'rio grande do sul': 'RS', 'rondonia': 'RO', 'roraima': 'RR',
  'santa catarina': 'SC', 'sao paulo': 'SP', 'sergipe': 'SE', 'tocantins': 'TO',
};
const UF_SIGLAS = new Set(Object.values(UF_NOMES));

/** Estados citados por nome ou sigla, e o texto sem os nomes (para os termos). */
export function ufsDoTexto(texto: string): { ufs: Set<string>; resto: string } {
  let resto = normalizar(texto);
  const ufs = new Set<string>();
  Object.keys(UF_NOMES).sort((a, b) => b.length - a.length).forEach((nome) => {
    const re = new RegExp(`\\b${nome}\\b`, 'g');
    // "para" também é preposição: só conta como estado depois de "no/do/o".
    if (nome === 'para') {
      if (/\b(?:no|do|o|estado do) para\b/.test(resto)) { ufs.add('PA'); resto = resto.replace(/\b(no|do|o|estado do) para\b/g, '$1'); }
      return;
    }
    if (re.test(resto)) { ufs.add(UF_NOMES[nome]); resto = resto.replace(re, ' '); }
  });
  (texto.match(/\b[A-Z]{2}\b/g) || []).forEach((sg) => { if (UF_SIGLAS.has(sg)) ufs.add(sg); });
  return { ufs, resto };
}

export function coberturaDePerguntas(usuario: string, gravada: string): { ida: number; volta: number; hits: number } {
  const tu = termosDaPergunta(ufsDoTexto(usuario).resto);
  const tg = termosDaPergunta(ufsDoTexto(gravada).resto);
  const nu = normalizar(usuario);
  const ng = normalizar(gravada);
  const hits = tu.filter((t) => contemTermo(ng, t)).length;
  const volta = tg.length ? tg.filter((t) => contemTermo(nu, t)).length / tg.length : 0;
  return { ida: tu.length ? hits / tu.length : 0, volta, hits };
}

/** Dúvida que trata do mesmo assunto, mesmo sem responder a pergunta inteira. */
function duvidaRelacionada(pergunta: string, d: string | DuvidaAprovada): boolean {
  if (typeof d === 'string') return true;
  const { ida, hits } = coberturaDePerguntas(pergunta, d.pergunta || '');
  return ida >= 0.5 && hits >= 2;
}

// ---------------------------------------------------------------------------
// Contexto: documento, estado e regime citados na pergunta
// ---------------------------------------------------------------------------

const DOCS: [string, RegExp][] = [
  ['cteos', /\bCT-?e\s*OS\b/i],
  ['cte', /\bCT-?e\b(?!\s*OS)|\bconhecimento de transporte\b|\bDACTE\b|\btomador\b/i],
  ['mdfe', /\bMDF-?e\b|\bmanifesto\b|\bCIOT\b|\bRNTRC\b|\bpercurso\b|\bcondutor\b/i],
  ['bpe', /\bBP-?e\b|\bbilhete de passagem\b/i],
  ['nfse', /\bNFS-?e\b|\bnota fiscal de servi[cç]o\b|\bDPS\b/i],
  ['nf3e', /\bNF3-?e\b/i],
  ['nfcom', /\bNFCom\b/i],
  ['nfce', /\bNFC-?e\b|\bcupom\b/i],
  ['nfe', /\bNF-?e\b|\bnota fiscal eletr[oô]nica\b|\bDANFE\b/i],
];

/**
 * Estados citados numa frase das normas: por nome, ou sigla em contexto de
 * estado ("em SP", "UF de SP", lista "AL, AM, BA"). Sigla solta não conta:
 * SE, PE e ES aparecem em maiúsculas no meio das regras.
 */
function ufsNaFrase(f: string): Set<string> {
  const ufs = new Set<string>();
  const n = normalizar(f);
  Object.keys(UF_NOMES).forEach((nome) => {
    if (nome === 'para') { if (/\b(?:no|do|estado do) para\b/.test(n)) ufs.add('PA'); return; }
    if (new RegExp(`\\b${nome}\\b`).test(n)) ufs.add(UF_NOMES[nome]);
  });
  const sg = [...UF_SIGLAS].join('|');
  for (const m of f.matchAll(new RegExp(`\\b(?:em|na|no|UF(?: de)?|[Ee]stado de|para)\\s+(${sg})\\b`, 'g'))) ufs.add(m[1]);
  for (const m of f.matchAll(new RegExp(`\\b(${sg})(?=,\\s*(?:${sg})\\b)`, 'g'))) ufs.add(m[1]);
  return ufs;
}

/** Documentos citados num texto. */
export function documentosCitados(texto: string): Set<string> {
  const out = new Set<string>();
  DOCS.forEach(([d, re]) => { if (re.test(texto)) out.add(d); });
  return out;
}

/**
 * Documento da pergunta quando a pessoa não escolheu: o citado, ou NF-e (o
 * caso mais comum na ferramenta). CT-e OS e NFC-e entram junto com o irmão.
 */
export function inferirDocType(pergunta: string): string {
  return docCitado(pergunta) || 'nfe';
}

/** O documento que a pergunta cita, ou '' quando não cita nenhum. */
export function docCitado(pergunta: string): string {
  const d = documentosCitados(pergunta);
  for (const k of ['cteos', 'cte', 'mdfe', 'bpe', 'nfse', 'nf3e', 'nfcom', 'nfce', 'nfe']) if (d.has(k)) return k;
  return '';
}

const FAMILIA: Record<string, string[]> = { nfe: ['nfe', 'nfce'], nfce: ['nfe', 'nfce'], cte: ['cte', 'cteos'], cteos: ['cte', 'cteos'] };

/**
 * Filtro de frases que falam de outro documento, outro estado ou do Simples
 * Nacional quando a pergunta não fala disso.
 */
export function contextoForaDaPergunta(pergunta: string, docType?: string | null): (frase: string) => boolean {
  const doc = docType || inferirDocType(pergunta);
  const aceitos = new Set(FAMILIA[doc] || [doc]);
  const ufsPergunta = ufsDoTexto(pergunta).ufs;
  const simples = /simples nacional|optante|csosn|cgsn|\bmei\b|microempresa/i.test(pergunta);
  const tribPergunta = tributos(pergunta);
  return (f: string) => {
    const docs = documentosCitados(f);
    if (docs.size && ![...docs].some((d) => aceitos.has(d))) return true;
    const ufs = ufsNaFrase(f);
    if (ufs.size && (!ufsPergunta.size || ![...ufs].some((u) => ufsPergunta.has(u)))) return true;
    if (!simples && /\bSimples Nacional\b|\bCSOSN\b|\bgTribSN\b|\bCGSN\b/.test(f)) return true;
    // Pergunta sobre um tributo, frase só sobre outro: fora.
    if (tribPergunta.size) {
      const t = tributos(f);
      if (t.size && ![...t].some((x) => tribPergunta.has(x))) return true;
    }
    return false;
  };
}

export function montarResumo(m: Material, max = 6): string[] {
  const termos = termosDaPergunta(m.pergunta);
  const saida: string[] = [];
  const add = (f: string) => {
    const t = finalizar(comNomesAmigaveis(semReferencias(f)));
    if (t.length < 25 || saida.some((s) => semelhantes(s, t))) return;
    saida.push(t.length > 360 ? `${t.slice(0, 357).replace(/\s+\S*$/, '')}…` : t);
  };

  const foraDoCodigo = contextoForaDaPergunta(m.pergunta, m.docType);
  // 1. Regras oficiais do código citado: a mensagem e a primeira frase da regra.
  const porCodigo = new Map<string, MaterialRegra[]>();
  m.regrasDoCodigo.forEach((r) => {
    const c = String(r.codigo_rejeicao || '');
    porCodigo.set(c, [...(porCodigo.get(c) || []), r]);
  });
  porCodigo.forEach((regras, codigo) => {
    // Sem os marcadores do leiaute ([chNFe: 999…], [nItem: nnn]).
    const msg = semReferencias(regras[0].mensagem_oficial || '').replace(/\s*\[[^\]]*\]/g, '').replace(/^Rejeição:\s*/i, '').replace(/\.$/, '').trim();
    const fs0 = frases(regras[0].descricao_regra || '');
    const i0 = fs0.findIndex((f) => f.length >= 20 && !linhaDeTabela(f));
    if (msg) add(i0 >= 0 ? `A rejeição ${codigo} (${msg}) ocorre quando: ${fs0[i0]}` : `A rejeição ${codigo}: ${msg}.`);
    regras.slice(0, 3).forEach((r, k) => {
      const fs = k === 0 ? fs0.slice(i0 + 1) : frases(r.descricao_regra || '').slice(1);
      fs.slice(0, 2).filter((f) => fraseBoaApoio(f) && !foraDoCodigo(f)).forEach(add);
    });
  });

  // A resposta publicada para a mesma dúvida vem antes do resto, inteira.
  const resposta = duvidaQueResponde(m.pergunta, m.duvidas);
  if (resposta) frases(resposta.resposta).slice(0, 4).forEach(add);

  // Pergunta de cálculo: o exemplo calculado é a resposta. Frases soltas de
  // outras bases (IS, diferimento, PIS/Cofins) só confundem.
  if (m.calculo) { add(m.calculo); return saida.slice(0, max); }

  // 2. Frases das regras por termo e dos trechos, pela cobertura dos termos.
  const candidatas: { f: string; nota: number; ordem: number }[] = [];
  let ordem = 0;
  const fora = contextoForaDaPergunta(m.pergunta, m.docType);
  const avaliar = (texto: string, peso: number, regra: boolean) => {
    frases(texto).forEach((f) => {
      ordem += 1;
      if (!(regra ? fraseBoaApoio(f) : fraseBoa(f))) return;
      if (fora(f)) return;
      const n = normalizar(f);
      const hits = termos.filter((t) => contemTermo(n, t)).length;
      if (!hits || (termos.length >= 2 && hits < 2)) return;
      const cobertura = termos.length ? hits / termos.length : 0;
      if (termos.length >= 3 && cobertura < 0.6) return;
      candidatas.push({ f, nota: cobertura * 10 + peso - ordem * 0.001, ordem });
    });
  };
  (m.duvidas || []).filter((d) => d !== resposta && duvidaRelacionada(m.pergunta, d)).slice(0, 3)
    .forEach((d) => avaliar(textoDuvida(d), 2, true));
  m.regrasPorTermo.slice(0, 12).forEach((r) => avaliar(`${r.descricao_regra || ''}`, 1.5, true));
  m.trechos.slice(0, 8).forEach((t, i) => avaliar(t, 1 - i * 0.1, false));
  candidatas.sort((a, b) => b.nota - a.nota).forEach((c) => { if (saida.length < max) add(c.f); });

  return saida.slice(0, max);
}

// Regras oficiais já são prosa curta; aceita frases menores que as dos PDFs.
function fraseBoaRegra(f: string): boolean {
  return f.length >= 25 && f.length <= 420 && f.split(/\s+/).length >= 5 && !/\.{4,}|_{3,}/.test(f) && !/^\d+\s*[-–.)]/.test(f);
}

/**
 * Frase de regra relacionada (não do código citado): além do básico, recusa
 * linhas de tabela coladas pela extração do PDF e fragmentos sem prosa.
 */
export function fraseBoaApoio(f: string): boolean {
  if (!fraseBoaRegra(f) || f.length < 50 || linhaDeTabela(f) || descricaoDeCampo(f)) return false;
  return /[a-zà-ú]{3,}\s+(?:[a-zà-ú]{2,}\s+){2,}/.test(f);
}

function primeiraFrase(t?: string | null): string {
  const fs = frases(t || '');
  return fs.length ? fs[0] : '';
}

// ---------------------------------------------------------------------------
// Campos do CAVOK
// ---------------------------------------------------------------------------

/**
 * Campos do dicionário que a pergunta e o material tocam.
 *  - "afetado": a pergunta cita a tag ou o termo do campo, a regra oficial do
 *    código citado usa a tag, ou uma regra aprovada do catálogo aponta o campo.
 *  - "possivel": aparece em pelo menos duas regras/trechos relacionados.
 */
export function camposAfetados(m: Material, maxAfetados = 6, maxPossiveis = 4): CampoAfetado[] {
  const pergunta = m.pergunta || '';
  const perguntaNorm = normalizar(pergunta);
  const textosFortes = m.regrasDoCodigo.map((r) => `${r.mensagem_oficial || ''} ${r.descricao_regra || ''}`);
  const textosApoio = [
    ...(m.duvidas || []).slice(0, 3).map(textoDuvida),
    ...m.regrasPorTermo.slice(0, 12).map((r) => `${r.mensagem_oficial || ''} ${r.descricao_regra || ''}`),
    ...m.trechos.slice(0, 8),
  ];
  const fortesNorm = textosFortes.map(normalizar);
  const principais = m.regrasDoCodigo.map((r) => `${r.mensagem_oficial || ''} ${primeiraFrase(r.descricao_regra)}`);
  const apoioNorm = textosApoio.map(normalizar);

  // "forte" vem da pergunta, da regra do código citado e do catálogo; "apoio"
  // vem de regras e trechos relacionados e sozinho só chega a "possível".
  const pontos = new Map<number, { nota: number; apoio: number; tags: Set<string> }>();
  const somar = (i: number, nota: number, tag?: string, apoio = false) => {
    const p = pontos.get(i) || { nota: 0, apoio: 0, tags: new Set<string>() };
    // Sinal forte não soma (quatro regras repetindo a mesma exceção não fazem
    // o campo virar causa): vale o maior. Apoio soma, até chegar a "possível".
    if (apoio) p.apoio += nota;
    else p.nota = Math.max(p.nota, nota);
    if (tag) p.tags.add(tag);
    pontos.set(i, p);
  };

  CAMPOS.forEach((c, i) => {
    const termosNorm = c.termos.map(normalizar);
    // Pergunta
    c.tags.forEach((t) => { if (contemTag(pergunta, t)) somar(i, 3, t); });
    // Termo da pergunta ("exportação") aponta o campo; a tag principal vai junto,
    // para a resposta mostrar o nome técnico entre parênteses.
    if (termosNorm.some((t) => contemTermo(perguntaNorm, t))) somar(i, 3, c.tags.find((t) => !t.includes('/')));
    // Regra oficial do código citado: a condição principal (mensagem e
    // primeira frase) aponta o campo; as exceções só o tornam possível.
    textosFortes.forEach((tx, k) => {
      const principal = principais[k];
      const tagP = c.tags.find((t) => contemTagComoTag(principal, t));
      if (tagP) { somar(i, 3, tagP); return; }
      // Só o termo (sem a tag) na condição principal deixa o campo "possível":
      // "com redução de base de cálculo" numa lista de CSTs não é o campo da redução.
      if (termosNorm.some((t) => t.split(' ').length >= 2 && contemTermo(normalizar(principal), t))) { somar(i, 2); return; }
      const tag = c.tags.find((t) => contemTagComoTag(tx, t));
      if (tag) somar(i, 2, tag);
      else if (termosNorm.some((t) => t.split(' ').length >= 2 && contemTermo(fortesNorm[k], t))) somar(i, 2);
    });
    // Regras e trechos relacionados: no máximo 1 ponto por texto.
    textosApoio.forEach((tx, k) => {
      const tag = c.tags.find((t) => contemTagComoTag(tx, t));
      if (tag) somar(i, 1, tag, true);
      else if (termosNorm.some((t) => t.split(' ').length >= 2 && contemTermo(apoioNorm[k], t))) somar(i, 1, undefined, true);
    });
  });

  // Regras aprovadas do catálogo apontam tela e campo diretamente.
  m.regrasCavok.forEach((r) => {
    const label = normalizar(r.field_label || '');
    if (!label) return;
    const i = CAMPOS.findIndex((c) => normalizar(c.campo) === label && (!r.screen_key || c.tela === r.screen_key));
    if (i >= 0) somar(i, r.forte ? 3 : 1, undefined, !r.forte);
  });

  const lista: CampoAfetado[] = [];
  pontos.forEach((p, i) => {
    const c = CAMPOS[i];
    const grau = p.nota >= 3 ? 'afetado' : (p.nota >= 2 || p.apoio >= 2) ? 'possivel' : null;
    if (!grau) return;
    const tela = TELAS[c.tela] || { menu: c.tela, rota: '' };
    lista.push({ tela: c.tela, menu: tela.menu, rota: tela.rota, campo: c.campo, grau, tags: Array.from(p.tags).slice(0, 4), itens: Array.from(p.tags).slice(0, 4).map((t) => ({ tag: t, rotulo: rotuloDaTag(t) })), confirmar: !!c.confirmar, _nota: p.nota * 10 + p.apoio } as CampoAfetado & { _nota: number });
  });

  // Campos do catálogo que não estão no dicionário entram como estão.
  m.regrasCavok.forEach((r) => {
    if (!r.forte || !r.field_label || !r.screen_key) return;
    if (lista.some((c) => c.tela === r.screen_key && normalizar(c.campo) === normalizar(r.field_label || ''))) return;
    const tela = TELAS[r.screen_key] || { menu: r.screen_key, rota: '' };
    lista.push({ tela: r.screen_key, menu: tela.menu, rota: tela.rota, campo: r.field_label, grau: 'afetado', tags: [], itens: [], confirmar: false, _nota: 3 } as CampoAfetado & { _nota: number });
  });

  // Se a pergunta fala de um tributo, um campo "possível" de outro tributo é
  // ruído (ex.: perguntou de ICMS e o trecho citava IBS/CBS).
  const tributosPergunta = tributos(m.pergunta || '');
  const doOutroTributo = (c: CampoAfetado) => {
    if (!tributosPergunta.size) return false;
    const t = tributos([c.campo, ...c.tags].join(' '));
    return t.size > 0 && ![...t].some((x) => tributosPergunta.has(x));
  };

  const ordenar = (a: any, b: any) => b._nota - a._nota;
  const afetados = lista.filter((c) => c.grau === 'afetado').sort(ordenar).slice(0, maxAfetados);
  const possiveis = lista
    .filter((c) => c.grau === 'possivel' && c.tags.length > 0 && !doOutroTributo(c))
    .sort(ordenar).slice(0, maxPossiveis);
  return [...afetados, ...possiveis].map(({ _nota, ...c }: any) => c as CampoAfetado);
}

/** Famílias de tributo citadas num texto (por nome ou por tag do XML). */
export function tributos(texto: string): Set<string> {
  const t = String(texto || '');
  const out = new Set<string>();
  if (/\bIBS|\bCBS|cClassTrib|IBSCBS|IBSUF|IBSMun|\bIS\b|imposto seletivo/i.test(t)) out.add('ibscbs');
  if (/ICMS|\bFCP|\bDIFAL|\bST\b|substitui[cç][aã]o tribut|\bvBC\b|\bpRedBC|\bCSOSN|cBenef|benef[ií]cio fiscal/i.test(t)) out.add('icms');
  if (/\bIPI\b|\bcEnq|vIPI|pIPI/.test(t)) out.add('ipi');
  if (/\bPIS\b|COFINS|vPIS|vCOFINS/i.test(t)) out.add('piscofins');
  return out;
}

/**
 * Termos mais específicos da pergunta, na forma escrita (com acento), para
 * buscar regras por texto com ilike.
 */
export function termosParaBusca(pergunta: string, max = 4): string[] {
  const vistos = new Set<string>();
  const out: string[] = [];
  for (const w of String(pergunta || '').toLowerCase().split(/[^a-z0-9à-úç]+/i)) {
    const n = normalizar(w);
    if (n.length < 4 || STOP.has(n) || /^\d+$/.test(n) || vistos.has(n)) continue;
    vistos.add(n);
    out.push(w);
  }
  return out.sort((a, b) => b.length - a.length).slice(0, max);
}

// Telas de cada documento (cadastros comuns — cliente, sede, serviço — valem
// para todos). CT-e não usa a tela de parametrização da NF-e, e vice-versa.
const TELAS_POR_DOC: Record<string, string[]> = {
  nfe: ['nfe', 'tabela2', 'documentoimportacao', 'pedido'],
  nfce: ['nfe', 'tabela2', 'pedido'],
  cte: ['cte', 'cteos', 'cteaero'],
  cteos: ['cteos', 'cte', 'cteaero'],
  mdfe: ['mdfe'],
  nfse: ['nfse', 'nfsenacional'],
};
const TELAS_COMUNS = ['cliente', 'sede', 'servico'];

/** O campo é de uma tela do documento (ou de um cadastro comum)? */
export function campoDoDocumento(c: CampoAfetado, docType: string | null | undefined): boolean {
  const telas = docType ? TELAS_POR_DOC[docType] : null;
  return !telas || telas.includes(c.tela) || TELAS_COMUNS.includes(c.tela);
}

/**
 * Campos do CAVOK que a resposta da IA cita pela tag ("Valor a receber (vRec)"),
 * nas telas do documento. Completa a lista quando o material não trazia a tag
 * mas a IA a explicou (ex.: rejeição de CT-e → CTe - OS e CTe Aéreo).
 */
export function camposCitadosNaResposta(texto: string, docType: string | null | undefined, max = 6): CampoAfetado[] {
  const tags = new Set([...String(texto || '').matchAll(/\(([a-zA-Z][A-Za-z0-9]{2,})\)/g)].map((m) => m[1]));
  if (!tags.size) return [];
  const out: CampoAfetado[] = [];
  // Os campos curados e o dicionário completo das telas (sem repetir).
  const extra = (dicionario as unknown as { campos_dicionario?: { tela: string; campo: string; tags: string[]; confirmar?: boolean }[] }).campos_dicionario || [];
  const todos: { tela: string; campo: string; tags: string[]; confirmar?: boolean }[] = [...CAMPOS, ...extra];
  todos.forEach((c) => {
    if (out.some((x) => x.tela === c.tela && x.campo === c.campo)) return;
    const achadas = (c.tags || []).filter((t) => tags.has(t));
    if (!achadas.length) return;
    const tela = TELAS[c.tela] || { menu: c.tela, rota: '' };
    const campo: CampoAfetado = {
      tela: c.tela, menu: tela.menu, rota: tela.rota, campo: c.campo, grau: 'afetado',
      tags: achadas.slice(0, 4), itens: achadas.slice(0, 4).map((t) => ({ tag: t, rotulo: rotuloDaTag(t) })), confirmar: !!c.confirmar,
    };
    if (campoDoDocumento(campo, docType)) out.push(campo);
  });
  return out.slice(0, max);
}
