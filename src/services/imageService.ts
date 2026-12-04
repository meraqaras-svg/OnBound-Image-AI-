import type {
  AspectRatio,
  ChatImageAttachment,
  GeneratedArtwork,
  GenerationProgress,
  ImageEngineMode,
  MembershipTier,
  QualityTier,
  StdStyleSubMode,
} from '../types/studio';
import {
  CELEBRITY_CLASSIFIER_PROMPT,
  type CelebrityCheckResult,
  parseCelebrityCheckResponse,
} from '../utils/celebrityGuard';
import { ASPECT_RATIO_SPECS } from '../utils/studioLogic';
import {
  type CloudflareAccountPair,
  type FalModelId,
  type HfModelId,
  type ModelslabModelId,
  type RunwareModelId,
  buildCloudflareAccountPool,
  buildTieredWaterfallPlan,
  isPollinationsRateLimitedOrPlaceholder,
} from '../utils/keyPool';
import { readEnv, readEnvKeyPool } from '../lib/env';
import {
  applyStyleAndEnginePrompt,
  buildNegativePrompt,
  getEngineDisplayLabel,
  smartEnhanceImagePrompt,
} from '../utils/promptQuality';

export { smartEnhanceImagePrompt };

export const NVIDIA_NIM_TIMEOUT_MS = 45_000;
export const RETRY_WINDOW_MS = 75_000;
export const SERVER_BUSY_TIMEOUT_MESSAGE = 'Sunucu yoğundu, lütfen tekrar deneyin.';
export const LOW_TIER_QUEUE_BUSY_MESSAGE = 'Şu an sunucu yoğun, isteğiniz gerçekleştirilemiyor.';

let activeConcurrentGenerations = 0;

export const INITIAL_STUDIO_GALLERY: GeneratedArtwork[] = [
  {
    id: 'seed-monolith-01',
    prompt:
      'Brutalist volcanic basalt monolith rising from black mirror water at dusk, razor-thin crimson horizon reflection, medium format architectural photography',
    imageUrl: '/src/assets/images/studio_obsidian_monolith_1796136212636.jpg',
    aspectRatio: '16:9',
    width: 1344,
    height: 768,
    engine: 'standard_hf',
    qualityTier: 'high',
    model: 'FLUX · HIGH',
    safetyOff: false,
    seed: 841920441,
    latencyMs: 2140,
    createdAt: new Date(Date.now() - 1000 * 60 * 14).toISOString(),
    source: 'preview',
  },
  {
    id: 'seed-chiaroscuro-02',
    prompt:
      'Matte carbon-fiber and smoked obsidian glass sculpture, single electric crimson rim light cutting geometric contours against pitch-black darkroom void',
    imageUrl: '/src/assets/images/studio_crimson_chiaroscuro_1796136213744.jpg',
    aspectRatio: '1:1',
    width: 1024,
    height: 1024,
    engine: 'standard_hf',
    styleSubMode: 'dark_editorial',
    qualityTier: 'high',
    model: 'FLUX · HIGH',
    safetyOff: false,
    seed: 409281733,
    latencyMs: 1860,
    createdAt: new Date(Date.now() - 1000 * 60 * 9).toISOString(),
    source: 'preview',
  },
  {
    id: 'seed-turbine-03',
    prompt:
      'Macro industrial photography of matte black anodized titanium aerospace turbine stator, CNC milled fins catching sharp crimson specular light',
    imageUrl: '/src/assets/images/studio_kinetic_turbine_1796136215191.jpg',
    aspectRatio: '16:9',
    width: 1344,
    height: 768,
    engine: 'standard_hf',
    styleSubMode: '3d_render',
    qualityTier: 'mid',
    model: 'FLUX · MID',
    safetyOff: false,
    seed: 672104918,
    latencyMs: 1620,
    createdAt: new Date(Date.now() - 1000 * 60 * 5).toISOString(),
    source: 'preview',
  },
  {
    id: 'seed-corridor-04',
    prompt:
      'Rain-slicked brutalist raw concrete corridor at 3 AM, deep obsidian shadows, recessed crimson architectural slit reflecting across wet black stone',
    imageUrl: '/src/assets/images/studio_noir_corridor_1796136215424.jpg',
    aspectRatio: '9:16',
    width: 768,
    height: 1344,
    engine: 'standard_hf',
    styleSubMode: 'cinematic_noir',
    qualityTier: 'low',
    model: 'FLUX · LOW',
    safetyOff: false,
    seed: 295418622,
    latencyMs: 2050,
    createdAt: new Date(Date.now() - 1000 * 60 * 2).toISOString(),
    source: 'preview',
  },
];

const MAX_POLLINATIONS_SEED = 2_147_483_647;

export function normalizePollinationsSeed(rawSeed: number = Date.now()): number {
  const normalized = Math.abs(Math.trunc(rawSeed)) % MAX_POLLINATIONS_SEED;
  return normalized > 0 ? normalized : 1;
}

export function buildPollinationsImageUrl(
  enhancedPrompt: string,
  width: number,
  height: number,
  seed: number = Date.now(),
  pollinationsKey?: string | null,
  model: 'flux' | 'flux-realism' = 'flux'
): string {
  const safeSeed = normalizePollinationsSeed(seed);
  if (pollinationsKey) {
    return `https://gen.pollinations.ai/image/${encodeURIComponent(enhancedPrompt)}?model=${model}&width=${width}&height=${height}&nologo=true&enhance=true&safe=true&seed=${safeSeed}&key=${encodeURIComponent(pollinationsKey)}`;
  }
  return `https://image.pollinations.ai/prompt/${encodeURIComponent(enhancedPrompt)}?model=${model}&width=${width}&height=${height}&nologo=true&enhance=true&safe=true&seed=${safeSeed}`;
}

export const NVIDIA_NIM_SCHNELL_ENDPOINT =
  'https://ai.api.nvidia.com/v1/genai/black-forest-labs/flux.1-schnell';
export const NVIDIA_NIM_DEV_ENDPOINT =
  'https://ai.api.nvidia.com/v1/genai/black-forest-labs/flux.1-dev';
export const NVIDIA_IMAGE_PROXY_ENDPOINT = '/api/nvidia-image';

export function resolveNvidiaNimEndpoint(qualityTier: QualityTier): string {
  return qualityTier === 'high' ? NVIDIA_NIM_DEV_ENDPOINT : NVIDIA_NIM_SCHNELL_ENDPOINT;
}

