import { useEffect, useRef, useState, type ReactNode } from 'react';
import { HStack, VStack } from '@astryxdesign/core/Stack';
import { Heading, Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Banner } from '@astryxdesign/core/Banner';
import { Collapsible } from '@astryxdesign/core/Collapsible';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { List, ListItem } from '@astryxdesign/core/List';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Skeleton } from '@astryxdesign/core/Skeleton';
import { Token } from '@astryxdesign/core/Token';
import type { Carga } from '../compartilhado/useCarregar';
import { IcoVoltar } from '../compartilhado/icones';
import { Nota } from './ui';

/* Itens que a equipe revisa (respostas do analista, resoluções, telas):
   lista à esquerda, item aberto à direita, decisão no rodapé. */

export function FiltroStatus<K extends string>(props: {
  rotulo: string;
  valor: K;
  aoMudar: (k: K) => void;
  opcoes: [K, string][];
  contagem: Partial<Record<K, number>>;
}) {
  return (
    <SegmentedControl label={props.rotulo} value={props.valor} onChange={(v) => props.aoMudar(v as K)} size="sm">
      {props.opcoes.map(([k, rot]) => (
        <SegmentedControlItem key={k} value={k} label={`${rot} (${props.contagem[k] ?? 0})`} />
      ))}
    </SegmentedControl>
  );
}

export type Acao = { rotulo: string; variante?: 'primary' | 'secondary' | 'ghost'; fazer: () => Promise<string | null> };
export type Item = {
  id: string;
  titulo: string;
  resumo?: string;
  etiquetas?: { rotulo: string; cor?: 'red' | 'blue' }[];
  corpo?: ReactNode;
  acoes: Acao[];
};

export function Bancada<T>(props: {
  titulo: string;
  intro: ReactNode;
  carga: Carga<T>;
  erro: (msg: string) => string;
  filtro?: (dado: T) => ReactNode;
  antes?: (dado: T) => ReactNode;
  itens: (dado: T) => Item[];
  total?: (dado: T) => number;
  vazio: string;
}) {
  const { carga } = props;
  const dado = carga.dado;
  const itens = dado === undefined ? [] : props.itens(dado);
  const [escolhido, setEscolhido] = useState<string | null>(null);
  // Só no celular: a lista e o item são telas separadas.
  const [aberto, setAberto] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const titulo = useRef<HTMLDivElement>(null);
  const focar = useRef(false);

  const i = Math.max(0, itens.findIndex((x) => x.id === escolhido));
  const item = itens[i];
  const idAtual = item?.id;

  // Depois de decidir, o foco vai para o próximo item, para seguir pelo teclado.
  useEffect(() => {
    if (!focar.current) return;
    focar.current = false;
    titulo.current?.focus();
  }, [idAtual]);

  function abrir(id: string) {
    setErro(null);
    setEscolhido(id);
    setAberto(true);
    focar.current = id !== idAtual;
  }

  async function decidir(a: Acao) {
    const proximo = itens[i + 1] ?? itens[i - 1];
    const falha = await a.fazer();
    setErro(falha);
    if (falha) return;
    focar.current = true;
    setEscolhido(proximo?.id ?? null);
    if (!proximo) setAberto(false);
  }

  const total = dado !== undefined ? props.total?.(dado) : undefined;

  return (
    <div className="painel-bancada" data-aberto={aberto && item ? '' : undefined}>
      <section className="painel-lista" aria-label={props.titulo}>
        <VStack gap={3} className="painel-lista-topo">
          <Heading level={1}>{props.titulo}</Heading>
          <Collapsible defaultIsOpen={false} trigger={<Text type="supporting" color="secondary">Como funciona</Text>}>
            <Text type="supporting" color="secondary" display="block">{props.intro}</Text>
          </Collapsible>
          {dado !== undefined && props.antes?.(dado)}
          {dado !== undefined && props.filtro?.(dado)}
        </VStack>
        {carga.status === 'erro' && <div className="painel-aviso"><Banner status="error" title={props.erro(carga.erro)} /></div>}
        {dado === undefined && carga.status !== 'erro' && (
          <VStack gap={3} className="painel-aviso"><Skeleton height={44} /><Skeleton height={44} /><Skeleton height={44} /></VStack>
        )}
        {dado !== undefined && !itens.length && <div className="painel-aviso"><Nota>{props.vazio}</Nota></div>}
        {itens.length > 0 && (
          <List hasDividers edge="padded">
            {itens.map((x) => (
              <ListItem
                key={x.id}
                label={<span className="painel-item-titulo">{x.titulo}</span>}
                description={x.resumo}
                isSelected={x.id === idAtual}
                onClick={() => abrir(x.id)}
              />
            ))}
          </List>
        )}
        {total !== undefined && total > itens.length && itens.length > 0 && (
          <div className="painel-aviso"><Nota>Mostrando {itens.length} de {total}. Ao decidir, os próximos entram na lista.</Nota></div>
        )}
      </section>

      <section className="painel-item" aria-label="Item aberto">
        {item ? (
          <>
            <div className="painel-item-corpo" key={item.id}>
              <VStack gap={4}>
                <div className="painel-voltar">
                  <Button variant="ghost" size="sm" label="Voltar à lista" icon={<IcoVoltar width={16} height={16} />} onClick={() => setAberto(false)} />
                </div>
                {!!item.etiquetas?.length && (
                  <HStack gap={2} wrap="wrap">
                    {item.etiquetas.map((e) => <Token key={e.rotulo} label={e.rotulo} color={e.cor} />)}
                  </HStack>
                )}
                <div ref={titulo} tabIndex={-1} className="painel-item-foco"><Heading level={2}>{item.titulo}</Heading></div>
                {item.corpo}
              </VStack>
            </div>
            {(item.acoes.length > 0 || erro) && (
              <footer className="painel-item-rodape">
                {erro && <Banner status="error" title={`Não salvou: ${erro}`} />}
                <HStack gap={2} wrap="wrap" hAlign="end">
                  {item.acoes.map((a) => (
                    <Button key={`${item.id}-${a.rotulo}`} variant={a.variante ?? 'secondary'} label={a.rotulo} clickAction={() => decidir(a)} />
                  ))}
                </HStack>
              </footer>
            )}
          </>
        ) : dado !== undefined && (
          <div className="painel-vazio">
            <EmptyState title="Nenhum item aberto" description="Escolha outro filtro na lista para ver itens já decididos." />
          </div>
        )}
      </section>
    </div>
  );
}

/** Uma parte do item aberto: subtítulo e conteúdo. */
export function Parte({ titulo, children }: { titulo: string; children: ReactNode }) {
  return <VStack gap={2}><Heading level={3}>{titulo}</Heading>{children}</VStack>;
}
