import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import {
  CommandPalette, CommandPaletteFooter, CommandPaletteInput,
} from '@astryxdesign/core/CommandPalette';
import { HStack, VStack } from '@astryxdesign/core/Stack';
import { Heading, Text } from '@astryxdesign/core/Text';
import { Token } from '@astryxdesign/core/Token';
import { Kbd } from '@astryxdesign/core/Kbd';
import { List, ListItem } from '@astryxdesign/core/List';
import { Card } from '@astryxdesign/core/Card';
import { Grid } from '@astryxdesign/core/Grid';
import { ACOES, rotuloDe } from './acoes';
import { classificar } from './classificar';
import { alternarCorrigido, melhorarLaudo, moverFoco } from './conferencia';
import { $, $$, enviar, entrada, feed, focarEntrada, preencher } from './dom';

/* ---------- Paleta de comandos (Ctrl+K) ---------- */
type Opcao = { id: string; label: string; dica?: string; fazer: () => void };
const sem = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

function montarOpcoes(q: string): Opcao[] {
  const base = Object.entries(ACOES)
    .filter(([, a]) => !a.visivel || a.visivel())
    .map(([id, a]) => ({ id, label: rotuloDe(a), fazer: a.fazer }));
  const t = q.trim();
  const qn = sem(t);
  const out: Opcao[] = qn ? base.filter((o) => sem(o.label).includes(qn)) : base;
  const cod = t.match(/^(?:rej(?:ei[cç][aã]o)?\s*)?(\d{3,4})$/i);
  if (cod) out.unshift({ id: 'cod', label: `Diagnosticar a rejeição ${cod[1]}`, dica: 'Validar', fazer: () => enviar(`Rejeição ${cod[1]}`) });
  else if (t.length > 8) out.push({ id: 'perg', label: `Perguntar às normas: "${t.slice(0, 60)}"`, dica: 'Perguntar', fazer: () => enviar(t) });
  return out;
}

function Paleta({ aberta, setAberta }: { aberta: boolean; setAberta: (v: boolean) => void }) {
  const atuais = useRef<Map<string, Opcao>>(new Map());
  const fonte = useMemo(() => {
    const guardar = (l: Opcao[]) => { atuais.current = new Map(l.map((o) => [o.id, o])); return l; };
    return { bootstrap: () => guardar(montarOpcoes('')), search: (q: string) => guardar(montarOpcoes(q)) };
  }, []);
  // Como na paleta antiga: Enter sem item destacado executa o primeiro.
  useEffect(() => {
    if (!aberta) return;
    const f = (ev: KeyboardEvent) => {
      const alvo = ev.target as HTMLElement;
      if (ev.key !== 'Enter' || ev.isComposing || !alvo.closest?.('[role="dialog"]') || alvo.getAttribute('aria-activedescendant')) return;
      const primeiro = atuais.current.values().next().value;
      if (!primeiro) return;
      ev.preventDefault();
      ev.stopPropagation();
      setAberta(false);
      setTimeout(primeiro.fazer, 0);
    };
    document.addEventListener('keydown', f, true);
    return () => document.removeEventListener('keydown', f, true);
  }, [aberta, setAberta]);

  return (
    <CommandPalette
      isOpen={aberta}
      onOpenChange={setAberta}
      searchSource={fonte}
      label="Comandos"
      input={<CommandPaletteInput label="Buscar comando" placeholder="Busque um comando, um código de rejeição ou faça uma pergunta" />}
      renderItem={(o: Opcao) => (
        <HStack hAlign="between" align="center" gap={3}>
          <Text>{o.label}</Text>
          {o.dica && <Text type="supporting" color="secondary">{o.dica}</Text>}
        </HStack>
      )}
      emptySearchText="Nenhum comando com esse nome. Digite um código de rejeição, como 806, ou uma pergunta."
      onValueChange={(id) => { const o = atuais.current.get(id); if (o) setTimeout(o.fazer, 0); }}
      footer={
        <CommandPaletteFooter>
          <HStack gap={4} wrap="wrap">
            <Text type="supporting" color="secondary"><Kbd keys="Enter" /> executar</Text>
            <Text type="supporting" color="secondary"><Kbd keys="Esc" /> fechar</Text>
            <Text type="supporting" color="secondary"><Kbd keys="/" /> campo</Text>
            <Text type="supporting" color="secondary"><Kbd keys="J" /> <Kbd keys="K" /> <Kbd keys="X" /> conferir o laudo</Text>
          </HStack>
        </CommandPaletteFooter>
      }
    />
  );
}