export function buildNvidiaNimRequestBody(params: {
  prompt: string;
  width: number;
  height: number;
  qualityTier: QualityTier;
}): Record<string, unknown> {
  if (params.qualityTier === 'high') {
    return {
      prompt: params.prompt,
      mode: 'base',
      cfg_scale: 3.5,
      width: params.width,
      height: params.height,
      steps: 30,
    };
  }
  return {
    prompt: params.prompt,
    width: params.width,
    height: params.height,
    steps: 4,
  };
}

/**
 * Determines whether an NVIDIA NIM fetch error should skip retrying additional
 * NVIDIA keys / passes and immediately fall back to Runware (FLUX).
 * Matches AbortError (45s timeout) and browser CORS / network failures (TypeError: Failed to fetch).
 */
export function isNvidiaImmediateFallbackError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  if (err.name === 'AbortError' || err.name === 'TimeoutError') return true;
  const msg = err.message.toLowerCase();
  if (
    err instanceof TypeError ||
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('load failed') ||
    msg.includes('aborted') ||
    msg.includes('timed out')
  ) {
    return true;
  }
  return false;
}

/**
 * Detects when `/api/nvidia-image` returned an HTML document (e.g. AI Studio static
 * preview SPA fallback where serverless `/api` routes are not mounted) instead of JSON.
 */
export function isHtmlProxyResponse(contentType: string, rawBody: string = ''): boolean {
  if (contentType.toLowerCase().includes('text/html')) return true;
  const trimmed = rawBody.trimStart().toLowerCase();
  return trimmed.startsWith('<!doctype') || trimmed.startsWith('<html');
}

function detectBase64ImageMime(cleanBase64: string): string {
  if (cleanBase64.startsWith('iVBOR')) return 'image/png';
  if (cleanBase64.startsWith('UklGR')) return 'image/webp';
  return 'image/jpeg';
}

function normalizeBase64ToDataUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('data:image/')) return trimmed;
  const clean = trimmed.replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/=]{16,}$/.test(clean)) return null;
  return `data:${detectBase64ImageMime(clean)};base64,${clean}`;
}

export function parseNvidiaImageResponse(
  payload: unknown
): { imageUrl: string; seed?: number } | null {
  if (!payload || typeof payload !== 'object') return null;
  const record = payload as {
    imageUrl?: unknown;
    image?: unknown;
    seed?: unknown;
    artifacts?: Array<{ base64?: unknown; seed?: unknown }>;
    data?: Array<{ b64_json?: unknown; url?: unknown }>;
  };

  const firstArtifact = Array.isArray(record.artifacts) ? record.artifacts[0] : undefined;
  const firstData = Array.isArray(record.data) ? record.data[0] : undefined;
  const resolvedSeed =
    typeof firstArtifact?.seed === 'number'
      ? firstArtifact.seed
      : typeof record.seed === 'number'
        ? record.seed
        : undefined;

  if (typeof record.imageUrl === 'string' && record.imageUrl.trim()) {
    const trimmed = record.imageUrl.trim();
    if (trimmed.startsWith('data:image/') || /^https?:\/\//i.test(trimmed)) {
      return { imageUrl: trimmed, seed: resolvedSeed };
    }
  }

  const rawBase64 =
    (typeof record.image === 'string' && record.image.trim()) ||
    (typeof firstArtifact?.base64 === 'string' && firstArtifact.base64.trim()) ||
    (typeof firstData?.b64_json === 'string' && firstData.b64_json.trim()) ||
    '';

  if (rawBase64) {
    const dataUrl = normalizeBase64ToDataUrl(rawBase64);
    if (dataUrl) {
      return { imageUrl: dataUrl, seed: resolvedSeed };
    }
  }

  const rawUrl = typeof firstData?.url === 'string' ? firstData.url.trim() : '';
  if (rawUrl && (/^https?:\/\//i.test(rawUrl) || rawUrl.startsWith('data:image/'))) {
    return { imageUrl: rawUrl, seed: resolvedSeed };
  }

  return null;
}

function getNvidiaDirectSchnellKey(): string {
  return (
    readEnvKeyPool(['VITE_NVIDIA_FLUX_SCHNELL_KEY', 'VITE_NVIDIA_API_KEY'])[0] ?? ''
  );
}

function getRunwareKeyPool(): string[] {
  return readEnvKeyPool(['VITE_RUNWARE_API_KEY', 'RUNWARE_API_KEY']);
}

function getModelslabKeyPool(): string[] {
  return readEnvKeyPool(['VITE_MODELSLAB_KEY', 'MODELSLAB_KEY']);
}

function getCloudflareAccountPool(): CloudflareAccountPair[] {
  return buildCloudflareAccountPool({
    primaryAccountIds: readEnv('VITE_CF_ACCOUNT_ID'),
    fallbackAccountIds: readEnv('CF_ACCOUNT_ID'),
    primaryTokens: readEnv('VITE_CF_API_TOKEN'),
    fallbackTokens: readEnv('CF_API_TOKEN'),
  });
}

function getFalKeyPool(): string[] {
  return readEnvKeyPool(['FAL_KEY', 'VITE_FAL_KEY', 'VITE_FAL_KEY2', 'FAL_KEY2']);
}

function getHfKeyPool(): string[] {
  return readEnvKeyPool(['VITE_HF_TOKEN', 'HF_TOKEN', 'VITE_HF_TOKEN_2', 'HF_TOKEN_2']);
}

function getPollinationsKeyPool(): string[] {
  return readEnvKeyPool(['VITE_POLLINATIONS_KEY', 'POLLINATIONS_KEY']);
}

function extractHeadersRecord(headers: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  headers.forEach((value, key) => {
    out[key.toLowerCase()] = value;
  });
  return out;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

function createTaskUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

async function fetchWithDeadline(
  input: string,
  init: RequestInit,
  deadlineMs: number
): Promise<Response | null> {
  const remaining = deadlineMs - Date.now();
  if (remaining <= 250) return null;

  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), Math.min(remaining, 14_000));
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } catch {
    return null;
  } finally {
    window.clearTimeout(timeout);
  }
}

const OPENROUTER_COMPLETIONS_URL = 'https://openrouter.ai/api/v1/chat/completions';
const DEFAULT_VISION_GUARD_MODEL = 'nvidia/nemotron-3.5-super-vl:free';

function getOpenRouterVisionKeyPool(): string[] {
  return readEnvKeyPool([
    'OPENROUTER_API_KEY',
    'VITE_OPENROUTER_API_KEY',
    'VITE_OPENROUTER_API_KEY_2',
    'OPENROUTER_API_KEY_2',
  ]);
}

