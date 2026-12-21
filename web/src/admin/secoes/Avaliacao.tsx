import { Text } from '@astryxdesign/core/Text';
import { decimal, dataHoraCurta } from '../../compartilhado/formato';
import { ou, useCarregar } from '../../compartilhado/useCarregar';
import { usePainel } from '../contexto';
import { Secao, Tabela } from '../ui';

type Prova = {
  created_at: string; origem: string; modelo: string; perguntas: number; nota: number | null;
  nota_sem_lacunas: number | null; respondidas_ia: number; segundos_medio: number | null;
};

export function Avaliacao() {
  const { sb } = usePainel();
  const { carga } = useCarregar(async () => ((await ou(sb.from('ia_avaliacoes')
    .select('created_at, origem, modelo, perguntas, nota, nota_sem_lacunas, respondidas_ia, segundos_medio')
    .order('created_at', { ascending: false }).limit(10))) ?? []) as Prova[], []);
  return (
    <Secao
      titulo="Prova de qualidade da IA"
      intro='50 perguntas com o que a resposta certa precisa conter, de 0 a 10. Roda toda noite e quando alguém compara modelos no GitHub Actions. "Sem lacunas" deixa de fora os temas que a base ainda não cobre.'
      carga={carga}
      erro={(m) => `Os resultados não carregaram: ${m}. Eles dependem da migration 016 em produção.`}
    >
      {(linhas) => (
        <Tabela
          dados={linhas}
          id="created_at"
          vazio="A prova ainda não rodou. Ela roda pelo GitHub Actions e precisa dos secrets SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY no repositório."
          colunas={[
            { key: 'created_at', header: 'Quando', renderCell: (l) => `${dataHoraCurta(l.created_at)}${l.origem === 'noturna' ? '' : ' (manual)'}` },
            { key: 'nota', header: 'Nota', align: 'end', renderCell: (l) => <Text weight="semibold" hasTabularNumbers>{decimal(l.nota)}</Text> },
            { key: 'modelo', header: 'Modelo' },
            { key: 'nota_sem_lacunas', header: 'Sem lacunas', align: 'end', renderCell: (l) => decimal(l.nota_sem_lacunas) },
            { key: 'respondidas_ia', header: 'IA respondeu', renderCell: (l) => `${l.respondidas_ia} de ${l.perguntas}` },
            { key: 'segundos_medio', header: 'Tempo', align: 'end', renderCell: (l) => (l.segundos_medio == null ? '–' : `${decimal(l.segundos_medio)} s`) },
          ]}
        />
      )}
    </Secao>
  );
}
