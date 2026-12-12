import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

// https://vite.dev/config/
export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
  build: {
    chunkSizeWarningLimit: 900,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'pdfjs',
              test: /node_modules\/pdfjs-dist/,
            },
            {
              name: 'pdflib',
              test: /node_modules\/(pdf-lib|@pdf-lib|pako)/,
            },
            {
              name: 'vendor',
              test: /node_modules\/(react|react-dom|lucide-react)/,
            },
          ],
        },
      },
    },
  },
});