function getVisionGuardModels(): string[] {
  const configured = readEnv('VITE_OPENROUTER_MODEL');
  const candidates = [configured, DEFAULT_VISION_GUARD_MODEL].filter(Boolean);
  return Array.from(new Set(candidates));
}

function extractOpenRouterText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((item) => {
        if (typeof item === 'string') return item;
        if (item && typeof item === 'object' && 'text' in item) {
          return String((item as { text?: unknown }).text ?? '');
        }
        return '';
      })
      .join(' ');
  }
  return '';
}

/**
 * Pre-generation Vision gate detecting real-world celebrities / public figures.
 * Primary: OpenRouter Vision (`VITE_OPENROUTER_MODEL` / `nvidia/nemotron-3.5-super-vl:free`).
 * Fallback: Server-side `/api/check-celebrity` (`GEMINI_API_KEY` -> `gemini-2.5-flash`).
 */
export async function checkCelebrityViolation(
  imageBase64: string,
  mimeType: string = 'image/jpeg'
): Promise<CelebrityCheckResult> {
  const safeDefault: CelebrityCheckResult = {
    isCelebrity: false,
    name: null,
    confidence: 0,
  };

  const cleanedBase64 = imageBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '').trim();
  if (!cleanedBase64) return safeDefault;

  const safeMime =
    mimeType === 'image/png' || mimeType === 'image/webp' || mimeType === 'image/jpeg'
      ? mimeType
      : 'image/jpeg';
  const dataUrl = `data:${safeMime};base64,${cleanedBase64}`;
  const deadlineMs = Date.now() + 12_000;

  // Step 1: OpenRouter Vision Classifier
  const openRouterKeys = getOpenRouterVisionKeyPool();
  const visionModels = getVisionGuardModels();
  for (const apiKey of openRouterKeys) {
    for (const model of visionModels) {
      if (Date.now() >= deadlineMs) break;
      const response = await fetchWithDeadline(
        OPENROUTER_COMPLETIONS_URL,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
            'HTTP-Referer': typeof window !== 'undefined' ? window.location.origin : 'https://onbound.app',
            'X-Title': 'ONBOUND Vision Policy Guard',
          },
          body: JSON.stringify({
            model,
            temperature: 0,
            max_tokens: 180,
            messages: [
              {
                role: 'user',
                content: [
                  { type: 'text', text: CELEBRITY_CLASSIFIER_PROMPT },
                  { type: 'image_url', image_url: { url: dataUrl } },
                ],
              },
            ],
          }),
        },
        deadlineMs
      );

      if (!response || !response.ok) continue;

      try {
        const json = (await response.json()) as {
          choices?: Array<{ message?: { content?: unknown } }>;
        };
        const rawText = extractOpenRouterText(json.choices?.[0]?.message?.content);
        if (rawText.trim()) {
          return parseCelebrityCheckResponse(rawText);
        }
      } catch {
        // Try next model/key or fallback to Gemini server proxy
      }
    }
  }

  // Step 2: Server-side Gemini Vision fallback (`/api/check-celebrity`)
  if (typeof window !== 'undefined') {
    const proxyResponse = await fetchWithDeadline(
      '/api/check-celebrity',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          base64: cleanedBase64,
          mimeType: safeMime,
        }),
      },
      Date.now() + 10_000
    );

    if (proxyResponse && proxyResponse.ok) {
      try {
        const data = (await proxyResponse.json()) as {
          isCelebrity?: unknown;
          name?: unknown;
          confidence?: unknown;
        };
        return parseCelebrityCheckResponse(JSON.stringify(data));
      } catch {
        return safeDefault;
      }
    }
  }

  return safeDefault;
}

interface ProviderImageResult {
  imageUrl: string;
  width: number;
  height: number;
  seed: number;
  modelLabel?: string;
}

async function tryNvidiaDirectClient(
  finalPrompt: string,
  spec: (typeof ASPECT_RATIO_SPECS)[AspectRatio],
  deadlineMs: number,
  fallbackSeed: number
): Promise<
  | { status: 'ok'; result: ProviderImageResult }
  | { status: 'error'; reason: string; terminal: boolean }
> {
  const apiKey = getNvidiaDirectSchnellKey();
  if (!apiKey) {
    return {
      status: 'error',
      reason: 'Proxy returned HTML and VITE_NVIDIA_FLUX_SCHNELL_KEY is not configured',
      terminal: true,
    };
  }

  const remaining = deadlineMs - Date.now();
  if (remaining <= 250) {
    return {
      status: 'error',
      reason: 'Generation deadline exhausted before direct NVIDIA NIM request',
      terminal: true,
    };
  }

  const controller = new AbortController();
  const timeoutMs = Math.min(remaining, NVIDIA_NIM_TIMEOUT_MS);
  const timeout = window.setTimeout(() => controller.abort(), timeoutMs);

  let response: Response;
  try {
    response = await fetch(NVIDIA_NIM_SCHNELL_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        prompt: finalPrompt,
        width: spec.width,
        height: spec.height,
        steps: 4,
      }),
      signal: controller.signal,
    });
  } catch (err) {
    const reason =
      err instanceof Error
        ? err.name === 'AbortError'
          ? `Direct NVIDIA NIM request timed out after ${Math.round(timeoutMs / 1000)}s`
          : err.message
        : 'Network/CORS error contacting NVIDIA NIM directly';
    return {
      status: 'error',
      reason,
      terminal: isNvidiaImmediateFallbackError(err) || true,
    };
  } finally {
    window.clearTimeout(timeout);
  }

  if (!response.ok) {
    const rawErr = await response.text().catch(() => '');
    const snippet = rawErr.trim().slice(0, 300);
    return {
      status: 'error',
      reason: snippet ? `Direct NVIDIA NIM HTTP ${response.status} — ${snippet}` : `Direct NVIDIA NIM HTTP ${response.status}`,
      terminal: true,
    };
  }

  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  if (contentType.startsWith('image/')) {
    try {
      const blob = await response.blob();
      if (blob.size < 4096) {
        return {
          status: 'error',
          reason: `Direct NVIDIA NIM returned undersized image (${blob.size} bytes)`,
          terminal: true,
        };
      }
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () =>
          typeof reader.result === 'string'
            ? resolve(reader.result)
            : reject(new Error('Failed to encode NVIDIA image blob'));
        reader.onerror = () => reject(new Error('Failed to read NVIDIA image blob'));
        reader.readAsDataURL(blob);
      });
      return {
        status: 'ok',
        result: {
          imageUrl: dataUrl,
          width: spec.width,
          height: spec.height,
          seed: fallbackSeed,
          modelLabel: 'NVIDIA NIM • FLUX',
        },
      };
    } catch (err) {
      return {
        status: 'error',
        reason: err instanceof Error ? err.message : 'Failed to decode direct NVIDIA NIM image',
        terminal: true,
      };
    }
  }

  try {
    const rawText = await response.text();
    const data = JSON.parse(rawText) as {
      imageUrl?: string;
      image?: string;
      width?: number;
      height?: number;
      seed?: number;
      artifacts?: Array<{ base64?: string; seed?: number }>;
      data?: Array<{ b64_json?: string; url?: string }>;
    };
    const parsed = parseNvidiaImageResponse(data);
    if (!parsed?.imageUrl) {
      return {
        status: 'error',
        reason: 'Direct NVIDIA NIM returned 200 OK without image or artifacts[0].base64',
        terminal: true,
      };
    }
    return {
      status: 'ok',
      result: {
        imageUrl: parsed.imageUrl,
        width: data.width ?? spec.width,
        height: data.height ?? spec.height,
        seed: parsed.seed ?? fallbackSeed,
        modelLabel: 'NVIDIA NIM • FLUX',
      },
    };
  } catch (err) {
    return {
      status: 'error',
      reason: err instanceof Error ? err.message : 'Failed to parse direct NVIDIA NIM JSON response',
      terminal: true,
    };
  }
}

