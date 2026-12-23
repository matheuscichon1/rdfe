import { $, $$ } from './dom';

/* Um turno é a consulta e tudo o que respondeu a ela no feed. A pergunta
   "qual documento?" vem antes da consulta e forma um turno próprio. */
export type Turno = {
  id: string;
  els: HTMLElement[];
  hora: string;
  pergunta: string;
  titulo: string;
  resumo: string;
  codigo: string;
  esperando: boolean;
};

const ids = new WeakMap<Element, string>();
let seq = 0;
const idDe = (el: Element) => {
  let id = ids.get(el);
  if (!id) { id = `t${++seq}`; ids.set(el, id); }
  return id;
};
const texto = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

function resumir(els: HTMLElement[]) {
  const achar = (s: string) => {
    for (const el of els) { const a = el.matches(s) ? el : $(s, el); if (a) return a; }
    return null;
  };
  const escolha = achar('.escolha-doc');
  if (escolha) return { titulo: texto($('.escolha-doc-titulo', escolha)), resumo: 'Escolha o documento ao lado para continuar.' };
  const erro = achar('.aviso-erro');
  if (erro) return { titulo: texto($('h3', erro)), resumo: texto($('p', erro)) };
  const duvida = achar('.sup-pergunta > p:not(.sup-pergunta-dica)');
  const lead = achar('.resumo-lead');
  if (duvida || lead) return { titulo: texto(duvida), resumo: texto(lead) };
  const sintese = achar('.resposta-sintese');
  if (sintese) return { titulo: '', resumo: texto(sintese) };
  const laudo = achar('.laudo');
  if (laudo) {
    return {
      titulo: laudo.getAttribute('aria-label')?.replace(/^Resultado: /, '') ?? '',
      resumo: texto($('.laudo-lead', laudo)) || texto($('.carimbo', laudo)),
    };
  }
  return { titulo: '', resumo: '' };
}

export function lerTurnos(feed: HTMLElement): Turno[] {
  const grupos: HTMLElement[][] = [];
  for (const el of Array.from(feed.children) as HTMLElement[]) {
    if (!grupos.length || el.matches('.consulta, .escolha-doc')) grupos.push([el]);
    else grupos[grupos.length - 1].push(el);
  }
  return grupos.map((els) => {
    const consulta = els[0].matches('.consulta') ? els[0] : null;
    const codigo = els.map((el) => $('.carimbo-astryx', el)?.getAttribute('aria-label')).find(Boolean) ?? '';
    return {
      id: idDe(els[0]),
      els,
      hora: /(\d{1,2}:\d{2})/.exec(texto(consulta))?.[1] ?? '',
      pergunta: texto(consulta && $('q, strong', consulta)),
      codigo,
      esperando: els.some((el) => el.getAttribute('aria-busy') === 'true') || (els.length === 1 && !!consulta),
      ...resumir(els),
    };
  });
}

/** Na tela larga só o turno escolhido fica no laudo, com "Onde mexer" aberto.
 *  Base legal, fontes e consultas de apoio seguem recolhidas. */
export function mostrarTurno(turnos: Turno[], ativo: string | null) {
  for (const t of turnos) for (const el of t.els) el.classList.toggle('fora-do-laudo', t.id !== ativo);
}

const abertos = new WeakSet<Element>();
export function abrirDemonstracoes(feed: HTMLElement) {
  $$<HTMLDetailsElement>('details:is(.onde-mexer, .laudo-detalhes)', feed).forEach((d) => {
    if (abertos.has(d)) return;
    abertos.add(d);
    d.open = true;
  });
}

/** Texto do laudo, com as partes recolhidas abertas, sem botões nem campos. */
export function textoDoLaudo(feed: HTMLElement, turno: Turno) {
  // O laudo copiado leva também o que está recolhido (base legal, consultas).
  const fechados = turno.els.flatMap((el) => $$<HTMLDetailsElement>('details:not([open])', el));
  fechados.forEach((d) => { d.open = true; });
  feed.classList.add('copiando');
  const partes = turno.els.map((el) => el.innerText.trim()).filter(Boolean);
  feed.classList.remove('copiando');
  fechados.forEach((d) => { d.open = false; });
  return partes.join('\n\n').replace(/\n{3,}/g, '\n\n');
}
