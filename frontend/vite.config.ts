import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],
  base: '/stronka/',
  server: {
    host: '0.0.0.0',
    port: 5173,
    proxy: {
      // W trybie dev frontend pod /stronka/ wola API pod /stronka/api,
      // a Vite proxuje to do backendu (port 5000), strippujac '/stronka'.
      '/stronka/api': {
        target: 'http://localhost:5000',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/stronka/, ''),
      },
    },
  },
  preview: {
    host: '0.0.0.0',
    port: 4173,
  },
  build: {
    outDir: 'dist',
    sourcemap: true,
  },
});
