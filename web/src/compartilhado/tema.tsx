import { useCallback, useState, type ReactNode } from 'react';
import { Theme } from '@astryxdesign/core/theme';
import { InternationalizationProvider } from '@astryxdesign/core/i18n';
import ptBR from '@astryxdesign/core/locales/pt-BR.generated.js';
import { themes, defaultThemeSlug } from '../astryx-themes';

// A mesma chave e o mesmo atributo das páginas antigas (data-tema no <html>
// e 'cavok.tema' no localStorage), para o tema valer em todo o site.
export type Modo = 'light' | 'dark';

function modoInicial(): Modo {
  return document.documentElement.getAttribute('data-tema') === 'escuro' ? 'dark' : 'light';
}

export function useTema() {
  const [modo, setModo] = useState<Modo>(modoInicial);
  const alternar = useCallback(() => {
    setModo((atual) => {
      const novo: Modo = atual === 'dark' ? 'light' : 'dark';
      const tema = novo === 'dark' ? 'escuro' : 'claro';
      document.documentElement.setAttribute('data-tema', tema);
      document.documentElement.setAttribute('data-theme', novo);
      try {
        if (window.KMM?.cookies?.permitePreferencias()) localStorage.setItem('cavok.tema', tema);
      } catch {
        /* localStorage bloqueado: o tema vale só nesta visita */
      }
      return novo;
    });
  }, []);
  return { modo, alternar };
}

export function TemaApp({ modo, children }: { modo: Modo; children: ReactNode }) {
  return (
    <InternationalizationProvider locale="pt-BR" messages={{ 'pt-BR': ptBR }}>
      <Theme theme={themes[defaultThemeSlug]} mode={modo}>
        {children}
      </Theme>
    </InternationalizationProvider>
  );
}
