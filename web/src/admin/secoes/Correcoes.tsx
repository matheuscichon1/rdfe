import { VStack } from '@astryxdesign/core/Stack';
import { Text } from '@astryxdesign/core/Text';
import { ou, useCarregar } from '../../compartilhado/useCarregar';
import { usePainel } from '../contexto';
import { Nota, Numeros, Secao } from '../ui';

type Resumo = {
  total?: number; notas?: number; minutos_ate_corrigir?: number | null;
  por_acao?: Record<string, number>; por_analista?: { email: string; n: number }[];
};

export function Correcoes() {
  const { sb } = usePainel();
  const { carga } = useCarregar(async () => {
    const d = await ou(sb.rpc('painel_correcoes', { p_dias: 30 }));
    if (!d) throw new Error('resposta vazia');
    return d as Resumo;
  }, []);
  return (
    <Secao
      titulo="Correções de notas"
      intro="O que a equipe corrigiu nos últimos 30 dias pelo painel Corrigir esta nota."
      carga={carga}
      erro={(m) => `O resumo das correções não carregou: ${m}.`}
    >
      {(d) => {
        const acoes = Object.entries(d.por_acao ?? {}).sort((a, b) => b[1] - a[1]);
        const pessoas = d.por_analista ?? [];
        return (
          <VStack gap={4}>
            <Numeros itens={[
              { rotulo: 'Ações registradas', valor: d.total ?? 0 },
              { rotulo: 'Notas envolvidas', valor: d.notas ?? 0 },
              { rotulo: 'Tempo até corrigir', valor: d.minutos_ate_corrigir != null ? `${String(d.minutos_ate_corrigir).replace('.', ',')} min` : '—', detalhe: 'da primeira ação ao XML corrigido baixado' },
            ]} />
            {acoes.length ? (
              <ul className="admin-lista">
                {acoes.map(([a, n]) => <li key={a}>{a}: <Text weight="semibold">{n}</Text></li>)}
              </ul>
            ) : <Nota>Nenhuma correção registrada ainda.</Nota>}
            {pessoas.length > 0 && <Nota>Por analista: {pessoas.map((p) => `${p.email} (${p.n})`).join(', ')}</Nota>}
          </VStack>
        );
      }}
    </Secao>
  );
}
