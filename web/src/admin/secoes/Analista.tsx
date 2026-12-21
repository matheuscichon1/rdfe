import { useState } from 'react';
import { VStack } from '@astryxdesign/core/Stack';
import { Text } from '@astryxdesign/core/Text';
import { Blockquote } from '@astryxdesign/core/Blockquote';
import { Link } from '@astryxdesign/core/Link';
import { Collapsible } from '@astryxdesign/core/Collapsible';
import { comNomesAmigaveis } from '../../compartilhado/nomesAmigaveis';
import { dataHoraCurta, plural } from '../../compartilhado/formato';
import { ou, useCarregar } from '../../compartilhado/useCarregar';
import { usePainel } from '../contexto';
import { FiltroStatus, ItemRevisao, ListaRevisao } from '../revisao';
import { Nota, Secao, Subtitulo } from '../ui';

type Status = 'pendente' | 'aprovada' | 'rejeitada';
type Rodada = { inicio: string; fontes_lidas: number; itens_novos: number; itens_recusados: number; resumo?: string };
type Duvida = {
  id: string; pergunta: string; resposta: string; tema?: string; uf?: string; base_legal?: string[];
  fontes?: { trecho?: string; url?: string; titulo?: string }[]; status: Status;
};

export function Analista() {
  const { sb } = usePainel();
  const [filtro, setFiltro] = useState<Status>('pendente');
  const { carga, recarregar } = useCarregar(async () => {
    const [rod, cont, itens] = await Promise.all([
      ou(sb.from('analista_rodadas').select('inicio, fim, fontes_lidas, itens_novos, itens_recusados, resumo').order('inicio', { ascending: false }).limit(3)),
      ou(sb.from('duvidas_fiscais').select('status')),
      ou(sb.from('duvidas_fiscais').select('id, pergunta, resposta, tema, uf, base_legal, fontes, status, created_at')
        .eq('status', filtro).order('created_at', { ascending: false }).limit(20)),
    ]);
    const n: Partial<Record<Status, number>> = {};
    (cont ?? []).forEach((r: { status: Status }) => { n[r.status] = (n[r.status] ?? 0) + 1; });
    return { rodadas: (rod ?? []) as Rodada[], n, itens: (itens ?? []) as Duvida[] };
  }, [filtro]);

  async function marcar(id: string, status: Status) {
    const { data: u } = await sb.auth.getUser();
    const { error } = await sb.from('duvidas_fiscais')
      .update({ status, reviewed_by: u.user?.id ?? null, reviewed_at: new Date().toISOString() }).eq('id', id);
    if (error) return error.message;
    recarregar();
    return null;
  }

  return (
    <Secao
      titulo="Base de conhecimento do analista tributário"
      intro="O agente lê soluções de consulta, respostas das SEFAZ, legislação e notas técnicas. Cada item traz o trecho da fonte; só o que vem de fonte oficial e passa no verificador é publicado direto. Publicados alimentam o modo Perguntar."
      carga={carga}
      erro={(m) => `A base do analista não carregou: ${m}. Ela depende da migration 014 em produção.`}
    >
      {({ rodadas, n, itens }) => (
        <VStack gap={4}>
          <VStack gap={2}>
            <Subtitulo>Últimas rodadas</Subtitulo>
            {rodadas.length ? (
              <ul className="admin-lista">
                {rodadas.map((r) => (
                  <li key={r.inicio}>
                    <Text weight="semibold">{dataHoraCurta(r.inicio)}</Text>: {plural(r.fontes_lidas, 'fonte lida', 'fontes lidas')}, {plural(r.itens_novos, 'item gravado', 'itens gravados')}
                    {r.itens_recusados ? `, ${plural(r.itens_recusados, 'recusado', 'recusados')} pelo verificador` : ''}.
                    {r.resumo && (
                      <Collapsible defaultIsOpen={false} trigger={<Text>O que aprendeu</Text>}>
                        <Text display="block">{r.resumo}</Text>
                      </Collapsible>
                    )}
                  </li>
                ))}
              </ul>
            ) : <Nota>O agente ainda não rodou.</Nota>}
          </VStack>
          <FiltroStatus rotulo="Itens do analista" valor={filtro} aoMudar={setFiltro} contagem={n}
            opcoes={[['pendente', 'Pendentes'], ['aprovada', 'Publicados'], ['rejeitada', 'Rejeitados']]} />
          <ListaRevisao
            vazio={filtro === 'pendente' ? 'Nada esperando revisão.' : 'Nenhum item aqui.'}
            itens={itens.map((d) => (
              <ItemRevisao
                key={d.id}
                titulo={d.pergunta}
                meta={[d.tema, d.uf, (d.base_legal ?? []).join('; ')].filter(Boolean).join(' · ')}
                acoes={[
                  ...(d.status !== 'aprovada' ? [{ rotulo: 'Publicar', variante: 'primary' as const, fazer: () => marcar(d.id, 'aprovada') }] : []),
                  ...(d.status !== 'rejeitada' ? [{ rotulo: 'Rejeitar', fazer: () => marcar(d.id, 'rejeitada') }] : []),
                ]}
              >
                <Text display="block">{comNomesAmigaveis(d.resposta)}</Text>
                {(d.fontes ?? []).map((f, i) => (
                  <Blockquote
                    key={i}
                    cite={/^https:\/\//.test(f.url ?? '')
                      ? <Link href={f.url} isExternalLink>{f.titulo || f.url}</Link>
                      : f.titulo}
                  >
                    “{f.trecho ?? ''}”
                  </Blockquote>
                ))}
              </ItemRevisao>
            ))}
          />
        </VStack>
      )}
    </Secao>
  );
}
