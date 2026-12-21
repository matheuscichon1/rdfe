import { HStack, VStack } from '@astryxdesign/core/Stack';
import { Grid } from '@astryxdesign/core/Grid';
import { Text } from '@astryxdesign/core/Text';
import { ProgressBar } from '@astryxdesign/core/ProgressBar';
import { dataBr, decimal, docNome, milhar } from '../../compartilhado/formato';
import { ou, useCarregar } from '../../compartilhado/useCarregar';
import { usePainel } from '../contexto';
import { Nota, Numeros, Secao, Subtitulo } from '../ui';

export const NOMES_USO: Record<string, string> = {
  validar_rejeicao: 'Rejeições coladas', validar_documento: 'JSON validados', validar_xml: 'XML validados',
  retorno_sefaz: 'Retornos da SEFAZ', lote: 'Lotes', perguntar: 'Perguntas', buscar_web: 'Buscas na web',
  cadastro: 'Cadastros auditados', conserto: 'Consertos pelo CAVOK', pre_validar: 'Pré-validações pelo CAVOK',
  correcao: 'Painéis de correção abertos', notas_tecnicas: 'Notas Técnicas abertas', reforma: 'Reforma tributária',
};

type Versao = { versao: string; data: string } | null;
async function versaoTabela(arquivo: string): Promise<Versao> {
  try {
    const r = await fetch(arquivo, { cache: 'no-cache' });
    if (!r.ok) return null;
    const d = await r.json();
    if (d.ufs) {
      const ufs = Object.entries(d.ufs as Record<string, { aliquota_interna: number; conferida_em?: string }>);
      const datas = ufs.map(([, u]) => u.conferida_em).filter(Boolean).sort() as string[];
      return { versao: ufs.map(([k, u]) => `${k} ${u.aliquota_interna}%`).join(', ') || 'nenhuma UF', data: datas[0] || '' };
    }
    return { versao: d.versao || d.ato || '', data: d.baixada_em || d.publicada || '' };
  } catch {
    return null;
  }
}

type SaudeBase = {
  normas?: { vigentes?: number; notas_tecnicas?: number; outras?: number; ultima_coleta?: string };
  duvidas?: { aprovadas?: number; pendentes?: number };
  para_revisar?: number; lacunas_abertas?: number;
  prova?: { nota?: number; quando?: string } | null;
  analista?: { rodadas_7_dias?: number; ultima?: string };
  regras_por_documento?: Record<string, number>;
  pauta?: { tema: string; itens: number; minimo: number; faltam: number }[];
  uso_30_dias?: Record<string, number>;
  uso_por_dia?: { dia: string; n: number }[];
};

