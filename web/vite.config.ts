import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

// As páginas React saem direto em ../docs, ao lado das páginas antigas,
// porque o GitHub Pages publica a pasta docs/ sem etapa de build.
// Só docs/app (os bundles) é apagada a cada build; o resto de docs/ fica.
export default defineConfig({
  root: __dirname,
  base: './',
  publicDir: false,
  plugins: [react()],
  build: {
    outDir: resolve(__dirname, '../docs'),
    emptyOutDir: false,
    assetsDir: 'app',
    rollupOptions: {
      input: {
        entrar: resolve(__dirname, 'entrar.html'), admin: resolve(__dirname, 'admin.html'), index: resolve(__dirname, 'index.html'),
      },
    },
  },
});
