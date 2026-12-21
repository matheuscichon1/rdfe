// Nome amigável de cada tag do XML (data/cavok-campos.json). Nas respostas
// nenhuma tag aparece sozinha: sempre "Nome no CAVOK (tag)".
type Dic = { rotulos: Record<string, string>; re: RegExp | null };
const DIC: Dic = { rotulos: {}, re: null };

const norm = (t: string) =>
  t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '');

export const dicionarioPronto: Promise<void> = fetch('data/cavok-campos.json')
  .then((r) => (r.ok ? r.json() : null))
  .then((d: { rotulos?: Record<string, string> } | null) => {
    if (!d?.rotulos) return;
    const rotulos = d.rotulos;
    const tags = Object.keys(rotulos)
      .filter((t) => norm(rotulos[t]) !== norm(t))
      .sort((a, b) => b.length - a.length);
    DIC.rotulos = rotulos;
    DIC.re = tags.length
      ? new RegExp(`(?:(?<![A-Za-zÀ-ú])([oaOA]|[Gg]rupo|[Cc]ampo|[Tt]ag|[Aa]o|[àÀ]|[DdNn][oa]|[Pp]el[oa])\\s+)?(?<![A-Za-z0-9_])(${tags.join('|')})(?![A-Za-z0-9_])`, 'g')
      : null;
  })
  .catch(() => {});

// "ao CST" vira "à Situação Tributária (CST)": a contração segue o gênero do nome.
const CONTRACOES: Record<string, [string, string]> = {
  ao: ['ao', 'à'], 'à': ['ao', 'à'], do: ['do', 'da'], da: ['do', 'da'],
  no: ['no', 'na'], na: ['no', 'na'], pelo: ['pelo', 'pela'], pela: ['pelo', 'pela'],
};
const FEMININOS = new Set(['base', 'chave', 'serie', 'uf', 'unidade', 'classe', 'forma', 'origem', 'finalidade',
  'quantidade', 'modalidade', 'natureza', 'data', 'aliquota', 'situacao', 'classificacao', 'inscricao', 'reducao',
  'descricao', 'identificacao', 'razao', 'operacao', 'presenca']);

function feminino(rotulo: string) {
  const w = norm(String(rotulo || '').split(/\s+/)[0]);
  if (FEMININOS.has(w)) return true;
  return /(cao|dade|gem|ura|ncia|a)$/.test(w) && !/^(sistema|programa|tema|esquema|dia)$/.test(w);
}

export function comNomesAmigaveis(texto: unknown): string {
  const src = String(texto ?? '');
  if (!DIC.re) return src;
  const vistas = new Set<string>();
  const uma = (tag: string, iTag: number, s: string) => {
    if (s.slice(iTag - 1, iTag) === '(' && s.slice(iTag + tag.length, iTag + tag.length + 1) === ')') { vistas.add(tag); return tag; }
    const rotulo = DIC.rotulos[tag].replace(/\s*\(%\)$/, '');
    if (vistas.has(tag)) return rotulo;
    vistas.add(tag);
    return `${rotulo} (${tag})`;
  };
  // "o pCBS" perde o artigo; "grupo gIBSCBS" perde a palavra repetida no rótulo.
  return src.replace(DIC.re, (todo: string, antes: string | undefined, tag: string, pos: number, s: string) => {
    const iTag = pos + todo.length - tag.length;
    const r = uma(tag, iTag, s);
    if (r === tag) return todo;
    const c = antes && CONTRACOES[antes.toLowerCase()];
    if (antes && c) {
      const forma = feminino(DIC.rotulos[tag]) ? c[1] : c[0];
      return `${antes[0] === antes[0].toUpperCase() ? forma[0].toUpperCase() + forma.slice(1) : forma} ${r}`;
    }
    if (antes && !/^[oaOA]$/.test(antes) && !DIC.rotulos[tag].toLowerCase().startsWith(antes.toLowerCase())) return `${antes} ${r}`;
    return r;
  });
}
