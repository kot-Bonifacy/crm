import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],
  base: '/crm/',
  server: {
    host: '0.0.0.0',
    port: 5173,
    proxy: {
      // W trybie dev frontend pod /crm/ wola API pod /crm/api,
      // a Vite proxuje to do backendu (port 5000), strippujac '/crm'.
      '/crm/api': {
        target: 'http://localhost:5000',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/crm/, ''),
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
