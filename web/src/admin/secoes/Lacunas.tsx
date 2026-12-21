import { useState } from 'react';
import { HStack, VStack } from '@astryxdesign/core/Stack';
import { Button } from '@astryxdesign/core/Button';
import { Text } from '@astryxdesign/core/Text';
import { Banner } from '@astryxdesign/core/Banner';
import { askApi } from '../../compartilhado/api';
import { ou, useCarregar } from '../../compartilhado/useCarregar';
import { usePainel } from '../contexto';
import { Secao, Tabela } from '../ui';

type Lacuna = {
  chave: string; pergunta: string; doc_type: string | null; status: string; ultima_falha?: string;
  sem_base?: number; nao_resolveu?: number; reprovada?: number; primeira: string;
};

export function Lacunas() {
  const { sb } = usePainel();
  const { carga, recarregar } = useCarregar(async () => (await ou(sb.rpc('fila_lacunas', { p_limit: 20 }))) as Lacuna[] ?? [], []);
  return (
    <Secao
      titulo="Fila do que a base não sabe"
      intro='Perguntas que voltaram sem resposta, que alguém marcou como "Não ajudou" ou que a prova de qualidade reprovou, das mais importantes para as menos. O analista tributário pesquisa o topo da fila primeiro. "Refazer resposta" apaga a resposta guardada da IA e pede uma nova.'
      carga={carga}
      erro={(m) => `A fila não carregou: ${m}. Ela depende da migration 016 em produção.`}
    >
      {(linhas) => (
        <Tabela
          dados={linhas}
          id="chave"
          vazio="A fila está vazia: nenhuma pergunta ficou sem resposta."
          colunas={[
            { key: 'pergunta', header: 'Pergunta', renderCell: (l) => <Pergunta l={l} /> },
            {
              key: 'vezes', header: 'Vezes', renderCell: (l) => (
                <VStack gap={0.5}>
                  <Text hasTabularNumbers>{(l.sem_base || 0) + (l.nao_resolveu || 0) + (l.reprovada || 0)}</Text>
                  {!!l.nao_resolveu && <Text type="supporting" color="secondary">{l.nao_resolveu} não ajudou</Text>}
                  {!!l.reprovada && <Text type="supporting" color="secondary">reprovada {l.reprovada}× na prova</Text>}
                </VStack>
              ),
            },
            { key: 'primeira', header: 'Desde', renderCell: (l) => new Date(l.primeira).toLocaleDateString('pt-BR') },
            { key: 'acoes', header: '', renderCell: (l) => <Acoes l={l} aoMudar={recarregar} /> },
          ]}
        />
      )}
    </Secao>
  );
}

function Pergunta({ l }: { l: Lacuna }) {
  return (
    <VStack gap={0.5}>
      <Text>{l.pergunta}</Text>
      {l.status === 'sem_fonte' && <Text type="supporting" color="secondary">sem fonte há 14 dias; tentar de novo</Text>}
      {l.ultima_falha && <Text type="supporting" color="secondary">{l.ultima_falha}</Text>}
    </VStack>
  );
}

function Acoes({ l, aoMudar }: { l: Lacuna; aoMudar: () => void }) {
  const { sb, sessao } = usePainel();
  const [msg, setMsg] = useState<{ ok: boolean; texto: string } | null>(null);

  async function refazer() {
    setMsg(null);
    try {
      const res = await askApi(sessao, l.pergunta, l.doc_type, { refazer: true });
      setMsg(res.ia?.resposta
        ? { ok: true, texto: `Nova resposta: ${res.ia.resposta}` }
        : { ok: true, texto: `A IA não respondeu (${res.ia_motivo || 'indisponível'}). A resposta guardada foi apagada; a próxima pergunta tenta de novo.` });
    } catch (e) {
      setMsg({ ok: false, texto: `Não refez: ${(e as Error).message}` });
    }
  }
  async function descartar() {
    const { error } = await sb.rpc('marcar_lacuna', { p_chave: l.chave, p_status: 'descartada' });
    if (error) { setMsg({ ok: false, texto: `Não salvou: ${error.message}` }); return; }
    aoMudar();
  }
  return (
    <VStack gap={2}>
      <HStack gap={1} wrap="wrap">
        <Button size="sm" label="Refazer resposta" tooltip="Apaga a resposta guardada da IA e pede uma nova" clickAction={refazer} />
        <Button size="sm" variant="ghost" label="Descartar" clickAction={descartar} />
      </HStack>
      {msg && <Banner status={msg.ok ? 'info' : 'error'} title={msg.texto} />}
    </VStack>
  );
}
