/**
 * Lista do Histórico e abas/filtros da Base normativa, em Astryx.
 * @input  window.cavokHistorico.publicar (chamado pelo renderHistory antigo); botões antigos escondidos.
 * @output Portais em #historyList, #baseAbas, #baseEsfera e #baseFonte.
 * @position Etapa 2 da migração do chat.
 */
import { Fragment, useEffect, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { List, ListItem } from '@astryxdesign/core/List';
import { IconButton } from '@astryxdesign/core/IconButton';
import { TabList, Tab } from '@astryxdesign/core/TabList';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Text } from '@astryxdesign/core/Text';

export type LinhaHistorico = { id: string; dia: string; hora: string; texto: string; resumo: string; modo: string; ativo: boolean };
type Estado = { vazio: string; linhas: LinhaHistorico[] };

// O script antigo pode desenhar antes deste módulo carregar: começa pelo último envio dele.
let estado: Estado = window.__historicoUltimo ?? { vazio: '', linhas: [] };
const ouvintes = new Set<() => void>();
window.cavokHistorico = {
  publicar(novo: Estado) {
    estado = novo;
    ouvintes.forEach((f) => f());
  },
};
const assinar = (f: () => void) => {
  ouvintes.add(f);
  return () => ouvintes.delete(f);
};

const IcoLixeira = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M10 11v6" /><path d="M14 11v6" /><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" /><path d="M3 6h18" /><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
  </svg>
);

function ListaHistorico() {
  const { vazio, linhas } = useSyncExternalStore(assinar, () => estado);
  if (!linhas.length) return <p className="historico-vazio">{vazio}</p>;
  const grupos: { dia: string; itens: LinhaHistorico[] }[] = [];
  for (const l of linhas) {
    const g = grupos[grupos.length - 1];
    if (g && g.dia === l.dia) g.itens.push(l);
    else grupos.push({ dia: l.dia, itens: [l] });
  }
  return (
    <>
      {grupos.map((g) => (
        <Fragment key={g.dia}>
          <h3 className="historico-dia">{g.dia}</h3>
          <List>
            {g.itens.map((l) => (
              <ListItem
                key={l.id}
                itemKey={l.id}
                isSelected={l.ativo}
                align="start"
                onClick={() => window.reopenHistoryItem?.(l.id)}
                label={
                  <span className="historico-linha" data-history-open={l.id} title={l.texto.slice(0, 200)}>
                    <span className="item-historico-meta"><b>{l.modo}</b><span>{l.hora}</span></span>
                    <span className="item-historico-texto">{l.texto}</span>
                  </span>
                }
                description={l.resumo || undefined}
                endContent={
                  <IconButton
                    variant="ghost"
                    size="sm"
                    label="Apagar esta consulta do histórico"
                    {...{ 'data-history-delete': l.id }}
                    icon={<IcoLixeira />}
                    onClick={(e) => {
                      e.stopPropagation();
                      window.deleteHistoryEntry?.(l.id);
                    }}
                  />
                }
              />
            ))}
          </List>
        </Fragment>
      ))}
    </>
  );
}

/** Lê o valor selecionado dos botões antigos e o acompanha, para seguir mudanças feitas por outro código. */
function useLegado(seletor: string, attr: string, marcado: string) {
  const ler = () => document.querySelector(`${seletor}[${marcado}="true"]`)?.getAttribute(attr) ?? '';
  const [v, setV] = useState(ler);
  useEffect(() => {
    const obs = new MutationObserver(() => setV(ler()));
    document.querySelectorAll(seletor).forEach((b) => obs.observe(b, { attributes: true, attributeFilter: [marcado] }));
    return () => obs.disconnect();
  }, []);
  const escolher = (novo: string) => (document.querySelector(`${seletor}[${attr}="${novo}"]`) as HTMLElement | null)?.click();
  const opcoes = [...document.querySelectorAll(seletor)].map((b) => ({
    valor: b.getAttribute(attr) ?? '',
    rotulo: (b.firstChild?.textContent ?? '').trim(),
    contadorId: b.querySelector('.contador')?.id,
  }));
  return { v, escolher, opcoes };
}

function Contador({ id }: { id: string }) {
  const origem = document.getElementById(id);
  const [n, setN] = useState(origem?.textContent ?? '');
  useEffect(() => {
    if (!origem) return;
    const obs = new MutationObserver(() => setN(origem.textContent ?? ''));
    obs.observe(origem, { childList: true, characterData: true, subtree: true });
    return () => obs.disconnect();
  }, [origem]);
  return <Text type="supporting">{n}</Text>;
}

function Abas() {
  const { v, escolher, opcoes } = useLegado('.drawer-tab-btn', 'data-tab', 'aria-selected');
  return (
    <TabList value={v} onChange={escolher} hasDivider role="tablist" aria-label="Seções da base normativa">
      {opcoes.map((o) => (
        <Tab key={o.valor} value={o.valor} label={o.rotulo} endContent={o.contadorId ? <Contador id={o.contadorId} /> : undefined} />
      ))}
    </TabList>
  );
}

function Segmentos({ seletor, attr, rotulo }: { seletor: string; attr: string; rotulo: string }) {
  const { v, escolher, opcoes } = useLegado(seletor, attr, 'aria-pressed');
  return (
    <SegmentedControl value={v} onChange={escolher} label={rotulo} size="sm">
      {opcoes.map((o) => <SegmentedControlItem key={o.valor} value={o.valor} label={o.rotulo} />)}
    </SegmentedControl>
  );
}

export function Gavetas() {
  const alvo = (id: string) => document.getElementById(id);
  const lista = alvo('historyList');
  const abas = alvo('baseAbas');
  const esfera = alvo('baseEsfera');
  const fonte = alvo('baseFonte');
  return (
    <>
      {lista && createPortal(<ListaHistorico />, lista)}
      {abas && createPortal(<Abas />, abas)}
      {esfera && createPortal(<Segmentos seletor=".esfera-filter-btn" attr="data-esfera" rotulo="Esfera" />, esfera)}
      {fonte && createPortal(<Segmentos seletor=".fonte-filter-btn" attr="data-fonte-tipo" rotulo="Fonte" />, fonte)}
    </>
  );
}