/* ---------- Detecção do que foi colado ---------- */
const COR = { rejeicao: 'red', documento: 'blue', pergunta: 'purple' } as const;

function useValorDoCampo() {
  // O valor muda por digitação e também por código (exemplos, histórico).
  return useSyncExternalStore(
    (avisar) => {
      const e = entrada();
      let ultimo = e.value;
      e.addEventListener('input', avisar);
      const t = setInterval(() => { if (e.value !== ultimo) { ultimo = e.value; avisar(); } }, 400);
      return () => { e.removeEventListener('input', avisar); clearInterval(t); };
    },
    () => entrada().value,
  );
}

function Deteccao() {
  const valor = useValorDoCampo();
  const [atrasado, setAtrasado] = useState(valor);
  useEffect(() => { const t = setTimeout(() => setAtrasado(valor), 120); return () => clearTimeout(t); }, [valor]);
  const c = classificar(atrasado);
  if (!c) return null;
  const rota = window.rotaDoTexto ? window.rotaDoTexto(atrasado) : c.modo;
  return (
    <HStack gap={2} align="center" wrap="wrap">
      <Token label={c.rotulo} size="sm" color={COR[c.tipo]} />
      <Text type="supporting" color="secondary">
        <Kbd keys={/^\s*[<[{]/.test(atrasado) ? 'Ctrl+Enter' : 'Enter'} /> {rota === 'perguntar' ? 'consulta as normas' : 'valida'}{c.extra ? `, ${c.extra}` : ''}
      </Text>
    </HStack>
  );
}

/* ---------- Começo rápido ---------- */
type ItemHistorico = { id?: string; modo?: string; titulo?: string; entrada?: string };
const CHAVE_HIST = 'cavok.historico.v1';
function lerHistorico(): ItemHistorico[] {
  try { const v = JSON.parse(localStorage.getItem(CHAVE_HIST) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
}
const FREQUENTES: [string, string, string][] = [
  ['539', 'Duplicidade de NF-e com diferença na Chave de Acesso', 'Duplicidade com chave diferente'],
  ['610', 'Total da NF difere do somatório dos Valores compõe o valor Total da NF', 'Total da NF difere'],
  ['778', 'Informado NCM inexistente', 'NCM inexistente'],
  ['806', 'Operação com ICMS-ST sem informação do CEST', 'ICMS-ST sem CEST'],
  ['930', 'CST com benefício fiscal e não informado o código de benefício fiscal', 'Sem código de benefício'],
  ['1037', 'Alíquota da CBS inválida', 'Alíquota da CBS'],
];

function ComecoRapido({ versao }: { versao: number }) {
  const [itens, setItens] = useState(() => lerHistorico().slice(0, 5));
  useEffect(() => { setItens(lerHistorico().slice(0, 5)); }, [versao]);
  useEffect(() => {
    const f = (e: StorageEvent) => { if (e.key === CHAVE_HIST) setItens(lerHistorico().slice(0, 5)); };
    window.addEventListener('storage', f);
    return () => window.removeEventListener('storage', f);
  }, []);
  return (
    <Grid columns={{ minWidth: 300, repeat: 'fit' }} gap={6}>
      <VStack gap={2} className="inicio-recentes">
        <Heading level={3}>Consultas recentes</Heading>
        {itens.length ? (
          <Card padding={0}>
            <List hasDividers density="compact" edge="padded">
              {itens.map((it, i) => (
                <ListItem
                  key={it.id ?? i}
                  label={(it.titulo || it.entrada || '').replace(/\s+/g, ' ').slice(0, 140)}
                  description={it.modo === 'perguntar' ? 'Pergunta' : 'Validação'}
                  onClick={() => {
                    if (window.reopenHistoryItem && it.id) return window.reopenHistoryItem(it.id);
                    preencher(it.entrada || '');
                    focarEntrada();
                  }}
                />
              ))}
            </List>
          </Card>
        ) : (
          <Card padding={4} variant="muted">
            <Text type="supporting" color="secondary">As consultas que você fizer aparecem aqui para repetir com um clique.</Text>
          </Card>
        )}
      </VStack>
      <VStack gap={2}>
        <Heading level={3}>Rejeições frequentes</Heading>
        <Card padding={0}>
          <List hasDividers density="compact">
            {FREQUENTES.map(([cod, msg, curto]) => (
              <ListItem
                key={cod}
                startContent={<span className="chat-codigo" data-codigo={cod}>{cod}</span>}
                label={curto}
                onClick={() => enviar(`Rejeição ${cod}: ${msg}`)}
              />
            ))}
          </List>
        </Card>
        <Text type="supporting" color="secondary" className="inicio-dica">
          <Kbd keys="Ctrl+K" /> abre os comandos. <Kbd keys="/" /> volta para o campo.
        </Text>
      </VStack>
    </Grid>
  );
}

/* ---------- Atalhos, trilho e laudo ---------- */
const digitando = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

function sobreposicaoAberta() {
  // A barra lateral do histórico (desktop) fica aria-hidden=false sem cobrir a
  // tela: só uma gaveta por cima bloqueia os atalhos.
  const lateral = document.body.classList.contains('com-lateral');
  return $$('.gaveta[aria-hidden="false"]').some((g) => !(g.id === 'historyDrawer' && lateral)) || !!$('.modal:not(.hidden)');
}

export function Mesa({ alvoDeteccao, alvoInicio }: { alvoDeteccao: HTMLElement; alvoInicio: HTMLElement }) {
  const [paleta, setPaleta] = useState(false);
  const [versao, setVersao] = useState(0);
  const paletaRef = useRef(paleta);
  paletaRef.current = paleta;

  useEffect(() => {
    document.body.classList.add('com-trilho');
    const raiz = document.documentElement;
    const topo = $('.topo');
    const medirTopo = () => topo && raiz.style.setProperty('--altura-topo', `${topo.offsetHeight}px`);
    medirTopo();
    const ro = topo ? new ResizeObserver(medirTopo) : null;
    if (topo) ro!.observe(topo);

    const barra = $('.barra')!;
    const clique = (ev: MouseEvent) => {
      const b = (ev.target as Element).closest<HTMLElement>('[data-acao]');
      if (!b) return;
      const a = b.dataset.acao!;
      if (a === 'paleta') return setPaleta(true);
      ACOES[a]?.fazer();
    };
    barra.addEventListener('click', clique);

    // Vindo do Painel (admin.html): #ir=<ação> abre a ferramenta pedida.
    const m = /^#ir=(\w+)$/.exec(window.location.hash || '');
    if (m) {
      history.replaceState(null, '', window.location.pathname + window.location.search);
      if (m[1] === 'paleta') setPaleta(true);
      else if (ACOES[m[1]] && m[1] !== 'painel') setTimeout(() => ACOES[m[1]].fazer(), 0);
    }

    const teclas = (ev: KeyboardEvent) => {
      if ((ev.ctrlKey || ev.metaKey) && !ev.altKey && ev.key.toLowerCase() === 'k') {
        ev.preventDefault();
        setPaleta((v) => !v);
        return;
      }
      if (paletaRef.current || ev.ctrlKey || ev.metaKey || ev.altKey || digitando(ev.target) || sobreposicaoAberta()) return;
      if (ev.key === '/') { ev.preventDefault(); focarEntrada(); }
      else if (ev.key === 'j') { ev.preventDefault(); moverFoco(1); }
      else if (ev.key === 'k') { ev.preventDefault(); moverFoco(-1); }
      else if (ev.key === 'x') { const a = $('.achado.em-foco'); if (a) { ev.preventDefault(); alternarCorrigido(a); } }
    };
    document.addEventListener('keydown', teclas);

    const cliques = (ev: MouseEvent) => {
      const alvo = ev.target as Element;
      const sug = alvo.closest?.<HTMLElement>('[data-sugestao]');
      if (sug) { enviar(sug.getAttribute('data-sugestao') || ''); return; }
      const a = alvo.closest?.('.achado');
      $$('.achado.em-foco').forEach((x) => { if (x !== a) x.classList.remove('em-foco'); });
    };
    document.addEventListener('click', cliques);

    // Cada laudo novo vira lista de conferência; os recentes se atualizam.
    const mo = new MutationObserver((muts) => {
      muts.forEach((mu) => mu.addedNodes.forEach((n) => {
        if (!(n instanceof HTMLElement)) return;
        if (n.matches('.laudo')) melhorarLaudo(n);
        $$('.laudo', n).forEach(melhorarLaudo);
      }));
      setVersao((v) => v + 1);
    });
    mo.observe(feed(), { childList: true, subtree: true });
    $$('.laudo', feed()).forEach(melhorarLaudo);

    return () => {
      ro?.disconnect();
      mo.disconnect();
      barra.removeEventListener('click', clique);
      document.removeEventListener('keydown', teclas);
      document.removeEventListener('click', cliques);
    };
  }, []);

  return (
    <>
      <Paleta aberta={paleta} setAberta={setPaleta} />
      {createPortal(<Deteccao />, alvoDeteccao)}
      {createPortal(<ComecoRapido versao={versao} />, alvoInicio)}
    </>
  );
}
