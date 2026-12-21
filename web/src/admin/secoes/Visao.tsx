import { ou, useCarregar } from '../../compartilhado/useCarregar';
import { usePainel } from '../contexto';
import { Nota, Numeros, Secao, Subtitulo, Tabela, simNao } from '../ui';
import { VStack } from '@astryxdesign/core/Stack';

type Linha = { cod: string; consultas: number; tem_regra: boolean; solucoes: number };
type Gerencial = {
  dias: number; consultas: number; validacoes: number; perguntas: number; usuarios: number;
  perguntas_sem_base: number;
  feedback?: { total?: number; resolveu?: number; mediana_minutos?: number | null };
  solucoes?: { total?: number; novas?: number };
  top_rejeicoes?: Linha[]; lacunas?: Linha[];
};

const colunas = [
  { key: 'cod', header: 'Rejeição' },
  { key: 'consultas', header: 'Consultas', align: 'end' as const },
  { key: 'tem_regra', header: 'Regra na base', renderCell: (l: Linha) => simNao(l.tem_regra) },
  { key: 'solucoes', header: 'Soluções', align: 'end' as const },
];

export function Visao() {
  const { sb, dias } = usePainel();
  const { carga } = useCarregar(async () => {
    const d = await ou(sb.rpc('painel_gerencial', { p_dias: dias }));
    if (!d) throw new Error('o painel voltou vazio. Recarregue a página; se continuar, confira se a sua conta ainda é de revisor ou admin');
    return d as Gerencial;
  }, [dias]);
  return (
    <Secao titulo="Visão geral" carga={carga} erro={(m) => `O painel não carregou: ${m}`}>
      {(p) => {
        const fb = p.feedback ?? {};
        const taxa = fb.total ? Math.round((100 * (fb.resolveu ?? 0)) / fb.total) : null;
        const med = fb.mediana_minutos == null ? null : Number(fb.mediana_minutos);
        const tempo = med == null ? '–' : med < 60 ? `${Math.round(med)} min` : `${(med / 60).toFixed(1).replace('.', ',')} h`;
        return (
          <VStack gap={6}>
            <Numeros className="painel-numeros" itens={[
              { rotulo: 'Consultas', valor: p.consultas, detalhe: `${p.validacoes} validações, ${p.perguntas} perguntas` },
              { rotulo: 'Pessoas', valor: p.usuarios },
              { rotulo: 'Diagnóstico resolveu', valor: taxa == null ? '–' : `${taxa}%`, detalhe: fb.total ? `${fb.resolveu} de ${fb.total} respostas` : 'sem respostas ainda' },
              { rotulo: 'Tempo até resolver', valor: tempo, detalhe: 'mediana, da consulta ao "resolveu"' },
              { rotulo: 'Perguntas sem resposta na base', valor: p.perguntas_sem_base },
              { rotulo: 'Soluções registradas', valor: p.solucoes?.total ?? 0, detalhe: `${p.solucoes?.novas ?? 0} no período` },
            ]} />
            <VStack gap={3}>
              <Subtitulo>Rejeições mais consultadas</Subtitulo>
              <Tabela dados={p.top_rejeicoes ?? []} colunas={colunas} id="cod" vazio="Nenhuma rejeição consultada no período." />
            </VStack>
            <VStack gap={3}>
              <Subtitulo>Lacunas: rejeições sem regra na base</Subtitulo>
              <Nota>Códigos que a equipe consultou e a base não explica. Cadastre a NT correspondente em "Ensinar norma".</Nota>
              <Tabela dados={p.lacunas ?? []} colunas={colunas} id="cod" vazio="Nenhuma lacuna no período: todas as rejeições consultadas têm regra na base." />
            </VStack>
            <Nota>Período: últimos {p.dias} dias. Os números vêm do histórico de quem usa o revisor automático com login; consultas feitas sem login não entram.</Nota>
          </VStack>
        );
      }}
    </Secao>
  );
}