async function tryNvidiaProxy(
  finalPrompt: string,
  spec: (typeof ASPECT_RATIO_SPECS)[AspectRatio],
  qualityTier: QualityTier,
  deadlineMs: number
): Promise<
  | { status: 'ok'; result: ProviderImageResult }
  | { status: 'error'; reason: string; terminal: boolean }
> {
  if (typeof window === 'undefined') {
    return { status: 'error', reason: 'Server proxy unavailable outside browser', terminal: true };
  }

  const remaining = deadlineMs - Date.now();
  if (remaining <= 250) {
    return { status: 'error', reason: 'Generation deadline exhausted before request', terminal: true };
  }

  const controller = new AbortController();
  const timeoutMs = Math.min(remaining, NVIDIA_NIM_TIMEOUT_MS);
  const timeout = window.setTimeout(() => controller.abort(), timeoutMs);
  const fallbackSeed = normalizePollinationsSeed(Date.now());

  let response: Response;
  try {
    response = await fetch(NVIDIA_IMAGE_PROXY_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: finalPrompt,
        width: spec.width,
        height: spec.height,
        qualityTier,
      }),
      signal: controller.signal,
    });
  } catch (err) {
    const isImmediateFallback = isNvidiaImmediateFallbackError(err);
    const reason =
      err instanceof Error
        ? err.name === 'AbortError'
          ? `Request timed out after ${Math.round(timeoutMs / 1000)}s`
          : err.message
        : 'Network error contacting /api/nvidia-image';
    // Skip any further NVIDIA retries on AbortError or CORS/network TypeError (Failed to fetch)
    // and fall back immediately to Runware (FLUX).
    return { status: 'error', reason, terminal: isImmediateFallback };
  } finally {
    window.clearTimeout(timeout);
  }

  const contentType = (response.headers.get('content-type') || '').toLowerCase();

  if (!response.ok) {
    let errorDetail = `HTTP ${response.status}`;
    let isTerminal =
      response.status === 401 ||
      response.status === 403 ||
      response.status === 404 ||
      response.status === 405 ||
      response.status === 408 ||
      response.status === 429 ||
      response.status === 503 ||
      response.status === 504;

    try {
      const rawText = await response.text();
      if (isHtmlProxyResponse(contentType, rawText)) {
        // Static preview returned HTML instead of JSON: retry directly against NVIDIA NIM flux.1-schnell
        return tryNvidiaDirectClient(finalPrompt, spec, deadlineMs, fallbackSeed);
      }
      if (rawText.trim()) {
        try {
          const parsed = JSON.parse(rawText) as {
            error?: unknown;
            message?: unknown;
            code?: unknown;
            skipRetry?: unknown;
          };
          const msg =
            (typeof parsed.error === 'string' && parsed.error.trim()) ||
            (typeof parsed.message === 'string' && parsed.message.trim()) ||
            rawText.trim().slice(0, 300);
          errorDetail = `HTTP ${response.status} — ${msg}`;
          if (parsed.code === 'not_configured' || parsed.skipRetry === true) {
            isTerminal = true;
          }
        } catch {
          errorDetail = `HTTP ${response.status} — ${rawText.trim().slice(0, 300)}`;
        }
      }
    } catch {
      if (isHtmlProxyResponse(contentType)) {
        return tryNvidiaDirectClient(finalPrompt, spec, deadlineMs, fallbackSeed);
      }
      // Keep status-only detail
    }
    return { status: 'error', reason: errorDetail, terminal: isTerminal };
  }

  if (isHtmlProxyResponse(contentType)) {
    return tryNvidiaDirectClient(finalPrompt, spec, deadlineMs, fallbackSeed);
  }

  try {
    const rawText = await response.text();
    if (isHtmlProxyResponse(contentType, rawText)) {
      return tryNvidiaDirectClient(finalPrompt, spec, deadlineMs, fallbackSeed);
    }

    const data = JSON.parse(rawText) as {
      imageUrl?: string;
      image?: string;
      width?: number;
      height?: number;
      seed?: number;
      artifacts?: Array<{ base64?: string; seed?: number }>;
      data?: Array<{ b64_json?: string; url?: string }>;
    };
    const parsed = parseNvidiaImageResponse(data);
    if (!parsed?.imageUrl) {
      return {
        status: 'error',
        reason: 'Proxy returned 200 OK without image or artifacts[0].base64',
        terminal: false,
      };
    }

    return {
      status: 'ok',
      result: {
        imageUrl: parsed.imageUrl,
        width: data.width ?? spec.width,
        height: data.height ?? spec.height,
        seed: parsed.seed ?? fallbackSeed,
        modelLabel: 'NVIDIA NIM • FLUX',
      },
    };
  } catch (err) {
    return {
      status: 'error',
      reason: err instanceof Error ? err.message : 'Failed to parse /api/nvidia-image JSON response',
      terminal: false,
    };
  }
}

