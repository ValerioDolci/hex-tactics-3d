import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

// Il core di regole si importa da hex-tactics così com'è, senza copiarlo.
// Le cartelle di hex-tactics con gli stessi alias del suo vite.config.ts.
const ht = (p: string) => fileURLToPath(new URL(`../hex-tactics/src/${p}`, import.meta.url));

export default defineConfig({
  base: './',
  resolve: {
    alias: {
      '@config': ht('config.ts'),
      '@core': ht('core'),
      '@data': ht('data'),
      '@entities': ht('entities'),
      '@ai': ht('ai'),
      '@utils': ht('utils'),
      '@ui': ht('ui'),
    },
    dedupe: ['three'],
  },
  server: { fs: { allow: ['..'] } },
  // noctil carica il suo .wasm con import.meta.url: il pre-bundle lo romperebbe.
  optimizeDeps: { exclude: ['@noctil/three'] },
  build: {
    target: 'es2022',
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL('index.html', import.meta.url)),
        demo01: fileURLToPath(new URL('demo-01.html', import.meta.url)),
        bug: fileURLToPath(new URL('bug-instanced.html', import.meta.url)),
      },
    },
  },
});
