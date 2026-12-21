/**
 * Botões do compositor em Astryx: anexar, limpar, validar/perguntar, formatar e "Complementar com a web".
 * @input  Botões antigos (ids *Legado, escondidos) e #askWebToggle; o script antigo segue dono do estado.
 * @output Portais em #compositorAcoes, #compositorFormatar e #compositorWeb.
 * @position Etapa 4 da migração do chat. O campo #jsonPayloadInput não muda.
 */
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@astryxdesign/core/Button';
import { IconButton } from '@astryxdesign/core/IconButton';
import { Switch } from '@astryxdesign/core/Switch';

type Espelho = { texto: string; oculto: boolean; desabilitado: boolean };

/** Acompanha o texto, o "hidden" e o "disabled" de um botão antigo. */
function useEspelho(id: string): Espelho {
  const ler = (): Espelho => {
    const el = document.getElementById(id) as HTMLButtonElement | null;
    return { texto: el?.textContent?.trim() ?? '', oculto: !el || el.classList.contains('hidden'), desabilitado: !!el?.disabled };
  };
  const [e, setE] = useState(ler);
  useEffect(() => {
    const el = document.getElementById(id);
    if (!el) return;
    const obs = new MutationObserver(() => setE(ler()));
    obs.observe(el, { attributes: true, attributeFilter: ['class', 'disabled'], childList: true, characterData: true, subtree: true });
    return () => obs.disconnect();
  }, [id]);
  return e;
}

const clicar = (id: string) => (document.getElementById(id) as HTMLButtonElement | null)?.click();

const IcoClipe = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="m16 6-8.414 8.586a2 2 0 0 0 2.829 2.829l8.414-8.586a4 4 0 1 0-5.657-5.657l-8.379 8.551a6 6 0 1 0 8.485 8.485l8.379-8.551" />
  </svg>
);
const IcoX = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M18 6 6 18" /><path d="m6 6 12 12" />
  </svg>
);

function Acoes() {
  const validar = useEspelho('validateBtnLegado');
  const limpar = useEspelho('clearInputBtnLegado');
  return (
    <>
      <IconButton id="attachJsonBtn" variant="ghost" label="Abrir JSON, XML ou ZIP com várias notas" icon={<IcoClipe />} onClick={() => clicar('attachJsonBtnLegado')} />
      {!limpar.oculto && <IconButton id="clearInputBtn" variant="ghost" label="Limpar o campo" icon={<IcoX />} onClick={() => clicar('clearInputBtnLegado')} />}
      <Button id="validateBtn" variant="primary" label={validar.texto || 'Validar'} isDisabled={validar.desabilitado} onClick={() => clicar('validateBtnLegado')} />
    </>
  );
}

function Formatar() {
  const f = useEspelho('composerFormatBtnLegado');
  if (f.oculto) return null;
  return <Button id="composerFormatBtn" variant="ghost" size="sm" label="Formatar" onClick={() => clicar('composerFormatBtnLegado')} />;
}

function Web() {
  const caixa = document.getElementById('askWebToggle') as HTMLInputElement | null;
  const [ligado, setLigado] = useState(!!caixa?.checked);
  useEffect(() => {
    if (!caixa) return;
    // O script antigo lê a preferência salva depois de montar; acompanha a caixa original.
    const sync = () => setLigado(caixa.checked);
    sync();
    caixa.addEventListener('change', sync);
    const t = setTimeout(sync, 0);
    return () => { caixa.removeEventListener('change', sync); clearTimeout(t); };
  }, [caixa]);
  if (!caixa) return null;
  return (
    <span title="Cada busca na web usa uma cota diária. É preciso entrar na conta.">
      <Switch
        label="Complementar com a web"
        size="sm"
        value={ligado}
        onChange={(v) => {
          caixa.checked = v;
          caixa.dispatchEvent(new Event('change', { bubbles: true }));
        }}
      />
    </span>
  );
}

export function Compositor() {
  const acoes = document.getElementById('compositorAcoes');
  const fmt = document.getElementById('compositorFormatar');
  const web = document.getElementById('compositorWeb');
  return (
    <>
      {acoes && createPortal(<Acoes />, acoes)}
      {fmt && createPortal(<Formatar />, fmt)}
      {web && createPortal(<Web />, web)}
    </>
  );
}