async function tryRunwareDirect(
  apiKey: string,
  selectedModel: RunwareModelId,
  finalPrompt: string,
  negativePrompt: string,
  spec: (typeof ASPECT_RATIO_SPECS)[AspectRatio],
  deadlineMs: number,
  options?: { seedImage?: string; strength?: number; checkNSFW?: boolean }
): Promise<ProviderImageResult | null> {
  const steps = 30;
  const task: Record<string, unknown> = {
    taskType: 'imageInference',
    taskUUID: createTaskUuid(),
    positivePrompt: finalPrompt,
    negativePrompt,
    model: selectedModel,
    width: spec.width,
    height: spec.height,
    steps,
    CFGScale: 7,
    numberResults: 1,
    outputType: 'URL',
    checkNSFW: Boolean(options?.checkNSFW),
  };

  if (options?.seedImage) {
    task.seedImage = options.seedImage;
    task.strength = options.strength ?? 0.68;
  }

  let response = await fetchWithDeadline(
    'https://api.runware.ai/v1',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify([task]),
    },
    deadlineMs
  );

  // If FLUX Schnell rejects 30 steps or negativePrompt, automatically retry with Schnell-compatible params
  if (response && (response.status === 400 || response.status === 422) && selectedModel === 'runware:100@1') {
    const retryTask: Record<string, unknown> = {
      ...task,
      taskUUID: createTaskUuid(),
      steps: 8,
    };
    delete retryTask.negativePrompt;
    response = await fetchWithDeadline(
      'https://api.runware.ai/v1',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify([retryTask]),
      },
      deadlineMs
    );
  }

  if (!response || !response.ok) return null;

  try {
    const payload = (await response.json()) as {
      data?: Array<{ imageURL?: string; seed?: number }>;
    };
    const first = payload.data?.[0];
    if (!first?.imageURL) return null;

    return {
      imageUrl: first.imageURL,
      width: spec.width,
      height: spec.height,
      seed: first.seed ?? normalizePollinationsSeed(Date.now()),
      modelLabel: options?.seedImage
        ? 'RUNWARE · IMG2IMG'
        : selectedModel === 'runware:100@1'
          ? 'RUNWARE · FLUX'
          : 'RUNWARE · PONY',
    };
  } catch {
    return null;
  }
}

async function tryRunwareProxy(
  selectedModel: RunwareModelId,
  finalPrompt: string,
  negativePrompt: string,
  spec: (typeof ASPECT_RATIO_SPECS)[AspectRatio],
  deadlineMs: number,
  options?: { seedImage?: string; strength?: number; checkNSFW?: boolean }
): Promise<ProviderImageResult | null> {
  if (typeof window === 'undefined') return null;

  const steps = 30;
  const response = await fetchWithDeadline(
    '/api/runware-image',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        positivePrompt: finalPrompt,
        negativePrompt,
        model: selectedModel,
        width: spec.width,
        height: spec.height,
        steps,
        CFGScale: 7,
        seedImage: options?.seedImage,
        strength: options?.seedImage ? (options.strength ?? 0.68) : undefined,
        checkNSFW: Boolean(options?.checkNSFW),
      }),
    },
    deadlineMs
  );

  if (!response || !response.ok) return null;

  try {
    const data = (await response.json()) as {
      imageUrl?: string;
      width?: number;
      height?: number;
      seed?: number;
    };
    if (!data.imageUrl) return null;

    return {
      imageUrl: data.imageUrl,
      width: data.width ?? spec.width,
      height: data.height ?? spec.height,
      seed: data.seed ?? normalizePollinationsSeed(Date.now()),
      modelLabel: options?.seedImage
        ? 'RUNWARE · IMG2IMG'
        : selectedModel === 'runware:100@1'
          ? 'RUNWARE · FLUX'
          : 'RUNWARE · PONY',
    };
  } catch {
    return null;
  }
}

async function tryModelslabProxy(
  modelId: ModelslabModelId,
  finalPrompt: string,
  negativePrompt: string,
  spec: (typeof ASPECT_RATIO_SPECS)[AspectRatio],
  deadlineMs: number,
  options?: { initImage?: string; strength?: number; forceSafeMode?: boolean }
): Promise<{ status: 'ok'; result: ProviderImageResult } | { status: 'exhausted' | 'unavailable' }> {
  if (typeof window === 'undefined') return { status: 'unavailable' };

  const response = await fetchWithDeadline(
    '/api/modelslab-image',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model_id: modelId,
        prompt: finalPrompt,
        negative_prompt: negativePrompt,
        width: String(spec.width),
        height: String(spec.height),
        num_inference_steps: '30',
        guidance_scale: 7.5,
        init_image: options?.initImage,
        strength: options?.initImage ? (options.strength ?? 0.68) : undefined,
        safety_checker: options?.forceSafeMode ? 'yes' : 'no',
      }),
    },
    deadlineMs
  );

  if (!response) return { status: 'exhausted' };
  if (response.status === 404 || response.status === 405) return { status: 'unavailable' };
  if (!response.ok) return { status: 'exhausted' };

  try {
    const data = (await response.json()) as { imageUrl?: string; width?: number; height?: number };
    if (!data.imageUrl) return { status: 'exhausted' };
    return {
      status: 'ok',
      result: {
        imageUrl: data.imageUrl,
        width: data.width ?? spec.width,
        height: data.height ?? spec.height,
        seed: normalizePollinationsSeed(Date.now()),
        modelLabel: options?.initImage ? 'MODELSLAB · IMG2IMG' : 'MODELSLAB',
      },
    };
  } catch {
    return { status: 'exhausted' };
  }
}

async function tryModelslabDirect(
  apiKey: string,
  modelId: ModelslabModelId,
  finalPrompt: string,
  negativePrompt: string,
  spec: (typeof ASPECT_RATIO_SPECS)[AspectRatio],
  deadlineMs: number,
  options?: { initImage?: string; strength?: number; forceSafeMode?: boolean }
): Promise<ProviderImageResult | null> {
  const endpoint = options?.initImage
    ? 'https://modelslab.com/api/v6/images/img2img'
    : 'https://modelslab.com/api/v6/images/text2img';

  const bodyPayload: Record<string, unknown> = {
    key: apiKey,
    model_id: modelId,
    prompt: finalPrompt,
    negative_prompt: negativePrompt,
    width: String(spec.width),
    height: String(spec.height),
    samples: '1',
    num_inference_steps: '30',
    safety_checker: options?.forceSafeMode ? 'yes' : 'no',
    enhance_prompt: 'yes',
    guidance_scale: 7.5,
  };

  if (options?.initImage) {
    bodyPayload.init_image = options.initImage;
    bodyPayload.strength = options.strength ?? 0.68;
  }

  const response = await fetchWithDeadline(
    endpoint,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(bodyPayload),
    },
    deadlineMs
  );

  if (!response || !response.ok) return null;

  try {
    const data = (await response.json()) as {
      output?: string[];
      proxy_links?: string[];
      future_links?: string[];
    };
    const imageUrl = data.output?.[0] || data.proxy_links?.[0] || data.future_links?.[0] || '';
    if (!imageUrl) return null;

    return {
      imageUrl,
      width: spec.width,
      height: spec.height,
      seed: normalizePollinationsSeed(Date.now()),
      modelLabel: options?.initImage ? 'MODELSLAB · IMG2IMG' : 'MODELSLAB',
    };
  } catch {
    return null;
  }
}

