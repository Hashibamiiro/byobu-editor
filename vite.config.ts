import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import pwa from './src/pwa/build.mjs';

export default defineConfig({
  plugins: [react(), pwa()],
  base: './',
  // Used only by the Lua worker, so the first scan misses it and would reload the page later.
  optimizeDeps: { include: ['wasmoon'] },
  server: {
    proxy: {
      '/comfy': {
        target: 'http://127.0.0.1:8188',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/comfy(?=\/|$)/, ''),
      },
      '/nai-api': {
        target: 'https://api.novelai.net',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/nai-api(?=\/|$)/, ''),
      },
      '/nai': {
        target: 'https://image.novelai.net',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/nai(?=\/|$)/, ''),
      },
    },
  },
});
