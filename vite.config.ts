import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import type { IncomingMessage, ServerResponse } from 'http';
import path from 'path';
import { defineConfig, loadEnv, type Plugin } from 'vite';

const NVIDIA_NIM_SCHNELL_ENDPOINT =
  'https://ai.api.nvidia.com/v1/genai/black-forest-labs/flux.1-schnell';
const NVIDIA_NIM_DEV_ENDPOINT =
  'https://ai.api.nvidia.com/v1/genai/black-forest-labs/flux.1-dev';
const NVIDIA_NIM_TIMEOUT_MS = 45_000;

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
  'VITE_NVIDIA_FLUX_SCHNELL_KEY',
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

function readRequestBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer | string) => {
      chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

function isSameOriginHeader(req: IncomingMessage): boolean {
  const originHeader = req.headers.origin;
  if (!originHeader || typeof originHeader !== 'string') return true;
  try {
    const originHost = new URL(originHeader).host;
    const forwardedHostRaw = req.headers['x-forwarded-host'];
    const forwardedHost = Array.isArray(forwardedHostRaw)
      ? forwardedHostRaw[0]?.split(',')[0]?.trim()
      : forwardedHostRaw?.split(',')[0]?.trim();
    const hostHeader = typeof req.headers.host === 'string' ? req.headers.host : '';
    const requestHost = forwardedHost || hostHeader;
    return Boolean(requestHost && originHost === requestHost);
  } catch {
    return false;
  }
}

function base64ToDataUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('data:image/')) return trimmed;
  const clean = trimmed.replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/=]{64,}$/.test(clean)) return '';
  const mime = clean.startsWith('iVBOR')
    ? 'image/png'
    : clean.startsWith('UklGR')
      ? 'image/webp'
      : 'image/jpeg';
  return `data:${mime};base64,${clean}`;
}

