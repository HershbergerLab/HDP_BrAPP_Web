import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// `base: './'` keeps every asset path relative so the built app can be served
// from any sub-path (GitHub Pages, a Breedbase static dir, a file share, ...).
export default defineConfig({
  base: './',
  plugins: [react()],
  worker: { format: 'es' },
  // Plotly (lazy-loaded with the first plot) is ~4.7 MB on its own.
  build: { chunkSizeWarningLimit: 5000 },
  test: {
    environment: 'node',
    include: ['test/**/*.test.js'],
  },
});