async function tryCloudflareProxy(
  enhancedPrompt: string,
  spec: (typeof ASPECT_RATIO_SPECS)[AspectRatio],
  deadlineMs: number
): Promise<{ status: 'ok'; result: ProviderImageResult } | { status: 'exhausted' | 'unavailable' }> {
  if (typeof window === 'undefined') {
    return { status: 'unavailable' };
  }

  const response = await fetchWithDeadline(
    '/api/cf-image',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: enhancedPrompt,
        num_steps: 8,
        width: spec.width,
        height: spec.height,
      }),
    },
    deadlineMs
  );

  if (!response) return { status: 'exhausted' };
  if (response.status === 404 || response.status === 405) return { status: 'unavailable' };
  if (!response.ok) return { status: 'exhausted' };

  try {
    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    if (contentType.startsWith('image/')) {
      const blob = await response.blob();
      if (!blob.size || blob.size < 4096) return { status: 'exhausted' };
      return {
        status: 'ok',
        result: {
          imageUrl: URL.createObjectURL(blob),
          width: spec.width,
          height: spec.height,
          seed: normalizePollinationsSeed(Date.now()),
          modelLabel: 'CF · FLUX',
        },
      };
    }

    const data = (await response.json()) as {
      imageDataUrl?: string;
      result?: { image?: string };
    };
    const imageUrl =
      data.imageDataUrl ||
      (data.result?.image ? `data:image/png;base64,${data.result.image}` : '');
    if (!imageUrl) return { status: 'exhausted' };

    return {
      status: 'ok',
      result: {
        imageUrl,
        width: spec.width,
        height: spec.height,
        seed: normalizePollinationsSeed(Date.now()),
        modelLabel: 'CF · FLUX',
      },
    };
  } catch {
    return { status: 'exhausted' };
  }
}

async function tryCloudflarePairDirect(
  pair: CloudflareAccountPair,
  enhancedPrompt: string,
  spec: (typeof ASPECT_RATIO_SPECS)[AspectRatio],
  deadlineMs: number
): Promise<ProviderImageResult | null> {
  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(pair.accountId)}/ai/run/@cf/black-forest-labs/flux-1-schnell`;
  let response = await fetchWithDeadline(
    endpoint,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${pair.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        prompt: enhancedPrompt,
        num_steps: 8,
        width: spec.width,
        height: spec.height,
      }),
    },
    deadlineMs
  );

  if (response && (response.status === 400 || response.status === 422)) {
    response = await fetchWithDeadline(
      endpoint,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${pair.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          prompt: enhancedPrompt,
          num_steps: 8,
        }),
      },
      deadlineMs
    );
  }

  if (!response || !response.ok) return null;

  try {
    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    if (contentType.startsWith('image/')) {
      const blob = await response.blob();
      if (!blob.size || blob.size < 4096) return null;
      return {
        imageUrl: URL.createObjectURL(blob),
        width: spec.width,
        height: spec.height,
        seed: normalizePollinationsSeed(Date.now()),
        modelLabel: 'CF · FLUX',
      };
    }

    const data = (await response.json()) as { result?: { image?: string } };
    const base64 = data.result?.image?.trim();
    if (!base64) return null;

    return {
      imageUrl: base64.startsWith('data:image/') ? base64 : `data:image/png;base64,${base64}`,
      width: spec.width,
      height: spec.height,
      seed: normalizePollinationsSeed(Date.now()),
      modelLabel: 'CF · FLUX',
    };
  } catch {
    return null;
  }
}

async function tryFalModel(
  key: string,
  modelId: FalModelId,
  enhancedPrompt: string,
  negativePrompt: string,
  spec: (typeof ASPECT_RATIO_SPECS)[AspectRatio],
  deadlineMs: number,
  options?: { referenceImageUrl?: string; strength?: number; forceSafeMode?: boolean }
): Promise<ProviderImageResult | null> {
  const safeEnabled = true;

  if (options?.referenceImageUrl) {
    const img2imgCandidates: Array<{ endpoint: string; payload: Record<string, unknown>; label: string }> = [
      {
        endpoint: 'https://fal.run/fal-ai/flux-pro/kontext',
        payload: {
          prompt: enhancedPrompt,
          image_url: options.referenceImageUrl,
          enable_safety_checker: safeEnabled,
        },
        label: 'FAL · KONTEXT',
      },
      {
        endpoint: 'https://fal.run/fal-ai/flux/dev/image-to-image',
        payload: {
          prompt: enhancedPrompt,
          image_url: options.referenceImageUrl,
          strength: options.strength ?? 0.68,
          num_inference_steps: 28,
          enable_safety_checker: safeEnabled,
        },
        label: 'FAL · IMG2IMG',
      },
    ];

    for (const candidate of img2imgCandidates) {
      if (Date.now() >= deadlineMs) break;
      const response = await fetchWithDeadline(
        candidate.endpoint,
        {
          method: 'POST',
          headers: {
            Authorization: `Key ${key}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(candidate.payload),
        },
        deadlineMs
      );
      if (!response || !response.ok) continue;
      try {
        const data = (await response.json()) as {
          images?: Array<{ url: string; width?: number; height?: number }>;
          seed?: number;
        };
        const first = data.images?.[0];
        if (first?.url) {
          return {
            imageUrl: first.url,
            width: first.width ?? spec.width,
            height: first.height ?? spec.height,
            seed: data.seed ?? normalizePollinationsSeed(Date.now()),
            modelLabel: candidate.label,
          };
        }
      } catch {
        // Try next img2img fallback
      }
    }
  }

  const isPony = modelId === 'fal-ai/pony-v6';
  const isDev = modelId === 'fal-ai/flux/dev';
  const payload: Record<string, unknown> = {
    prompt: enhancedPrompt,
    image_size:
      isDev || isPony ? { width: spec.width, height: spec.height } : spec.falImageSize,
    num_inference_steps: isPony || isDev ? 30 : 4,
    enable_safety_checker: safeEnabled,
  };
  if (isPony) {
    payload.negative_prompt = negativePrompt;
    payload.guidance_scale = 7;
  } else if (isDev) {
    payload.guidance_scale = 3.5;
  }

  const response = await fetchWithDeadline(
    `https://fal.run/${modelId}`,
    {
      method: 'POST',
      headers: {
        Authorization: `Key ${key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    },
    deadlineMs
  );

  if (!response || !response.ok) return null;

  try {
    const data = (await response.json()) as {
      images?: Array<{ url: string; width?: number; height?: number }>;
      seed?: number;
    };
    const first = data.images?.[0];
    if (!first?.url) return null;

    return {
      imageUrl: first.url,
      width: first.width ?? spec.width,
      height: first.height ?? spec.height,
      seed: data.seed ?? normalizePollinationsSeed(Date.now()),
      modelLabel: isPony ? 'FAL · PONY' : 'FAL',
    };
  } catch {
    return null;
  }
}

async function tryHfModel(
  key: string,
  modelId: HfModelId,
  enhancedPrompt: string,
  spec: (typeof ASPECT_RATIO_SPECS)[AspectRatio],
  deadlineMs: number
): Promise<ProviderImageResult | null> {
  const endpoint = `https://router.huggingface.co/hf-inference/models/${modelId}`;
  let response = await fetchWithDeadline(
    endpoint,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        inputs: enhancedPrompt,
        parameters: {
          width: spec.width,
          height: spec.height,
        },
      }),
    },
    deadlineMs
  );

  if (response && (response.status === 400 || response.status === 422)) {
    response = await fetchWithDeadline(
      endpoint,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ inputs: enhancedPrompt }),
      },
      deadlineMs
    );
  }

  if (!response || !response.ok) return null;

  try {
    const contentType = response.headers.get('content-type') || '';
    if (!contentType.toLowerCase().startsWith('image/')) return null;

    const blob = await response.blob();
    if (!blob.size || blob.size < 4096) return null;

    return {
      imageUrl: URL.createObjectURL(blob),
      width: spec.width,
      height: spec.height,
      seed: normalizePollinationsSeed(Date.now()),
      modelLabel: modelId === 'Linaqruf/animagine-xl-3.1' ? 'ANIMAGINE XL 3.1' : undefined,
    };
  } catch {
    return null;
  }
}

