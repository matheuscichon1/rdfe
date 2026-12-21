import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../compartilhado/global.css';
import './entrar.css';
import { Entrar } from './Entrar';

createRoot(document.getElementById('raiz')!).render(
  <StrictMode>
    <Entrar />
  </StrictMode>,
);
