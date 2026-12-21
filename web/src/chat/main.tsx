import { StrictMode, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import '@astryxdesign/core/astryx.css';
import './chat.css';
import { TemaApp, type Modo } from '../compartilhado/tema';
import { Mesa } from './Mesa';
import { Gavetas } from './Historico';
import { Reforma } from './Reforma';
import { Compositor } from './Compositor';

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
      <Mesa alvoDeteccao={document.getElementById('deteccao')!} alvoInicio={inicio} />
    </TemaApp>
  );
}

// O começo rápido passa a ser desenhado pelo React.
document.getElementById('inicioRapido')!.replaceChildren();
createRoot(document.getElementById('mesa-raiz')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
