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
import { type CelebrityCheckResult } from '../utils/celebrityGuard';
import { ASPECT_RATIO_SPECS } from '../utils/studioLogic';
import { readEnv } from '../lib/env';
import {
  applyStyleAndEnginePrompt,
  getEngineDisplayLabel,
  smartEnhanceImagePrompt,
} from '../utils/promptQuality';

export { smartEnhanceImagePrompt };

export const COLAB_DIRECT_TIMEOUT_MS = 90_000;
export const SERVER_BUSY_TIMEOUT_MESSAGE = 'Colab GPU sunucusu yanıt vermedi, lütfen tekrar deneyin.';
export const LOW_TIER_QUEUE_BUSY_MESSAGE = 'Şu an sunucu yoğun, isteğiniz gerçekleştirilemiyor.';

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
    model: 'COLAB L4 · FLUX.1-dev',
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
    model: 'COLAB L4 · FLUX.1-dev',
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
    model: 'COLAB L4 · FLUX.1-dev',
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
    model: 'COLAB L4 · FLUX.1-dev',
    safetyOff: false,
    seed: 295418622,
    latencyMs: 2050,
    createdAt: new Date(Date.now() - 1000 * 60 * 2).toISOString(),
    source: 'preview',
  },
];

const MAX_SEED = 2_147_483_647;

export function normalizeImageSeed(rawSeed: number = Date.now()): number {
  const normalized = Math.abs(Math.trunc(rawSeed)) % MAX_SEED;
  return normalized > 0 ? normalized : 1;
}

export async function checkCelebrityViolation(
  _imageBase64: string,
  _mimeType: string = 'image/jpeg'
): Promise<CelebrityCheckResult> {
  return {
    isCelebrity: false,
    name: null,
    confidence: 0,
  };
}

function getDirectColabUrl(): string {
  const raw = readEnv('VITE_COLAB_IMAGE_URL');
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed || !/^https?:\/\//i.test(trimmed)) return '';
  return trimmed;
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
    forceSafeMode = false,
    timeoutMs = COLAB_DIRECT_TIMEOUT_MS,
    onProgress,
  } = params;

  const colabUrl = getDirectColabUrl();
  if (!colabUrl) {
    throw new Error(
      'Colab GPU sunucusu yapılandırılmamış. Lütfen .env veya Vercel ortam değişkenlerine geçerli bir VITE_COLAB_IMAGE_URL adresi ekleyip yeniden başlatın.'
    );
  }

  const effectiveEngine: ImageEngineMode = forceSafeMode ? 'standard_hf' : engine;
  const spec = ASPECT_RATIO_SPECS[aspectRatio];
  const isGhost = forceSafeMode ? false : effectiveEngine === 'ghost';
  const engineLabel = forceSafeMode ? 'SAFE' : getEngineDisplayLabel(effectiveEngine);
  const startedAtMs = Date.now();
  const maxSec = Math.max(1, Math.round(timeoutMs / 1000));

  const finalPrompt = applyStyleAndEnginePrompt({
    prompt: prompt || originalPrompt,
    engine: effectiveEngine,
    styleSubMode: effectiveEngine === 'standard_hf' ? styleSubMode : undefined,
    enhanceQuality,
  });
  const effectiveWasEnhanced = params.wasEnhanced || finalPrompt !== originalPrompt;

  const emitProgress = (stage: string) => {
    const elapsedMs = Math.max(0, Date.now() - startedAtMs);
    const elapsedSec = Math.min(maxSec, Math.floor(elapsedMs / 1000));
    const percent = Math.min(94, Math.max(12, Math.round((elapsedMs / 25_000) * 82) + 12));
    onProgress?.({
      stage,
      percent,
      stepLabel: `COLAB L4 · ${engineLabel}`,
      elapsedSec,
      maxSec,
    });
  };

  emitProgress('Colab L4 üzerinde üretiliyor...');
  const progressTimer = globalThis.setInterval(() => {
    emitProgress('Colab L4 üzerinde üretiliyor...');
  }, 400);

  const controller = new AbortController();
  const timeout = globalThis.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(`${colabUrl}/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: finalPrompt,
        mode: isGhost ? 'uncensored' : 'normal',
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      const errData = (await response.json().catch(() => null)) as {
        detail?: string;
        error?: string;
      } | null;
      throw new Error(
        errData?.detail ||
          errData?.error ||
          `Colab GPU sunucusu hata döndürdü (HTTP ${response.status}). Lütfen Colab bağlantısını kontrol edip tekrar deneyin.`
      );
    }

    const data = (await response.json()) as {
      image?: string;
      imageUrl?: string;
      imageDataUrl?: string;
      translated_prompt?: string;
    };

    const imageUrl = data.image || data.imageUrl || data.imageDataUrl || '';
    if (!imageUrl) {
      throw new Error('Colab GPU sunucusu boş bir görsel yanıtı döndürdü. Lütfen tekrar deneyin.');
    }

    onProgress?.({
      stage: 'Finalizing',
      percent: 100,
      stepLabel: `${spec.width}×${spec.height}`,
      elapsedSec: Math.min(maxSec, Math.floor((Date.now() - startedAtMs) / 1000)),
      maxSec,
    });

    return {
      id: `colab-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      prompt: originalPrompt,
      enhancedPrompt: data.translated_prompt || (effectiveWasEnhanced ? finalPrompt : undefined),
      imageUrl,
      aspectRatio,
      width: spec.width,
      height: spec.height,
      engine: effectiveEngine,
      styleSubMode: effectiveEngine === 'standard_hf' ? styleSubMode : undefined,
      isGhost,
      qualityTier,
      model: 'COLAB L4 · FLUX.1-dev',
      safetyOff: isGhost,
      seed: normalizeImageSeed(Date.now()),
      latencyMs: Math.round(Date.now() - startedAtMs),
      createdAt: new Date().toISOString(),
      source: 'colab',
    };
  } catch (err) {
    if (err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError')) {
      throw new Error(
        'Colab GPU sunucusu 90 saniye içinde yanıt vermedi (zaman aşımı). Colab oturumunun ve Cloudflare Tunnel bağlantısının aktif olduğundan emin olun.'
      );
    }
    if (err instanceof TypeError) {
      throw new Error(
        'Colab GPU sunucusuna ulaşılamadı. Colab oturumunun ve Cloudflare Tunnel bağlantısının aktif olduğunu kontrol edin.'
      );
    }
    throw err instanceof Error
      ? err
      : new Error('Colab GPU sunucusu ile bağlantı kurulamadı. Lütfen tekrar deneyin.');
  } finally {
    globalThis.clearTimeout(timeout);
    globalThis.clearInterval(progressTimer);
  }
}
