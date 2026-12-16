import { fileURLToPath } from 'node:url';
import type { IncomingMessage, ServerResponse } from 'node:http';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import apiLogHandler from './api/log.ts';
import apiReportHandler from './api/report.ts';
import apiTokenHandler from './api/token.ts';

function localApiLogPlugin(): Plugin {
  const projectRoot = fileURLToPath(new URL('.', import.meta.url));

  const attachMiddleware = (middlewares: {
    use: (
      route: string,
      fn: (req: IncomingMessage, res: ServerResponse) => void,
    ) => void;
  }): void => {
    const localEnv = loadEnv('development', projectRoot, '');
    if (!process.env.SUPABASE_URL && localEnv.SUPABASE_URL) {
      process.env.SUPABASE_URL = localEnv.SUPABASE_URL;
    }
    if (
      !process.env.SUPABASE_SERVICE_ROLE_KEY &&
      localEnv.SUPABASE_SERVICE_ROLE_KEY
    ) {
      process.env.SUPABASE_SERVICE_ROLE_KEY = localEnv.SUPABASE_SERVICE_ROLE_KEY;
    }

    middlewares.use('/api/token', (req, res) => {
      void apiTokenHandler(req, res);
    });
    middlewares.use('/api/log', (req, res) => {
      void apiLogHandler(req, res);
    });
    middlewares.use('/api/report', (req, res) => {
      void apiReportHandler(req, res);
    });
  };

  return {
    name: 'local-api-log',
    configureServer(server) {
      attachMiddleware(server.middlewares);
    },
    configurePreviewServer(server) {
      attachMiddleware(server.middlewares);
    },
  };
}

// https://vite.dev/config/
export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss(), localApiLogPlugin()],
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
