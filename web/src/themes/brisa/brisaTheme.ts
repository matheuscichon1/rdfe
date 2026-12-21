import {defineTheme} from '@astryxdesign/core/theme';
import {themePalette} from '@astryxdesign/core/palette';
import {neutralTheme} from '@astryxdesign/theme-neutral';

// Leve: acento azul-lavanda, neutros quentes, estados em tons pastel.
// Movimento "expressive": entradas com um leve passo além do ponto final.
export const brisaTheme = defineTheme({
  name: 'brisa',
  extends: neutralTheme,
  palette: themePalette({
    accent: '#6b7cf0',
    neutral: '#7f8296',
    success: '#3fae8a',
    warning: '#e0a23c',
    danger: '#e26d6d',
    info: '#4fa3d9',
    recipe: 'astryx-oklch-v2',
  }),
  radius: {base: 4, multiplier: 1.6},
  motion: {tempo: 1.05, character: 'expressive'},
  tokens: {
    '--color-background-body': ['#fbfaf7', '#17181f'],
    '--shadow-low': '0 1px 2px light-dark(#3b3f5c14, #00000066), 0 2px 8px light-dark(#3b3f5c0d, #00000040)',
    '--shadow-med': '0 4px 14px light-dark(#3b3f5c1a, #00000073)',
  },
  components: {
    button: {
      base: {
        borderRadius: 'var(--radius-full)',
        transition: 'transform var(--duration-fast-max) var(--ease-entrance), box-shadow var(--duration-fast-max) var(--ease-standard), background-color var(--duration-fast) var(--ease-standard)',
        ':hover': {transform: 'translateY(-1px)', boxShadow: 'var(--shadow-low)'},
        ':active': {transform: 'translateY(0) scale(0.98)'},
      },
    },
    card: {
      base: {
        borderRadius: 'var(--radius-container)',
        boxShadow: 'var(--shadow-low)',
        transition: 'transform var(--duration-medium) var(--ease-entrance), box-shadow var(--duration-medium) var(--ease-standard)',
        ':hover': {transform: 'translateY(-2px)', boxShadow: 'var(--shadow-med)'},
      },
    },
  },
});