function createNvidiaDevProxyPlugin(loadedEnv: Record<string, string>): Plugin {
  return {
    name: 'onbound-nvidia-dev-proxy',
    configureServer(server) {
      server.middlewares.use('/api/nvidia-image', async (req, res, next) => {
        if (req.url && req.url !== '/' && !req.url.startsWith('/?')) {
          next();
          return;
        }
        if (!isSameOriginHeader(req)) {
          sendJson(res, 403, { error: 'Forbidden origin', status: 403 });
          return;
        }
        if (req.method !== 'POST') {
          res.setHeader('Allow', 'POST');
          sendJson(res, 405, { error: 'Method Not Allowed', status: 405 });
          return;
        }

        const rawKeys = [
          loadedEnv.VITE_NVIDIA_API_KEY,
          process.env.VITE_NVIDIA_API_KEY,
          loadedEnv.NVIDIA_API_KEY,
          process.env.NVIDIA_API_KEY,
        ]
          .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
          .flatMap((v) => v.split(/[\n,;]+/).map((k) => k.trim().replace(/^["']|["']$/g, '')))
          .filter(Boolean);
        const keys = Array.from(new Set(rawKeys));

        if (keys.length === 0) {
          sendJson(res, 503, {
            error: 'NVIDIA NIM not configured (missing VITE_NVIDIA_API_KEY or NVIDIA_API_KEY)',
            status: 503,
            code: 'not_configured',
          });
          return;
        }

        try {
          const rawBody = await readRequestBody(req);
          const body = rawBody ? (JSON.parse(rawBody) as Record<string, unknown>) : {};
          const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
          if (!prompt || prompt.length > 2500) {
            sendJson(res, 400, { error: 'Valid prompt is required', status: 400 });
            return;
          }

          const rawQuality =
            typeof body.qualityTier === 'string' ? body.qualityTier.trim().toLowerCase() : 'mid';
          const isHigh = rawQuality === 'high' || rawQuality === 'max';
          const width = Math.min(1536, Math.max(512, Math.round(Number(body.width || 1024) / 64) * 64));
          const height = Math.min(1536, Math.max(512, Math.round(Number(body.height || 1024) / 64) * 64));
          const endpoint = isHigh ? NVIDIA_NIM_DEV_ENDPOINT : NVIDIA_NIM_SCHNELL_ENDPOINT;
          const modelName = isHigh ? 'black-forest-labs/flux.1-dev' : 'black-forest-labs/flux.1-schnell';

          const payloadBody: Record<string, unknown> = isHigh
            ? { prompt, mode: 'base', cfg_scale: 3.5, width, height, steps: 30 }
            : { prompt, width, height, steps: 4 };

          let lastStatus = 502;
          let lastError = 'NVIDIA NIM image generation unavailable';
          let skipRetry = false;

          for (const apiKey of keys) {
            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), NVIDIA_NIM_TIMEOUT_MS);
            try {
              let upstream = await fetch(endpoint, {
                method: 'POST',
                headers: {
                  Authorization: `Bearer ${apiKey}`,
                  Accept: 'application/json',
                  'Content-Type': 'application/json',
                },
                body: JSON.stringify(payloadBody),
                signal: controller.signal,
              });

              if (upstream.status === 400 || upstream.status === 422) {
                upstream = await fetch(endpoint, {
                  method: 'POST',
                  headers: {
                    Authorization: `Bearer ${apiKey}`,
                    Accept: 'application/json',
                    'Content-Type': 'application/json',
                  },
                  body: JSON.stringify({
                    prompt,
                    width: 1024,
                    height: 1024,
                    steps: isHigh ? 28 : 4,
                  }),
                  signal: controller.signal,
                });
              }

              if (!upstream.ok) {
                const errText = await upstream.text().catch(() => '');
                lastStatus = upstream.status;
                lastError = errText.trim().slice(0, 400) || `NVIDIA NIM HTTP ${upstream.status}`;
                continue;
              }

              const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
              if (contentType.startsWith('image/')) {
                const arrayBuf = await upstream.arrayBuffer();
                const mime = contentType.split(';')[0].trim() || 'image/jpeg';
                sendJson(res, 200, {
                  imageUrl: `data:${mime};base64,${Buffer.from(arrayBuf).toString('base64')}`,
                  width,
                  height,
                  model: modelName,
                  provider: 'NVIDIA NIM • FLUX',
                });
                return;
              }

              const json = (await upstream.json()) as {
                image?: string;
                seed?: number;
                artifacts?: Array<{ base64?: string; seed?: number }>;
                data?: Array<{ b64_json?: string; url?: string }>;
              };
              const firstArtifact = Array.isArray(json.artifacts) ? json.artifacts[0] : undefined;
              const firstData = Array.isArray(json.data) ? json.data[0] : undefined;
              const rawB64 =
                (typeof json.image === 'string' && json.image.trim()) ||
                (typeof firstArtifact?.base64 === 'string' && firstArtifact.base64.trim()) ||
                (typeof firstData?.b64_json === 'string' && firstData.b64_json.trim()) ||
                '';
              const imageUrl =
                base64ToDataUrl(rawB64) ||
                (typeof firstData?.url === 'string' && /^https?:\/\//i.test(firstData.url.trim())
                  ? firstData.url.trim()
                  : '');

              if (!imageUrl) {
                lastStatus = 502;
                lastError = 'NVIDIA NIM returned an invalid payload without image or artifacts[0].base64';
                continue;
              }

              sendJson(res, 200, {
                imageUrl,
                width,
                height,
                seed: firstArtifact?.seed ?? json.seed,
                model: modelName,
                provider: 'NVIDIA NIM • FLUX',
              });
              return;
            } catch (err) {
              const isAbort = err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError');
              const isNetworkTypeErr =
                err instanceof TypeError ||
                (err instanceof Error && err.message.toLowerCase().includes('failed to fetch'));

              if (isAbort) {
                lastStatus = 504;
                lastError = `NVIDIA NIM timed out after ${Math.round(NVIDIA_NIM_TIMEOUT_MS / 1000)}s`;
                skipRetry = true;
                break;
              }
              if (isNetworkTypeErr) {
                lastStatus = 502;
                lastError = err instanceof Error ? err.message : 'NVIDIA NIM network fetch failed';
                skipRetry = true;
                break;
              }

              lastStatus = 502;
              lastError = err instanceof Error ? err.message : 'NVIDIA NIM network error';
              continue;
            } finally {
              clearTimeout(timeout);
            }
          }

          sendJson(res, lastStatus, { error: lastError, status: lastStatus, skipRetry });
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'NVIDIA NIM network error';
          sendJson(res, 502, { error: msg, status: 502, skipRetry: true });
        }
      });
    },
  };
}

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
      createNvidiaDevProxyPlugin(loaded),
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
