import { useState, type ReactNode } from 'react';
import { HStack, VStack } from '@astryxdesign/core/Stack';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Banner } from '@astryxdesign/core/Banner';
import { Divider } from '@astryxdesign/core/Divider';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Nota } from './ui';

/* Itens que a equipe revisa (respostas do analista, resoluções, telas). */

export function FiltroStatus<K extends string>(props: {
  rotulo: string;
  valor: K;
  aoMudar: (k: K) => void;
  opcoes: [K, string][];
  contagem: Partial<Record<K, number>>;
}) {
  return (
    <SegmentedControl label={props.rotulo} value={props.valor} onChange={(v) => props.aoMudar(v as K)}>
      {props.opcoes.map(([k, rot]) => (
        <SegmentedControlItem key={k} value={k} label={`${rot} (${props.contagem[k] ?? 0})`} />
      ))}
    </SegmentedControl>
  );
}

export type Acao = { rotulo: string; variante?: 'primary' | 'secondary' | 'ghost'; fazer: () => Promise<string | null> };

export function ItemRevisao(props: { titulo: ReactNode; children?: ReactNode; meta?: string; acoes: Acao[] }) {
  const [erro, setErro] = useState<string | null>(null);
  return (
    <VStack gap={2} as="article" className="admin-item">
      <Text weight="semibold" display="block">{props.titulo}</Text>
      {props.children}
      {props.meta && <Nota>{props.meta}</Nota>}
      {props.acoes.length > 0 && (
        <HStack gap={2} wrap="wrap">
          {props.acoes.map((a) => (
            <Button
              key={a.rotulo}
              size="sm"
              variant={a.variante ?? 'secondary'}
              label={a.rotulo}
              clickAction={async () => { setErro(await a.fazer()); }}
            />
          ))}
        </HStack>
      )}
      {erro && <Banner status="error" title={`Não salvou: ${erro}`} />}
    </VStack>
  );
}

export function ListaRevisao({ itens, vazio }: { itens: ReactNode[]; vazio: string }) {
  if (!itens.length) return <Nota>{vazio}</Nota>;
  return (
    <VStack gap={4}>
      {itens.map((item, i) => (
        <VStack gap={4} key={i}>
          {i > 0 && <Divider />}
          {item}
        </VStack>
      ))}
    </VStack>
  );
}
