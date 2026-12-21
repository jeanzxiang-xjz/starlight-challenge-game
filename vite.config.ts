import { defineConfig } from 'vite';

export default defineConfig({
  // GitHub Pages serves the site from /starlight-challenge-game/; the deploy workflow sets VITE_BASE.
  base: process.env.VITE_BASE || '/',
  server: { port: 5173, host: true },
  preview: { port: 4173, host: true },
  build: { target: 'es2022', chunkSizeWarningLimit: 800 },
});
