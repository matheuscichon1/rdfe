/**
 * Painel "Reforma tributária" da Base normativa: cClassTrib, simulador 2026–2033 e calendário.
 * @input  FiscalCore (fiscal-core.js), carregarTabelaCClassTrib, apiFetch e semBpe do chat antigo; evento cavok:reforma.
 * @output Portal em #tabPanelReforma.
 * @position Etapa 3 da migração do chat. As regras fiscais continuam no FiscalCore.
 */
import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Selector } from '@astryxdesign/core/Selector';
import { NumberInput } from '@astryxdesign/core/NumberInput';
import { Switch } from '@astryxdesign/core/Switch';
import { Card } from '@astryxdesign/core/Card';
import { Token } from '@astryxdesign/core/Token';
import { Grid } from '@astryxdesign/core/Grid';
import { Table } from '@astryxdesign/core/Table';
import { List, ListItem } from '@astryxdesign/core/List';

type CClass = {
  cClassTrib: string; cst: string; nome?: string; tipoAliquota?: string; pRedIBS?: number; pRedCBS?: number;
  lc214?: string; dFimVig?: string; tribRegular?: boolean; docs: string[];
};
type Tabela = { versao: string; publicada: string; cst: { cst: string; descricao: string }[] };
type Ano = { ano: number; vICMS: number; vISS: number; vPisCofins: number; vCBS: number; vIBS: number; pCBS: number; pIBS: number; total: number; destaqueTeste?: number; nota: string };
type Evento = { data: string; ambiente: string; nt: string; versao?: string; doc_types: string[]; regras: { codigo?: string; regra?: string }[]; __soBpe?: boolean };

type Legado = {
  FiscalCore: {
    buscarCClassTrib(t: string, f: { cst: string; doc: string }): CClass[];
    simularTransicao(p: Record<string, number>): Ano[];
    brl(n: number): string;
  };
  carregarTabelaCClassTrib(): Promise<Tabela>;
  apiFetch(path: string): Promise<{ eventos?: Evento[] }>;
  semBpe(e: Evento): Evento;
};
const legado = () => window as unknown as Legado;

const TODOS = 'todos';
const NOMES_DOC: Record<string, string> = { NFe: 'NF-e', NFCe: 'NFC-e', CTe: 'CT-e', CTeOS: 'CT-e OS', BPe: 'BP-e', NFSe: 'NFS-e', NF3e: 'NF3e', NFCom: 'NFCom', NFAg: 'NFAg', NFGas: 'NFGas', NFeABI: 'NF-e ABI' };
const NOMES_CAL: Record<string, string> = { nfe: 'NF-e', nfce: 'NFC-e', cte: 'CT-e', cteos: 'CT-e OS', bpe: 'BP-e', mdfe: 'MDF-e', gtve: 'GTV-e', nfse: 'NFS-e' };
const pct = (n: number | string) => `${String(n).replace('.', ',')}%`;
const dataBr = (iso: string) => iso.split('-').reverse().join('/');
const MAX = 60;

