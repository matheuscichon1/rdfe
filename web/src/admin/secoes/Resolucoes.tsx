import { useState } from 'react';
import { Markdown } from '@astryxdesign/core/Markdown';
import { Text } from '@astryxdesign/core/Text';
import { Collapsible } from '@astryxdesign/core/Collapsible';
import { comNomesAmigaveis } from '../../compartilhado/nomesAmigaveis';
import { docNome } from '../../compartilhado/formato';
import { ou, useCarregar } from '../../compartilhado/useCarregar';
import { usePainel } from '../contexto';
import { Bancada, FiltroStatus, Parte } from '../revisao';

type Status = 'pendente' | 'aprovada' | 'obsoleta';
type Resolucao = {
  id: string; pergunta: string; conversa?: { pergunta: string; resposta?: string }[]; resposta: string;
  passos?: string[]; doc_type?: string; codigos?: string[]; fontes?: { titulo: string }[]; status: Status;
  votos_sim: number; votos_nao: number; usos: number;
};

// "Isso ajudou? Sim" no chat guarda a conversa como resolução. O chat só
// reusa as aprovadas, ou as confirmadas por 2+ pessoas sem nenhum "Não".
export function Resolucoes() {
  const { sb } = usePainel();
  const [filtro, setFiltro] = useState<Status>('pendente');
  const { carga, recarregar } = useCarregar(async () => {
    const [cont, itens] = await Promise.all([
      ou(sb.from('resolucoes_conversa').select('status')),
      ou(sb.from('resolucoes_conversa')
        .select('id, pergunta, conversa, resposta, passos, doc_type, codigos, fontes, status, votos_sim, votos_nao, usos, confirmado_em')
        .eq('status', filtro).order('confirmado_em', { ascending: false }).limit(20)),
    ]);
    const n: Partial<Record<Status, number>> = {};
    (cont ?? []).forEach((r: { status: Status }) => { n[r.status] = (n[r.status] ?? 0) + 1; });
    return { n, itens: (itens ?? []) as Resolucao[] };
  }, [filtro]);

  async function marcar(id: string, status: Status) {
    const { data: u } = await sb.auth.getUser();
    const { error } = await sb.from('resolucoes_conversa')
      .update({ status, revisado_por: u.user?.id ?? null, revisado_em: new Date().toISOString() }).eq('id', id);
    if (error) return error.message;
    recarregar();
    return null;
  }

  return (
    <Bancada
      titulo="Resoluções"
      intro='Quando alguém marca "Isso ajudou? Sim", a conversa vira uma resolução. O chat reusa as aprovadas e as confirmadas por 2 ou mais pessoas sem nenhum "Não", enquanto as normas citadas continuarem vigentes e por até 1 ano desde a última confirmação.'
      carga={carga}
      erro={(m) => `As resoluções não carregaram: ${m}. Elas dependem da migration 026 em produção.`}
      vazio={filtro === 'pendente' ? 'Nada esperando revisão.' : 'Nenhuma resolução aqui.'}
      total={({ n }) => n[filtro] ?? 0}
      filtro={({ n }) => (
        <FiltroStatus rotulo="Resoluções do chat" valor={filtro} aoMudar={setFiltro} contagem={n}
          opcoes={[['pendente', 'A revisar'], ['aprovada', 'Aprovadas'], ['obsoleta', 'Obsoletas']]} />
      )}
      itens={({ itens }) => itens.map((r) => ({
        id: r.id,
        titulo: r.pergunta,
        resumo: [docNome(r.doc_type), `${r.votos_sim} Sim, ${r.votos_nao} Não`, `usada ${r.usos}×`].filter(Boolean).join(' · '),
        etiquetas: [
          ...(r.codigos ?? []).map((c) => ({ rotulo: `Rejeição ${c}`, cor: 'red' as const })),
          ...(r.doc_type ? [{ rotulo: docNome(r.doc_type), cor: 'blue' as const }] : []),
        ],
        acoes: [
          ...(r.status !== 'obsoleta' ? [{ rotulo: 'Marcar obsoleta', fazer: () => marcar(r.id, 'obsoleta') }] : []),
          ...(r.status !== 'aprovada' ? [{ rotulo: 'Aprovar e ir para a próxima', variante: 'primary' as const, fazer: () => marcar(r.id, 'aprovada') }] : []),
        ],
        corpo: (
          <>
            <Parte titulo="Resposta">
              <Markdown headingLevelStart={4}>{comNomesAmigaveis(r.resposta)}</Markdown>
              {(r.passos ?? []).length > 0 && <ol className="admin-lista">{r.passos!.map((p, i) => <li key={i}>{p}</li>)}</ol>}
            </Parte>
            {(r.conversa ?? []).length > 1 && (
              <Collapsible defaultIsOpen={false} trigger={<Text weight="semibold">Conversa ({r.conversa!.length} mensagens)</Text>}>
                <ul className="admin-lista">
                  {r.conversa!.map((t, i) => (
                    <li key={i}>
                      <Text weight="semibold">Cliente:</Text> {t.pergunta}
                      {t.resposta && <><br /><Text weight="semibold">Copiloto:</Text> {t.resposta}</>}
                    </li>
                  ))}
                </ul>
              </Collapsible>
            )}
            {(r.fontes ?? []).length > 0 && (
              <Parte titulo="Fontes citadas">
                <ul className="admin-lista">{r.fontes!.map((f, i) => <li key={i}>{f.titulo}</li>)}</ul>
              </Parte>
            )}
            <Parte titulo="Uso no chat">
              <Text display="block">{r.votos_sim} Sim, {r.votos_nao} Não. Usada {r.usos}×.</Text>
            </Parte>
          </>
        ),
      }))}
    />
  );
}
