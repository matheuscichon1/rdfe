/**
 * Bancada do chat (≥900px): a conversa no meio e o laudo do turno escolhido à direita.
 * @input  #conversationFeed, onde o script antigo põe as respostas; nada sai de lá.
 * @output Portais em #conversaLista e #laudoTopo; a classe .fora-do-laudo esconde os outros turnos.
 * @position No celular o CSS ignora tudo isto e o feed segue sendo a conversa inteira.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@astryxdesign/core/Button';
import { ChatMessage, ChatMessageBubble, ChatMessageList } from '@astryxdesign/core/Chat';
import { HStack, VStack } from '@astryxdesign/core/Stack';
import { Heading, Text } from '@astryxdesign/core/Text';
import { Spinner } from '@astryxdesign/core/Spinner';
import { Token } from '@astryxdesign/core/Token';
import { aviso, feed } from './dom';
import { abrirDemonstracoes, lerTurnos, mostrarTurno, textoDoLaudo, type Turno } from './turnos';

const LARGA = matchMedia('(min-width: 900px)');

function useTurnos() {
  const [turnos, setTurnos] = useState<Turno[]>([]);
  const [ativo, setAtivo] = useState<string | null>(null);
  const escolhido = useRef<string | null>(null);
  const ultimo = useRef<string | null>(null);

  // Sincroniza com o feed, que é do script antigo.
  useEffect(() => {
    const f = feed();
    const ler = () => {
      const lista = lerTurnos(f);
      const fim = lista.at(-1)?.id ?? null;
      if (fim !== ultimo.current || !lista.some((t) => t.id === escolhido.current)) {
        ultimo.current = fim;
        escolhido.current = fim;
        if (LARGA.matches) f.scrollTop = 0;
      }
      mostrarTurno(lista, escolhido.current);
      if (LARGA.matches) abrirDemonstracoes(f);
      setTurnos(lista);
      setAtivo(escolhido.current);
    };
    const mo = new MutationObserver(ler);
    mo.observe(f, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['aria-busy'] });
    LARGA.addEventListener('change', ler);
    ler();
    return () => { mo.disconnect(); LARGA.removeEventListener('change', ler); };
  }, []);

  const escolher = (id: string) => {
    escolhido.current = id;
    mostrarTurno(turnos, id);
    feed().scrollTop = 0;
    setAtivo(id);
  };
  return { turnos, ativo, escolher };
}

function Conversa({ turnos, ativo, escolher }: ReturnType<typeof useTurnos>) {
  const fim = turnos.at(-1);
  const alvo = document.getElementById('conversaLista')!;
  useLayoutEffect(() => { alvo.scrollTop = alvo.scrollHeight; }, [alvo, fim?.id, fim?.esperando, fim?.resumo]);
  if (!turnos.length) return null;
  return (
    <ChatMessageList align="top" density="compact">
      {turnos.flatMap((t) => [
        t.pergunta && (
          <ChatMessage key={`${t.id}-p`} sender="user">
            <ChatMessageBubble metadata={<Text type="supporting" color="secondary">{t.hora}</Text>}>{t.pergunta}</ChatMessageBubble>
          </ChatMessage>
        ),
        <ChatMessage key={`${t.id}-r`} sender="assistant">
          <ChatMessageBubble variant="ghost" width="100%">
            {t.esperando && !t.resumo ? <Spinner size="sm" label="Consultando as normas…" /> : (
              <VStack gap={2} hAlign="start">
                {t.titulo && <Text weight="semibold" display="block">{t.titulo}</Text>}
                {t.resumo && <Text display="block" className="conversa-resumo">{t.resumo}</Text>}
                {t.id === ativo
                  ? <Text type="supporting" color="secondary">Aberto ao lado</Text>
                  : <Button size="sm" label="Abrir o laudo" onClick={() => escolher(t.id)} />}
              </VStack>
            )}
          </ChatMessageBubble>
        </ChatMessage>,
      ])}
    </ChatMessageList>
  );
}

function CabecalhoLaudo({ turno }: { turno: Turno }) {
  async function copiar() {
    try {
      await navigator.clipboard.writeText(textoDoLaudo(feed(), turno));
      aviso('Laudo copiado.', 'ok');
    } catch {
      aviso('O navegador não deixou copiar. Selecione o texto do laudo e copie.', 'erro');
    }
  }
  return (
    <HStack hAlign="between" align="center" gap={3}>
      <HStack gap={3} align="center" wrap="wrap">
        <Heading level={2}>Laudo</Heading>
        {turno.codigo && <Token label={turno.codigo} color="red" />}
      </HStack>
      <Button size="sm" label="Copiar laudo" isDisabled={turno.esperando} clickAction={copiar} />
    </HStack>
  );
}

export function Bancada() {
  const t = useTurnos();
  const turno = t.turnos.find((x) => x.id === t.ativo);
  return (
    <>
      {createPortal(<Conversa {...t} />, document.getElementById('conversaLista')!)}
      {turno && createPortal(<CabecalhoLaudo turno={turno} />, document.getElementById('laudoTopo')!)}
    </>
  );
}
