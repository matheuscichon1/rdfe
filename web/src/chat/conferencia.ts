import { $, $$, aviso } from './dom';

/* Laudo como lista de conferência. As respostas ainda são HTML do chat
   antigo; aqui só se acrescenta "Já corrigi", filtros, progresso e "Copiar". */

const CHAVE_CORRIGIDOS = 'cavok-corrigidos';

function lerCorrigidos(): string[] {
  try { const v = JSON.parse(localStorage.getItem(CHAVE_CORRIGIDOS) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
}

function chaveAchado(a: HTMLElement) {
  const t = (a.closest('.laudo')?.querySelector('.laudo-cabecalho, header')?.textContent || '') + '|' + a.textContent;
  let h = 5381;
  for (let i = 0; i < t.length; i++) h = ((h << 5) + h + t.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

function copiar(texto: string) {
  const ok = () => aviso(`Rota copiada: ${texto}`, 'ok');
  if (navigator.clipboard && window.isSecureContext) {
    navigator.clipboard.writeText(texto).then(ok, () => aviso('Não foi possível copiar', 'erro'));
    return;
  }
  const t = document.createElement('textarea');
  t.value = texto;
  document.body.appendChild(t);
  t.select();
  try { document.execCommand('copy'); ok(); } catch { /* sem cópia */ }
  t.remove();
}

const pendencias = (laudo: Element) => $$('.achado', laudo).filter((a) => !a.closest('.validados'));

function atualizarConferencia(laudo: HTMLElement | null) {
  if (!laudo) return;
  const box = $('.conferencia', laudo);
  if (!box) return;
  const itens = pendencias(laudo);
  const feitos = itens.filter((a) => a.classList.contains('corrigido')).length;
  $('.conferencia-texto', box)!.innerHTML = `<b>${feitos}</b> de <b>${itens.length}</b> ${itens.length === 1 ? 'pendência corrigida' : 'pendências corrigidas'}`;
  $('.conferencia-barra', box)!.style.width = itens.length ? `${(feitos / itens.length) * 100}%` : '0';
  laudo.classList.toggle('tudo-corrigido', itens.length > 0 && feitos === itens.length);
  // Esconde a tela inteira quando o filtro deixa ela sem itens.
  $$('.local', laudo).forEach((loc) => {
    if (loc.closest('.validados')) return;
    loc.classList.toggle('hidden', !$$('.achado', loc).some((a) => getComputedStyle(a).display !== 'none'));
  });
}

export function alternarCorrigido(a: HTMLElement) {
  const v = !a.classList.contains('corrigido');
  a.classList.toggle('corrigido', v);
  try {
    const lista = lerCorrigidos().filter((k) => k !== a.dataset.chave);
    if (v && a.dataset.chave) lista.push(a.dataset.chave);
    localStorage.setItem(CHAVE_CORRIGIDOS, JSON.stringify(lista.slice(-300)));
  } catch { /* armazenamento indisponível */ }
  $('.marcar', a)?.setAttribute('aria-pressed', String(v));
  atualizarConferencia(a.closest<HTMLElement>('.laudo'));
}

export function melhorarLaudo(laudo: HTMLElement) {
  if (laudo.dataset.mesa) return;
  const achados = pendencias(laudo);
  if (!achados.length) return;
  laudo.dataset.mesa = '1';
  const salvos = lerCorrigidos();
  let primeiro = true;
  achados.forEach((a) => {
    a.dataset.chave = chaveAchado(a);
    if (salvos.includes(a.dataset.chave)) a.classList.add('corrigido');
    a.tabIndex = -1;
    const corpo = a.children[1];
    // A fonte (rejeição e regra) fica à vista; só o passo a passo recolhe.
    const sugestao = $('.sugestao', a);
    if (sugestao && corpo) {
      const det = document.createElement('details');
      det.className = 'achado-mais';
      det.innerHTML = '<summary>Como corrigir</summary>';
      det.appendChild(sugestao);
      if (primeiro) det.open = true;
      corpo.appendChild(det);
    }
    const origem = $('.achado-origem', a);
    if (origem && corpo) {
      const base = document.createElement('details');
      base.className = 'achado-mais achado-base';
      base.innerHTML = '<summary>Ver base legal</summary>';
      origem.textContent = (origem.textContent || '').replace(/^Fonte:\s*/, '');
      base.appendChild(origem);
      corpo.appendChild(base);
    }
    primeiro = false;
    const titulo = $('.achado-titulo', a);
    if (titulo) {
      const acoes = document.createElement('span');
      acoes.className = 'achado-acoes';
      const badge = titulo.lastElementChild;
      if (badge && !badge.classList.contains('achado-campo')) acoes.appendChild(badge);
      const marcar = document.createElement('button');
      marcar.type = 'button';
      marcar.className = 'marcar';
      marcar.setAttribute('aria-pressed', String(a.classList.contains('corrigido')));
      marcar.textContent = 'Já corrigi';
      marcar.addEventListener('click', () => alternarCorrigido(a));
      acoes.appendChild(marcar);
      titulo.appendChild(acoes);
    }
  });
  $$('.local-rota', laudo).forEach((r) => {
    const rota = (r.textContent?.match(/\/cvk\/\S+/) || [])[0];
    if (!rota) return;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'copiar-rota';
    b.textContent = 'Copiar';
    b.title = `Copiar ${rota}`;
    b.addEventListener('click', () => copiar(rota));
    r.appendChild(b);
  });
  const box = document.createElement('div');
  box.className = 'conferencia';
  box.innerHTML = `
    <span class="conferencia-texto"></span>
    <span class="conferencia-trilho" aria-hidden="true"><span class="conferencia-barra"></span></span>
    <span class="conferencia-filtros" role="group" aria-label="Mostrar">
      <button type="button" data-filtro="" aria-pressed="true">Todas</button>
      <button type="button" data-filtro="ausente" aria-pressed="false">Pendências</button>
      <button type="button" data-filtro="alerta" aria-pressed="false">Alertas</button>
      <button type="button" data-filtro="aberto" aria-pressed="false">Não corrigidas</button>
    </span>
    <span class="conferencia-dica"><kbd>J</kbd> <kbd>K</kbd> navegam entre as pendências, <kbd>X</kbd> marca como corrigida.</span>`;
  box.addEventListener('click', (ev) => {
    const b = (ev.target as Element).closest<HTMLElement>('[data-filtro]');
    if (!b) return;
    $$('[data-filtro]', box).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    if (b.dataset.filtro) laudo.dataset.filtro = b.dataset.filtro;
    else delete laudo.dataset.filtro;
    atualizarConferencia(laudo);
  });
  const topo = $('.laudo-topo', laudo);
  (topo || laudo.firstElementChild)?.insertAdjacentElement('afterend', box);
  if (!$('.achado-alerta', laudo)) $('[data-filtro="alerta"]', box)?.remove();
  if (!$('.achado-ausente', laudo)) $('[data-filtro="ausente"]', box)?.remove();
  atualizarConferencia(laudo);
}

/** J/K: anda entre as pendências do último laudo. */
export function moverFoco(delta: number) {
  const laudos = $$('.laudo', document.getElementById('conversationFeed')!).filter((l) => l.dataset.mesa && getComputedStyle(l).display !== 'none');
  const laudo = laudos[laudos.length - 1];
  if (!laudo) return;
  const itens = pendencias(laudo).filter((a) => getComputedStyle(a).display !== 'none');
  if (!itens.length) return;
  let i = itens.findIndex((a) => a.classList.contains('em-foco'));
  $$('.achado.em-foco').forEach((a) => a.classList.remove('em-foco'));
  i = i < 0 ? (delta > 0 ? 0 : itens.length - 1) : Math.min(itens.length - 1, Math.max(0, i + delta));
  itens[i].classList.add('em-foco');
  itens[i].focus({ preventScroll: true });
  itens[i].scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}
