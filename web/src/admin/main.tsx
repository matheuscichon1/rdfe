import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../compartilhado/global.css';
import './admin.css';
import { Admin } from './Admin';

createRoot(document.getElementById('raiz')!).render(
  <StrictMode>
    <Admin />
  </StrictMode>,
);
