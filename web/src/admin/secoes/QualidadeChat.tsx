import { VStack } from '@astryxdesign/core/Stack';
import { Text } from '@astryxdesign/core/Text';
import { num, pct } from '../../compartilhado/formato';
import { ou, useCarregar } from '../../compartilhado/useCarregar';
import { usePainel } from '../contexto';
import { Nota, Secao, Subtitulo, Tabela } from '../ui';

type Semana = Record<string, unknown> & { semana: string };
type Metricas = {
  semanas?: Semana[];
  triagens?: { pergunta: string; vezes: number }[];
  resolucoes?: { aprovadas?: number; pendentes?: number; obsoletas?: number; usos?: number };
};

const n = (k: string) => ({ key: k, align: 'end' as const, renderCell: (w: Semana) => num(w[k]) });

export function QualidadeChat() {
  const { sb } = usePainel();
  const { carga } = useCarregar(async () => ((await ou(sb.rpc('metricas_chat', { p_semanas: 8 }))) ?? {}) as Metricas, []);
  return (
    <Secao
      titulo="Qualidade do chat"
      intro='Por semana, a partir de segunda. "Ajudou" é a parte dos votos que foi Sim. "Limite" conta as conversas que chegaram a 8 mensagens sem fechar.'
      carga={carga}
      erro={(m) => `As métricas não carregaram: ${m}. Elas dependem da migration 027 em produção.`}
    >
      {(d) => {
        const r = d.resolucoes ?? {};
        const tri = d.triagens ?? [];
        return (
          <VStack gap={4}>
            <Tabela
              dados={d.semanas ?? []}
              id="semana"
              vazio="Ainda não há respostas contadas. Os números começam a aparecer com o uso do chat."
              colunas={[
                { key: 'semana', header: 'Semana', renderCell: (w) => new Date(`${w.semana}T12:00:00`).toLocaleDateString('pt-BR') },
                { ...n('chat_resposta'), header: 'Respostas' },
                { ...n('chat_sim'), header: 'Sim' },
                { ...n('chat_nao'), header: 'Não' },
                { key: 'ajudou', header: 'Ajudou', align: 'end', renderCell: (w) => pct(num(w.chat_sim), num(w.chat_sim) + num(w.chat_nao)) },
                { ...n('chat_triagem'), header: 'Triagens' },
                { ...n('chat_sem_base'), header: 'Sem base' },
                { ...n('chat_limite'), header: 'Limite' },
              ]}
            />
            <Nota>Resoluções: {num(r.aprovadas)} aprovadas, {num(r.pendentes)} a revisar, {num(r.obsoletas)} obsoletas; reusadas {num(r.usos)} vezes.</Nota>
            {tri.length > 0 && (
              <VStack gap={2}>
                <Subtitulo>Perguntas de triagem que mais se repetem</Subtitulo>
                <ol className="admin-lista">
                  {tri.map((t) => (
                    <li key={t.pergunta}><Text>{t.pergunta}</Text> <Text type="supporting" color="secondary">{num(t.vezes)}×</Text></li>
                  ))}
                </ol>
                <Nota>Uma pergunta que se repete muito é sinal de campo sem tela no catálogo: aprove a tela em "Telas sugeridas pelas conversas".</Nota>
              </VStack>
            )}
          </VStack>
        );
      }}
    </Secao>
  );
}