function CClassTrib({ tabela, erro }: { tabela: Tabela | null; erro: string }) {
  const [termo, setTermo] = useState('');
  const [cst, setCst] = useState(TODOS);
  const [doc, setDoc] = useState(TODOS);
  const achados = useMemo(
    () => (tabela ? legado().FiscalCore.buscarCClassTrib(termo, { cst: cst === TODOS ? '' : cst, doc: doc === TODOS ? '' : doc }) : []),
    [tabela, termo, cst, doc],
  );
  const status = erro
    ? `Não deu para carregar a tabela de cClassTrib (${erro}). Recarregue a página.`
    : !tabela
      ? 'Carregando a tabela de cClassTrib…'
      : achados.length
        ? `${achados.length} ${achados.length === 1 ? 'código' : 'códigos'}${achados.length > MAX ? `; mostrando os ${MAX} primeiros` : ''}. Fonte: ${tabela.versao}, publicada em ${dataBr(tabela.publicada)}.`
        : 'Nenhum código com esses filtros. Tente outro termo ou tire o filtro de documento.';
  return (
    <section className="reforma-secao">
      <Heading level={3}>Classificação tributária (cClassTrib)</Heading>
      <Text type="supporting">Qual cClassTrib usar com cada CST do IBS/CBS e em quais documentos ele vale, pela tabela oficial do Portal da NF-e. A validação do XML usa a mesma tabela.</Text>
      <Grid columns={{ minWidth: 180 }} gap={2}>
        <Selector label="CST" value={cst} onChange={(v) => setCst(v ?? TODOS)}
          options={[{ value: TODOS, label: 'Todos os CST' }, ...(tabela?.cst ?? []).map((c) => ({ value: c.cst, label: `${c.cst} · ${c.descricao}` }))]} />
        <Selector label="Documento" value={doc} onChange={(v) => setDoc(v ?? TODOS)}
          options={[{ value: TODOS, label: 'Todos os documentos' }, ...['NFe', 'NFCe', 'CTe', 'CTeOS', 'NFSe', 'NF3e', 'NFCom'].map((d) => ({ value: d, label: NOMES_DOC[d] }))]} />
        <TextInput type="search" label="Buscar cClassTrib" placeholder="Ex.: 200034 ou alimentos" value={termo} onChange={setTermo} />
      </Grid>
      <p className="painel-intro" aria-live="polite">{status}</p>
      <List hasDividers>
        {achados.slice(0, MAX).map((c) => {
          const red = c.pRedIBS || c.pRedCBS ? `Redução: IBS ${pct(c.pRedIBS ?? 0)}, CBS ${pct(c.pRedCBS ?? 0)}.` : '';
          const detalhe = [
            c.tipoAliquota ? `${c.tipoAliquota}.` : '',
            red,
            c.lc214 ? `LC 214/2025, ${c.lc214}.` : '',
            c.dFimVig ? `Vigente até ${dataBr(c.dFimVig)}.` : '',
            c.tribRegular ? 'Tributação regular: IBS e CBS com alíquota zero no documento.' : '',
          ].filter(Boolean).join(' ');
          return (
            <ListItem
              key={c.cClassTrib}
              itemKey={c.cClassTrib}
              align="start"
              startContent={<span className="cc-codigo" data-cclass={c.cClassTrib}>{c.cClassTrib}</span>}
              label={<span>{c.nome}</span>}
              description={
                <span className="cc-desc">
                  <Text type="supporting">{detalhe}</Text>
                  <Text type="supporting">Vale em: {c.docs.length ? c.docs.map((d) => NOMES_DOC[d] || d).join(', ') : 'nenhum documento fiscal eletrônico'}</Text>
                </span>
              }
              endContent={<Token label={`CST ${c.cst}`} size="sm" />}
            />
          );
        })}
      </List>
    </section>
  );
}

const CAMPOS = [
  ['valor', 'Valor da operação (R$)', 1000],
  ['icms', 'ICMS atual (%)', 18],
  ['iss', 'ISS atual (%)', 0],
  ['pisCofins', 'PIS + COFINS (%)', 9.25],
  ['refCBS', 'Referência da CBS (%)', 8.8],
  ['refIBS', 'Referência do IBS (%)', 17.7],
] as const;

function Simulador() {
  const [p, setP] = useState<Record<string, number>>(() => Object.fromEntries(CAMPOS.map(([k, , v]) => [k, v])));
  const FC = legado().FiscalCore;
  const anos = useMemo(() => FC.simularTransicao(p), [FC, p]);
  const b = (n: number) => FC.brl(n);
  return (
    <section className="reforma-secao">
      <Heading level={3}>Simulador da transição 2026–2033</Heading>
      <Text type="supporting">Carga sobre um mesmo valor, ano a ano. As alíquotas de referência de CBS e IBS ainda dependem de resolução do Senado: os valores abaixo são só um ponto de partida, troque pelos seus.</Text>
      <Grid columns={{ minWidth: 160 }} gap={2}>
        {CAMPOS.map(([k, rotulo]) => (
          <NumberInput key={k} label={rotulo} min={0} step={0.01} value={p[k]} onChange={(v) => setP((x) => ({ ...x, [k]: Number.isFinite(v) ? v : 0 }))} />
        ))}
      </Grid>
      <div className="sim-tabela" id="simTabela">
        <Table
          data={anos.map((a) => ({ ...a, id: a.ano }))}
          columns={[
            { key: 'ano', header: 'Ano', width: { type: 'pixel', value: 64 }, renderCell: (a: Ano) => <span data-ano={a.ano}>{a.ano}</span> },
            { key: 'icms', width: { type: 'pixel', value: 110 }, header: 'ICMS + ISS', renderCell: (a: Ano) => b(a.vICMS + a.vISS) },
            { key: 'pis', width: { type: 'pixel', value: 110 }, header: 'PIS/COFINS', renderCell: (a: Ano) => b(a.vPisCofins) },
            { key: 'cbs', width: { type: 'pixel', value: 110 }, header: 'CBS', renderCell: (a: Ano) => <>{b(a.vCBS)}<br /><small>{pct(a.pCBS)}</small></> },
            { key: 'ibs', width: { type: 'pixel', value: 110 }, header: 'IBS', renderCell: (a: Ano) => <>{b(a.vIBS)}<br /><small>{pct(a.pIBS)}</small></> },
            { key: 'total', width: { type: 'pixel', value: 110 }, header: 'Carga', renderCell: (a: Ano) => <><b>{b(a.total)}</b>{a.destaqueTeste ? <><br /><small>+ {b(a.destaqueTeste)} de teste</small></> : null}</> },
            { key: 'nota', width: { type: 'pixel', value: 260 }, header: 'O que muda', renderCell: (a: Ano) => a.nota },
          ]}
        />
      </div>
      <p className="laudo-nota">Cronograma da EC 132/2023 (ADCT, arts. 125 a 133) e da LC 214/2025 (arts. 343 a 346). Todos os tributos calculados sobre o mesmo valor, sem cálculo "por dentro": serve para comparar a carga entre os anos, não para emitir nota. Em 2026 a CBS e o IBS de teste aparecem à parte, porque são compensáveis com PIS/COFINS.</p>
    </section>
  );
}

