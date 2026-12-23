import { Component, type ReactNode } from 'react';
import { VStack, HStack } from '@astryxdesign/core/Stack';
import { Heading, Text } from '@astryxdesign/core/Text';
import { Grid } from '@astryxdesign/core/Grid';
import { Card } from '@astryxdesign/core/Card';
import { Banner } from '@astryxdesign/core/Banner';
import { Skeleton } from '@astryxdesign/core/Skeleton';
import { Table, type TableColumn } from '@astryxdesign/core/Table';
import type { Carga } from '../compartilhado/useCarregar';

/* Número de destaque: rótulo, valor e uma linha de contexto. */
export type Numero = { rotulo: string; valor: ReactNode; detalhe?: ReactNode };

export function Numeros({ itens, className }: { itens: Numero[]; className?: string }) {
  return (
    <div className={className}>
    <Grid columns={{ minWidth: 200, repeat: 'fill' }} gap={3}>
      {itens.map((n) => (
        <Card key={n.rotulo} padding={4}>
          <VStack gap={1}>
            <Text type="supporting" color="secondary">{n.rotulo}</Text>
            <Text size="2xl" weight="semibold" hasTabularNumbers>{n.valor}</Text>
            {n.detalhe != null && n.detalhe !== '' && <Text type="supporting" color="secondary">{n.detalhe}</Text>}
          </VStack>
        </Card>
      ))}
    </Grid>
    </div>
  );
}

/* Uma seção do Painel: título, explicação e o conteúdo conforme a carga. */
export function Secao<T>(props: {
  titulo: string;
  intro?: ReactNode;
  carga: Carga<T>;
  erro?: (msg: string) => string;
  acoes?: ReactNode;
  children: (dado: T) => ReactNode;
}) {
  const { carga } = props;
  return (
    <VStack as="section" gap={3} aria-live="polite">
      <HStack hAlign="between" align="center" wrap="wrap" gap={2}>
        <Heading level={1}>{props.titulo}</Heading>
        {props.acoes}
      </HStack>
      {props.intro && <Text color="secondary" display="block">{props.intro}</Text>}
      {carga.status === 'erro' ? (
        <Banner status="error" title={props.erro ? props.erro(carga.erro) : `Não carregou: ${carga.erro}`} />
      ) : carga.dado !== undefined ? (
        props.children(carga.dado as T)
      ) : (
        <VStack gap={2}>
          <Skeleton height={20} />
          <Skeleton height={20} />
          <Skeleton height={20} width="60%" />
        </VStack>
      )}
    </VStack>
  );
}

export function Subtitulo({ children }: { children: ReactNode }) {
  return <Heading level={2}>{children}</Heading>;
}

export function Nota({ children }: { children: ReactNode }) {
  return <Text type="supporting" color="secondary" display="block">{children}</Text>;
}

/* Tabela de leitura: linhas densas, sem cartão por item. */
export function Tabela<T extends Record<string, unknown>>(props: {
  dados: T[];
  colunas: TableColumn<T>[];
  id: keyof T & string | ((item: T) => string | number);
  vazio: string;
}) {
  if (!props.dados.length) return <Nota>{props.vazio}</Nota>;
  return (
    <div className="admin-tabela">
      <Table data={props.dados} columns={props.colunas} idKey={props.id} density="compact" hasHover />
    </div>
  );
}

export const simNao = (v: unknown) => (v ? 'Sim' : <Text weight="semibold">Não</Text>);

/* Uma seção que quebra não derruba o Painel inteiro. */
export class Isolar extends Component<{ nome: string; children: ReactNode }, { erro: string | null }> {
  state = { erro: null as string | null };
  static getDerivedStateFromError(e: unknown) { return { erro: e instanceof Error ? e.message : String(e) }; }
  render() {
    return this.state.erro
      ? <Banner status="error" title={`A seção ${this.props.nome} não abriu: ${this.state.erro}`} />
      : this.props.children;
  }
}
