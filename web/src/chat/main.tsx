import { Correcao, type DadosCorrecao } from './Correcao';
import { Cadastro, type DadosCadastro } from './Cadastro';
import { Lote, type DadosLote } from './Lote';
import { Retorno, type DadosRetorno } from './Retorno';
import { Web, type EstadoWeb } from './Web';
import { Perguntar, type DadosPerguntar } from './Perguntar';
import { StrictMode, useSyncExternalStore, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { flushSync } from 'react-dom';
import '@astryxdesign/core/astryx.css';
import './chat.css';
import '../compartilhado/bancada.css';
import './bancada-chat.css';
import { TemaApp, type Modo } from '../compartilhado/tema';
import { Mesa } from './Mesa';
import { Bancada } from './Bancada';
import { Gavetas } from './Historico';
import { Reforma } from './Reforma';
import { Compositor } from './Compositor';
import { Diagnostico, type DadosDiagnostico } from './Diagnostico';

// O tema é do chat antigo (data-tema no <html>); o Astryx só acompanha.
const raiz = document.documentElement;
function useModo(): Modo {
  return useSyncExternalStore(
    (avisar) => { const mo = new MutationObserver(avisar); mo.observe(raiz, { attributeFilter: ['data-tema'] }); return () => mo.disconnect(); },
    () => (raiz.getAttribute('data-tema') === 'escuro' ? 'dark' : 'light'),
  );
}

function App() {
  const modo = useModo();
  const inicio = document.getElementById('inicioRapido')!;
  return (
    <TemaApp modo={modo}>
      <Gavetas />
      <Reforma />
      <Compositor />
      <Bancada />
      <Mesa alvoDeteccao={document.getElementById('deteccao')!} alvoInicio={inicio} />
    </TemaApp>
  );
}

// Respostas do chat: cada cartão é uma raiz React própria, criada pelo script antigo.
function Ilha({ children }: { children: ReactNode }) {
  return <TemaApp modo={useModo()}>{children}</TemaApp>;
}
const raizes = new WeakMap<Element, Root>();
function desenhar(el: Element, no: ReactNode) {
  let r = raizes.get(el);
  if (!r) { r = createRoot(el); raizes.set(el, r); }
  // Síncrono: o script antigo lê o cartão logo depois (aria-busy, texto, anexos).
  flushSync(() => r.render(<Ilha>{no}</Ilha>));
}
window.cavokRespostas = {
  diagnostico: (el, d) => desenhar(el, <Diagnostico d={d} />),
  perguntar: (el, d) => desenhar(el, <Perguntar d={d} />),
  web: (el, e) => desenhar(el, <Web e={e} />),
  retorno: (el, d) => desenhar(el, <Retorno d={d} />),
  lote: (el, d) => desenhar(el, <Lote d={d} />),
  cadastro: (el, d) => desenhar(el, <Cadastro d={d} />),
  correcao: (el, d) => desenhar(el, <Correcao d={d} />),
};
declare global {
  interface Window { cavokRespostas: { diagnostico: (el: Element, d: DadosDiagnostico) => void; perguntar: (el: Element, d: DadosPerguntar) => void; web: (el: Element, e: EstadoWeb) => void; retorno: (el: Element, d: DadosRetorno) => void; lote: (el: Element, d: DadosLote) => void; cadastro: (el: Element, d: DadosCadastro) => void; correcao: (el: Element, d: DadosCorrecao) => void } }
}

// O começo rápido passa a ser desenhado pelo React.
document.getElementById('inicioRapido')!.replaceChildren();
createRoot(document.getElementById('mesa-raiz')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