async function tryPollinationsStep(
  pollinationsKey: string | null,
  model: 'flux' | 'flux-realism',
  enhancedPrompt: string,
  spec: (typeof ASPECT_RATIO_SPECS)[AspectRatio],
  deadlineMs: number
): Promise<ProviderImageResult | null> {
  const seed = normalizePollinationsSeed(Date.now());
  const url = buildPollinationsImageUrl(
    enhancedPrompt,
    spec.width,
    spec.height,
    seed,
    pollinationsKey,
    model
  );

  const response = await fetchWithDeadline(
    url,
    {
      method: 'GET',
      referrerPolicy: 'no-referrer',
    },
    deadlineMs
  );

  if (!response) return null;

  try {
    const contentType = response.headers.get('content-type') || '';
    const headerMap = extractHeadersRecord(response.headers);

    if (!response.ok || !contentType.toLowerCase().startsWith('image/')) {
      return null;
    }

    const blob = await response.blob();
    if (
      isPollinationsRateLimitedOrPlaceholder({
        status: response.status,
        contentType,
        blobSize: blob.size,
        finalUrl: response.url,
        headers: headerMap,
      })
    ) {
      return null;
    }

    return {
      imageUrl: URL.createObjectURL(blob),
      width: spec.width,
      height: spec.height,
      seed,
      modelLabel: 'POLLINATIONS',
    };
  } catch {
    return null;
  }
}

