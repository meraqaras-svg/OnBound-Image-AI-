import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { defineConfig, loadEnv } from 'vite';

const EXPOSED_CLIENT_ENV_KEYS = [
  'VITE_FIREBASE_API_KEY',
  'VITE_FIREBASE_AUTH_DOMAIN',
  'VITE_FIREBASE_PROJECT_ID',
  'VITE_FIREBASE_STORAGE_BUCKET',
  'VITE_FIREBASE_MESSAGING_SENDER_ID',
  'VITE_FIREBASE_APP_ID',
  'VITE_FIREBASE_DATABASE_ID',
  'FIREBASE_API_KEY',
  'FIREBASE_AUTH_DOMAIN',
  'FIREBASE_PROJECT_ID',
  'FIREBASE_STORAGE_BUCKET',
  'FIREBASE_MESSAGING_SENDER_ID',
  'FIREBASE_APP_ID',
  'FIREBASE_DATABASE_ID',
  'VITE_CF_ACCOUNT_ID',
  'VITE_CF_API_TOKEN',
  'VITE_RUNWARE_API_KEY',
  'VITE_MODELSLAB_KEY',
  'VITE_FAL_KEY',
  'FAL_KEY',
  'VITE_FAL_KEY2',
  'FAL_KEY2',
  'VITE_HF_TOKEN',
  'HF_TOKEN',
  'VITE_HF_TOKEN_2',
  'HF_TOKEN_2',
  'VITE_POLLINATIONS_KEY',
  'POLLINATIONS_KEY',
  'VITE_OPENROUTER_API_KEY',
  'OPENROUTER_API_KEY',
  'VITE_OPENROUTER_API_KEY_2',
  'OPENROUTER_API_KEY_2',
  'VITE_OPENROUTER_MODEL',
  'OPENROUTER_MODEL',
] as const;

export default defineConfig(({ mode }) => {
  const rootDir = import.meta.dirname;
  const loaded = loadEnv(mode, process.cwd(), '');

  const clientEnv: Record<string, string> = {};
  for (const key of EXPOSED_CLIENT_ENV_KEYS) {
    const val = loaded[key] ?? process.env[key] ?? '';
    if (val) {
      clientEnv[key] = val;
    }
  }

  return {
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(rootDir, 'dist');
          const srcAssets = path.resolve(rootDir, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, { recursive: true, force: true });
          }
        },
      },
    ],
    define: {
      __ONBOUND_ENV__: JSON.stringify(clientEnv),
    },
    resolve: {
      alias: {
        '@': path.resolve(rootDir, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