function Calendario({ ativo }: { ativo: boolean }) {
  const [doc, setDoc] = useState(TODOS);
  const [passadas, setPassadas] = useState(false);
  const [res, setRes] = useState<{ eventos: Evento[] } | { erro: string } | null>(null);
  useEffect(() => {
    if (!ativo) return;
    let vivo = true;
    setRes(null);
    const dt = doc === TODOS ? '' : doc;
    legado().apiFetch(`/calendario${dt ? `?doc_type=${encodeURIComponent(dt)}` : ''}`)
      .then((r) => vivo && setRes({ eventos: r.eventos || [] }))
      .catch((e: Error) => vivo && setRes({ erro: e.message }));
    return () => { vivo = false; };
  }, [ativo, doc]);

  const hoje = new Date().toISOString().slice(0, 10);
  const eventos = res && 'eventos' in res
    ? res.eventos.map(legado().semBpe).filter((e) => !e.__soBpe && (passadas || e.data >= hoje))
    : [];
  const status = !res
    ? 'Carregando o calendário...'
    : 'erro' in res
      ? `Não deu para carregar o calendário: ${res.erro}`
      : eventos.length
        ? `${eventos.length} ${eventos.length === 1 ? 'data' : 'datas'}${passadas ? '' : ' a partir de hoje'}.`
        : passadas
          ? 'Nenhuma data encontrada nas NTs vigentes.'
          : 'Nenhuma data futura nas NTs vigentes. Marque "Mostrar datas que já passaram" para ver o histórico.';
  return (
    <section className="reforma-secao">
      <Heading level={3}>Calendário de implantação</Heading>
      <Text type="supporting">Datas em que regras novas passam a valer em homologação e em produção, lidas do texto das Notas Técnicas vigentes.</Text>
      <Grid columns={{ minWidth: 200 }} gap={2}>
        <Selector label="Documento" value={doc} onChange={(v) => setDoc(v ?? TODOS)}
          options={[{ value: TODOS, label: 'Todos os documentos' }, ...['nfe', 'nfce', 'cte', 'mdfe'].map((d) => ({ value: d, label: NOMES_CAL[d] }))]} />
        <Switch label="Mostrar datas que já passaram" value={passadas} onChange={setPassadas} />
      </Grid>
      <p className="painel-intro" aria-live="polite">{status}</p>
      <List hasDividers>
        {eventos.map((e, i) => {
          const regras = e.regras.slice(0, 12).map((r) => [r.codigo && `rejeição ${r.codigo}`, r.regra && `regra ${r.regra}`].filter(Boolean).join(', ')).join('; ');
          const producao = e.ambiente === 'produção';
          return (
            <ListItem
              key={`${e.data}-${e.nt}-${e.ambiente}-${i}`}
              align="start"
              startContent={<span className="cal-data" data-cal-data={e.data}>{dataBr(e.data)}</span>}
              label={<span><Token label={producao ? 'Produção' : 'Homologação'} color={producao ? 'red' : 'blue'} size="sm" /> {e.nt}{e.versao ? ` v${e.versao}` : ''} ({e.doc_types.map((d) => NOMES_CAL[d] || d).join(', ')})</span>}
              description={regras ? `${regras}${e.regras.length > 12 ? ` e mais ${e.regras.length - 12}` : ''}` : undefined}
            />
          );
        })}
      </List>
    </section>
  );
}

function Painel() {
  const [ativo, setAtivo] = useState(false);
  const [tabela, setTabela] = useState<Tabela | null>(null);
  const [erro, setErro] = useState('');
  useEffect(() => {
    const abrir = () => setAtivo(true);
    window.addEventListener('cavok:reforma', abrir);
    return () => window.removeEventListener('cavok:reforma', abrir);
  }, []);
  useEffect(() => {
    if (!ativo || tabela) return;
    legado().carregarTabelaCClassTrib().then(setTabela, (e: Error) => setErro(e.message));
  }, [ativo, tabela]);
  if (!ativo) return null;
  return (
    <Card padding={4} className="reforma-cartao">
      <CClassTrib tabela={tabela} erro={erro} />
      <Simulador />
      <Calendario ativo={ativo} />
    </Card>
  );
}

export function Reforma() {
  const alvo = document.getElementById('tabPanelReforma');
  return alvo ? createPortal(<Painel />, alvo) : null;
}
