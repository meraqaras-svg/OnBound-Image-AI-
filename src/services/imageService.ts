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
  isUnfilteredEngine,
  smartEnhanceImagePrompt,
} from '../utils/promptQuality';

export { smartEnhanceImagePrompt };

export const RETRY_WINDOW_MS = 30_000;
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
    engine: 'unfiltered_fal',
    qualityTier: 'high',
    model: 'PONY V6 · HIGH',
    safetyOff: true,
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
  isRaw: boolean,
  seed: number = Date.now(),
  pollinationsKey?: string | null,
  model: 'flux' | 'flux-realism' = 'flux'
): string {
  const safeSeed = normalizePollinationsSeed(seed);
  if (pollinationsKey) {
    return `https://gen.pollinations.ai/image/${encodeURIComponent(enhancedPrompt)}?model=${model}&width=${width}&height=${height}&nologo=true&enhance=true&safe=${isRaw ? 'false' : 'true'}&seed=${safeSeed}&key=${encodeURIComponent(pollinationsKey)}`;
  }
  return `https://image.pollinations.ai/prompt/${encodeURIComponent(enhancedPrompt)}?model=${model}&width=${width}&height=${height}&nologo=true&enhance=true&safe=${isRaw ? 'false' : 'true'}&seed=${safeSeed}`;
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

async function tryRunwareDirect(
  apiKey: string,
  selectedModel: RunwareModelId,
  finalPrompt: string,
  negativePrompt: string,
  spec: (typeof ASPECT_RATIO_SPECS)[AspectRatio],
  deadlineMs: number,
  options?: { seedImage?: string; strength?: number; checkNSFW?: boolean }
): Promise<ProviderImageResult | null> {
  const steps = selectedModel === 'runware:100@1' ? (options?.seedImage ? 12 : 4) : 28;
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

  const response = await fetchWithDeadline(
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
          : 'RUNWARE · PONY V6',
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

  const steps = selectedModel === 'runware:100@1' ? (options?.seedImage ? 12 : 4) : 28;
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
          : 'RUNWARE · PONY V6',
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
        num_inference_steps: '28',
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
        modelLabel: options?.initImage ? 'MODELSLAB · IMG2IMG' : 'MODELSLAB · PONY V6',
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
    num_inference_steps: '28',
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
      modelLabel: options?.initImage ? 'MODELSLAB · IMG2IMG' : 'MODELSLAB · PONY V6',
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
  const response = await fetchWithDeadline(
    `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(pair.accountId)}/ai/run/@cf/black-forest-labs/flux-1-schnell`,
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
  isRaw: boolean,
  deadlineMs: number,
  options?: { referenceImageUrl?: string; strength?: number; forceSafeMode?: boolean }
): Promise<ProviderImageResult | null> {
  const safeEnabled = Boolean(options?.forceSafeMode) || !isRaw;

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
    num_inference_steps: isPony || isDev ? 28 : 4,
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
      modelLabel: isPony ? 'FAL · PONY V6' : undefined,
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
  isRaw: boolean,
  deadlineMs: number
): Promise<ProviderImageResult | null> {
  const seed = normalizePollinationsSeed(Date.now());
  const url = buildPollinationsImageUrl(
    enhancedPrompt,
    spec.width,
    spec.height,
    isRaw,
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
  const isRaw = forceSafeMode ? false : isUnfilteredEngine(effectiveEngine);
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
  const referenceDataUrl = referenceImage?.dataUrl || undefined;

  const plan = buildTieredWaterfallPlan({
    qualityTier,
    mode: effectiveEngine,
    hasReferenceImage: Boolean(referenceDataUrl),
    runwareKeys: getRunwareKeyPool(),
    modelslabKeys: getModelslabKeyPool(),
    includeRunwareProxy: true,
    includeModelslabProxy: true,
    cloudflarePairs: getCloudflareAccountPool(),
    includeCloudflareProxy: true,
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

  emitProgress(referenceDataUrl ? 'Editing reference' : 'Creating image');
  const progressTimer = window.setInterval(() => {
    emitProgress(referenceDataUrl ? 'Editing reference' : 'Creating image');
  }, 300);

  try {
    // Queue priority delay for LOW tier accounts when concurrent demand is active
    if (userTier === 'low' && hitConcurrentQueue) {
      emitProgress('Queued');
      await sleep(Math.min(2600, Math.max(0, deadlineMs - Date.now())));
    }

    let pass = 0;
    let lowTierContentionCount = 0;

    // 30-second relentless retry loop across the engine- & tier-mapped waterfall
    while (Date.now() < deadlineMs) {
      let cfProxyExhaustedThisPass = false;
      let modelslabProxyExhaustedThisPass = false;

      for (const step of plan) {
        if (Date.now() >= deadlineMs) break;

        let result: ProviderImageResult | null = null;

        if (step.provider === 'runware') {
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
            isRaw,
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
            isRaw,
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
            safetyOff: isRaw,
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