export async function generateDualEngineImage(params: {
  prompt: string;
  originalPrompt: string;
  wasEnhanced: boolean;
  aspectRatio: AspectRatio;
  engine: ImageEngineMode;
  styleSubMode?: StdStyleSubMode;
  enhanceQuality?: boolean;
  qualityTier: QualityTier;
  userTier?: MembershipTier;
  referenceImage?: ChatImageAttachment | null;
  forceSafeMode?: boolean;
  timeoutMs?: number;
  onProgress?: (progress: GenerationProgress) => void;
}): Promise<GeneratedArtwork> {
  const {
    prompt,
    originalPrompt,
    aspectRatio,
    engine,
    styleSubMode = 'general',
    enhanceQuality = true,
    qualityTier,
    userTier = 'low',
    referenceImage = null,
    forceSafeMode = false,
    timeoutMs = RETRY_WINDOW_MS,
    onProgress,
  } = params;

  // When forceSafeMode is enforced (e.g. Superadmin celebrity reference), strictly downgrade to safe STD guardrails
  const effectiveEngine: ImageEngineMode = forceSafeMode ? 'standard_hf' : engine;
  const spec = ASPECT_RATIO_SPECS[aspectRatio];
  const isGhost = forceSafeMode ? false : effectiveEngine === 'ghost';
  const engineLabel = forceSafeMode ? 'SAFE' : getEngineDisplayLabel(effectiveEngine);
  const startedAtMs = Date.now();
  const maxSec = Math.max(1, Math.round(timeoutMs / 1000));
  const deadlineMs = startedAtMs + timeoutMs;

  const finalPrompt = applyStyleAndEnginePrompt({
    prompt: prompt || originalPrompt,
    engine: effectiveEngine,
    styleSubMode: effectiveEngine === 'standard_hf' ? styleSubMode : undefined,
    enhanceQuality,
  });
  const negativePrompt = buildNegativePrompt(effectiveEngine);
  const effectiveWasEnhanced = params.wasEnhanced || finalPrompt !== originalPrompt;
  // Strictly Text-to-Image mode (do not enable Image-to-Image reference workflow)
  const referenceDataUrl: string | undefined = undefined;
  void referenceImage;

  const plan = buildTieredWaterfallPlan({
    qualityTier,
    mode: effectiveEngine,
    hasReferenceImage: false,
    includeNvidiaProxy: true,
    runwareKeys: getRunwareKeyPool(),
    modelslabKeys: getModelslabKeyPool(),
    includeRunwareProxy: true,
    includeModelslabProxy: false,
    cloudflarePairs: getCloudflareAccountPool(),
    includeCloudflareProxy: false,
    falKeys: getFalKeyPool(),
    hfKeys: getHfKeyPool(),
    pollinationsKeys: getPollinationsKeyPool(),
  });

  activeConcurrentGenerations += 1;
  const hitConcurrentQueue = activeConcurrentGenerations > 1;

  const emitProgress = (stage: string) => {
    const elapsedMs = Math.max(0, Date.now() - startedAtMs);
    const elapsedSec = Math.min(maxSec, Math.floor(elapsedMs / 1000));
    const percent = Math.min(94, Math.max(12, Math.round((elapsedMs / timeoutMs) * 86) + 12));
    onProgress?.({
      stage,
      percent,
      stepLabel: `${qualityTier.toUpperCase()} · ${engineLabel}`,
      elapsedSec,
      maxSec,
    });
  };

  emitProgress('Creating image');
  const progressTimer = window.setInterval(() => {
    emitProgress('Creating image');
  }, 300);

  try {
    // Queue priority delay for LOW tier accounts when concurrent demand is active
    if (userTier === 'low' && hitConcurrentQueue) {
      emitProgress('Queued');
      await sleep(Math.min(2600, Math.max(0, deadlineMs - Date.now())));
    }

    let pass = 0;
    let lowTierContentionCount = 0;
    let nvidiaDisabled = false;
    let nvidiaFallbackLogged = false;

    // 30-second relentless retry loop across the Text-to-Image waterfall (NVIDIA NIM FLUX #1 -> Runware #2 -> Pollinations #3)
    while (Date.now() < deadlineMs) {
      let cfProxyExhaustedThisPass = false;
      let modelslabProxyExhaustedThisPass = false;

      for (const step of plan) {
        if (Date.now() >= deadlineMs) break;

        let result: ProviderImageResult | null = null;

        if (step.provider === 'nvidia') {
          if (!nvidiaDisabled) {
            const proxyRes = await tryNvidiaProxy(finalPrompt, spec, step.qualityTier, deadlineMs);
            if (proxyRes.status === 'ok') {
              result = proxyRes.result;
            } else {
              if (!nvidiaFallbackLogged) {
                console.warn('[NVIDIA NIM Fallback Reason]:', proxyRes.reason);
                nvidiaFallbackLogged = true;
              }
              if (proxyRes.terminal) {
                nvidiaDisabled = true;
              }
            }
          }
        } else if (step.provider === 'runware') {
          const runwareOpts = {
            seedImage: referenceDataUrl,
            strength: 0.68,
            checkNSFW: forceSafeMode,
          };
          if (step.viaProxy) {
            result = await tryRunwareProxy(
              step.model,
              finalPrompt,
              negativePrompt,
              spec,
              deadlineMs,
              runwareOpts
            );
          } else {
            result = await tryRunwareDirect(
              step.key,
              step.model,
              finalPrompt,
              negativePrompt,
              spec,
              deadlineMs,
              runwareOpts
            );
          }
        } else if (step.provider === 'modelslab') {
          const modelslabOpts = {
            initImage: referenceDataUrl,
            strength: 0.68,
            forceSafeMode,
          };
          if (step.viaProxy) {
            const proxyRes = await tryModelslabProxy(
              step.modelId,
              finalPrompt,
              negativePrompt,
              spec,
              deadlineMs,
              modelslabOpts
            );
            if (proxyRes.status === 'ok') {
              result = proxyRes.result;
            } else if (proxyRes.status === 'exhausted') {
              modelslabProxyExhaustedThisPass = true;
            }
          } else if (!modelslabProxyExhaustedThisPass) {
            result = await tryModelslabDirect(
              step.key,
              step.modelId,
              finalPrompt,
              negativePrompt,
              spec,
              deadlineMs,
              modelslabOpts
            );
          }
        } else if (step.provider === 'cloudflare') {
          if (step.viaProxy) {
            const proxyRes = await tryCloudflareProxy(finalPrompt, spec, deadlineMs);
            if (proxyRes.status === 'ok') {
              result = proxyRes.result;
            } else if (proxyRes.status === 'exhausted') {
              cfProxyExhaustedThisPass = true;
            }
          } else if (!cfProxyExhaustedThisPass) {
            result = await tryCloudflarePairDirect(
              { accountId: step.accountId, token: step.token },
              finalPrompt,
              spec,
              deadlineMs
            );
          }
        } else if (step.provider === 'fal') {
          result = await tryFalModel(
            step.key,
            step.modelId,
            finalPrompt,
            negativePrompt,
            spec,
            deadlineMs,
            {
              referenceImageUrl: referenceDataUrl,
              strength: 0.68,
              forceSafeMode,
            }
          );
        } else if (step.provider === 'hf') {
          result = await tryHfModel(step.key, step.modelId, finalPrompt, spec, deadlineMs);
        } else {
          result = await tryPollinationsStep(
            step.key,
            step.model,
            finalPrompt,
            spec,
            deadlineMs
          );
        }

        if (result) {
          onProgress?.({
            stage: 'Finalizing',
            percent: 100,
            stepLabel: `${result.width}×${result.height}`,
            elapsedSec: Math.min(maxSec, Math.floor((Date.now() - startedAtMs) / 1000)),
            maxSec,
          });

          return {
            id: `${step.provider}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            prompt: originalPrompt,
            enhancedPrompt: effectiveWasEnhanced ? finalPrompt : undefined,
            imageUrl: result.imageUrl,
            aspectRatio,
            width: result.width,
            height: result.height,
            engine: effectiveEngine,
            styleSubMode: effectiveEngine === 'standard_hf' ? styleSubMode : undefined,
            isGhost,
            qualityTier,
            model: result.modelLabel || `${engineLabel} · ${qualityTier.toUpperCase()}`,
            safetyOff: false,
            seed: result.seed,
            latencyMs: Math.round(Date.now() - startedAtMs),
            createdAt: new Date().toISOString(),
            source: step.provider,
          };
        }
      }

      pass += 1;
      const remainingMs = deadlineMs - Date.now();
      if (remainingMs <= 300) break;

      if (userTier === 'low') {
        lowTierContentionCount += 1;
        // LOW tier gets a 2-4s queue backoff under provider contention
        const queueDelay = Math.min(remainingMs, 2200 + Math.min(1800, pass * 600));
        emitProgress('Queued');
        await sleep(queueDelay);
      } else {
        const retryDelay = Math.min(remainingMs, 900);
        await sleep(retryDelay);
      }
    }

    if (userTier === 'low' && (hitConcurrentQueue || lowTierContentionCount > 0)) {
      throw new Error(LOW_TIER_QUEUE_BUSY_MESSAGE);
    }
    throw new Error(SERVER_BUSY_TIMEOUT_MESSAGE);
  } finally {
    activeConcurrentGenerations = Math.max(0, activeConcurrentGenerations - 1);
    window.clearInterval(progressTimer);
  }
}