export function Saude() {
  const { sb } = usePainel();
  const { carga } = useCarregar(async () => {
    const [d, ncm, cest, cct, uf] = await Promise.all([
      ou(sb.rpc('saude_base')),
      versaoTabela('data/ncm.json'), versaoTabela('data/cest.json'), versaoTabela('data/cclasstrib.json'), versaoTabela('data/uf.json'),
    ]);
    if (!d) throw new Error('resposta vazia');
    return { d: d as SaudeBase, tabelas: [['NCM', ncm], ['CEST', cest], ['Classificação tributária (cClassTrib)', cct], ['Alíquota interna por UF', uf]] as [string, Versao][] };
  }, []);
  return (
    <Secao
      titulo="Saúde da base"
      intro="O tamanho de cada parte da base, onde ela ainda está fraca e de quando são as tabelas usadas na validação."
      carga={carga}
      erro={(m) => `A saúde da base não carregou: ${m}. Ela depende da migration 018 em produção.`}
    >
      {({ d, tabelas }) => {
        const n = d.normas ?? {};
        const regras = Object.entries(d.regras_por_documento ?? {}).filter(([doc]) => !['bpe', 'nfce'].includes(doc.toLowerCase())).sort((a, b) => b[1] - a[1]);
        const uso = Object.entries(d.uso_30_dias ?? {}).sort((a, b) => b[1] - a[1]);
        const totalUso = uso.reduce((t, [, v]) => t + Number(v), 0);
        const dias = d.uso_por_dia ?? [];
        const maxDia = Math.max(1, ...dias.map((x) => Number(x.n)));
        return (
          <VStack gap={5}>
            <Numeros itens={[
              { rotulo: 'Normas vigentes', valor: n.vigentes ?? 0, detalhe: `${n.notas_tecnicas ?? 0} Notas Técnicas, ${n.outras ?? 0} outras; última coleta ${dataBr(n.ultima_coleta)}` },
              { rotulo: 'Respostas do analista', valor: d.duvidas?.aprovadas ?? 0, detalhe: `${d.duvidas?.pendentes ?? 0} esperando revisão` },
              { rotulo: 'Para reconferir', valor: d.para_revisar ?? 0, detalhe: 'respostas de cronograma com mais de 60 dias' },
              { rotulo: 'Perguntas na fila', valor: d.lacunas_abertas ?? 0, detalhe: 'sem resposta ou reprovadas' },
              { rotulo: 'Última prova da IA', valor: d.prova?.nota != null ? decimal(d.prova.nota) : '–', detalhe: d.prova ? dataBr(d.prova.quando) : 'a rodada noturna ainda não gravou' },
              { rotulo: 'Rodadas do analista', valor: d.analista?.rodadas_7_dias ?? 0, detalhe: `nos últimos 7 dias; última ${dataBr(d.analista?.ultima)}` },
            ]} />
            <Grid columns={{ minWidth: 280, max: 3, repeat: 'fit' }} gap={6}>
              <VStack gap={3}>
                <Subtitulo>Pauta do analista</Subtitulo>
                <Nota>Temas que toda base fiscal precisa cobrir. O analista pesquisa primeiro os que estão abaixo do mínimo.</Nota>
                {(d.pauta ?? []).map((t) => (
                  <ProgressBar
                    key={t.tema}
                    label={t.tema}
                    value={Math.min(t.itens, t.minimo)}
                    max={t.minimo}
                    variant={t.faltam > 0 ? 'warning' : 'success'}
                    hasValueLabel
                    formatValueLabel={() => `${t.itens} de ${t.minimo}${t.faltam > 0 ? `, faltam ${t.faltam}` : ''}`}
                  />
                ))}
              </VStack>
              <VStack gap={3}>
                <Subtitulo>Regras oficiais por documento</Subtitulo>
                <ListaValores itens={regras.map(([doc, v]) => [docNome(doc), milhar(v)])} vazio="Nenhuma regra carregada." />
                <Subtitulo>Tabelas da validação</Subtitulo>
                <ListaValores itens={tabelas.map(([nome, t]) => [nome, t ? t.versao || dataBr(t.data) : 'não carregou', t?.data ? `atualizada em ${dataBr(t.data)}` : undefined])} vazio="" />
              </VStack>
              <VStack gap={3}>
                <Subtitulo>Uso nos últimos 30 dias</Subtitulo>
                <Nota>Contagem anônima: só o recurso e o dia, sem o texto consultado. Conta também quem usa sem login.</Nota>
                {totalUso ? (
                  <>
                    <ListaValores itens={uso.map(([tipo, v]) => [NOMES_USO[tipo] || tipo, milhar(v)])} vazio="" />
                    <div className="admin-dias" role="img" aria-label={`Uso por dia nos últimos 30 dias, total ${totalUso}`}>
                      {dias.map((x) => (
                        <span key={x.dia} style={{ height: `${Math.max(4, Math.round((100 * Number(x.n)) / maxDia))}%` }} title={`${dataBr(x.dia)}: ${x.n}`} />
                      ))}
                    </div>
                  </>
                ) : <Nota>Nenhum uso registrado ainda. A contagem começa assim que alguém usar o revisor automático nesta versão.</Nota>}
              </VStack>
            </Grid>
          </VStack>
        );
      }}
    </Secao>
  );
}

function ListaValores({ itens, vazio }: { itens: [string, string, string?][]; vazio: string }) {
  if (!itens.length) return vazio ? <Nota>{vazio}</Nota> : null;
  return (
    <VStack gap={2} as="ul" className="admin-lista-limpa">
      {itens.map(([rot, val, det]) => (
        <VStack key={rot} as="li" gap={0.5}>
          <HStack hAlign="between" gap={3}>
            <Text color="secondary">{rot}</Text>
            <Text weight="semibold" hasTabularNumbers>{val}</Text>
          </HStack>
          {det && <Text type="supporting" color="secondary">{det}</Text>}
        </VStack>
      ))}
    </VStack>
  );
}
