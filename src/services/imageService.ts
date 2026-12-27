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
import { ASPECT_RATIO_SPECS, cleanEnvValue } from '../utils/studioLogic';
import { readEnv } from '../lib/env';
import {
  applyStyleAndEnginePrompt,
  getEngineDisplayLabel,
  smartEnhanceImagePrompt,
} from '../utils/promptQuality';

export { smartEnhanceImagePrompt };

export const SERVER_BUSY_TIMEOUT_MESSAGE =
  'Colab GPU sunucusuna ulaşılamadı. Lütfen Colab bağlantısını kontrol edip tekrar deneyin.';
export const LOW_TIER_QUEUE_BUSY_MESSAGE =
  'Şu an sunucu yoğun, isteğiniz gerçekleştirilemiyor.';

export class GenerationCancelledError extends Error {
  constructor(message = 'Görsel üretimi kullanıcı tarafından iptal edildi.') {
    super(message);
    this.name = 'GenerationCancelledError';
  }
}

export function isGenerationCancelledError(err: unknown): boolean {
  if (err instanceof GenerationCancelledError) return true;
  return err instanceof Error && err.name === 'GenerationCancelledError';
}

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

export function normalizeColabBaseUrl(rawUrl: unknown): string {
  const cleaned = cleanEnvValue(rawUrl).replace(/\/+$/, '');
  if (!cleaned || !/^https?:\/\//i.test(cleaned)) return '';
  return cleaned;
}

export function buildColabGenerateUrl(rawBaseUrl?: unknown): string {
  if (rawBaseUrl !== undefined) {
    const base = normalizeColabBaseUrl(rawBaseUrl);
    return base ? `${base}/generate` : '';
  }

  // Direct static access so Vite reliably inlines VITE_COLAB_IMAGE_URL in production builds.
  const directEnv =
    typeof import.meta !== 'undefined' && import.meta.env
      ? import.meta.env.VITE_COLAB_IMAGE_URL
      : '';
  const base = normalizeColabBaseUrl(directEnv) || normalizeColabBaseUrl(readEnv('VITE_COLAB_IMAGE_URL'));
  return base ? `${base}/generate` : '';
}

export function normalizeColabImageDataUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';

  if (/^data:image\//i.test(trimmed)) {
    const commaIdx = trimmed.indexOf(',');
    if (commaIdx === -1) return '';
    const prefix = trimmed.slice(0, commaIdx + 1);
    const payload = trimmed.slice(commaIdx + 1).replace(/\s+/g, '');
    if (!payload) return '';
    return `${prefix}${payload}`;
  }

  if (/^(?:https?:\/\/|\/)/i.test(trimmed)) {
    return trimmed;
  }

  const clean = trimmed.replace(/\s+/g, '');
  if (/^[A-Za-z0-9+/=]{64,}$/.test(clean)) {
    const mime = clean.startsWith('iVBOR')
      ? 'image/png'
      : clean.startsWith('UklGR')
        ? 'image/webp'
        : clean.startsWith('/9j/')
          ? 'image/jpeg'
          : 'image/png';
    return `data:${mime};base64,${clean}`;
  }

  return '';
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
  signal?: AbortSignal;
  colabUrlOverride?: string;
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
    referenceImage = null,
    forceSafeMode = false,
    signal,
    colabUrlOverride,
    onProgress,
  } = params;

  const endpoint = buildColabGenerateUrl(colabUrlOverride);
  if (!endpoint) {
    console.error('[ONBOUND Image] VITE_COLAB_IMAGE_URL tanımlı değil veya geçersiz.');
    throw new Error(
      'Colab GPU sunucusu yapılandırılmamış. Lütfen .env veya Vercel ortam değişkenlerine geçerli bir VITE_COLAB_IMAGE_URL adresi ekleyip yeniden başlatın.'
    );
  }

  const effectiveEngine: ImageEngineMode = forceSafeMode ? 'standard_hf' : engine;
  const spec = ASPECT_RATIO_SPECS[aspectRatio];
  const isGhost = forceSafeMode ? false : effectiveEngine === 'ghost';
  const engineLabel = forceSafeMode ? 'SAFE' : getEngineDisplayLabel(effectiveEngine);
  const startedAtMs = Date.now();

  const finalPrompt = applyStyleAndEnginePrompt({
    prompt: prompt || originalPrompt,
    engine: effectiveEngine,
    styleSubMode: effectiveEngine === 'standard_hf' ? styleSubMode : undefined,
    enhanceQuality,
  });
  const effectiveWasEnhanced = params.wasEnhanced || finalPrompt !== originalPrompt;

  const requestPayload: {
    prompt: string;
    mode: 'normal' | 'uncensored';
    reference_image?: string;
  } = {
    prompt: finalPrompt,
    mode: isGhost ? 'uncensored' : 'normal',
  };
  if (referenceImage?.dataUrl) {
    requestPayload.reference_image = referenceImage.dataUrl;
  }

  const emitProgress = (stage: string) => {
    const elapsedMs = Math.max(0, Date.now() - startedAtMs);
    const elapsedSec = Math.floor(elapsedMs / 1000);
    const percent = Math.min(95, Math.round(12 + 83 * (1 - Math.exp(-elapsedMs / 45_000))));
    onProgress?.({
      stage,
      percent,
      stepLabel: `COLAB · ${engineLabel}`,
      elapsedSec,
    });
  };

  emitProgress('Colab GPU üzerinde üretiliyor...');
  const progressTimer = globalThis.setInterval(() => {
    emitProgress('Colab GPU üzerinde üretiliyor...');
  }, 500);

  try {
    const fetchInit: RequestInit = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(requestPayload),
      ...(signal ? { signal } : {}),
    };

    const response = await fetch(endpoint, fetchInit);
    const rawText = await response.text();

    let parsed: Record<string, unknown> | null = null;
    if (rawText.trim()) {
      try {
        const json = JSON.parse(rawText) as unknown;
        if (json && typeof json === 'object' && !Array.isArray(json)) {
          parsed = json as Record<string, unknown>;
        }
      } catch {
        parsed = null;
      }
    }

    if (!response.ok) {
      const detail =
        (parsed && typeof parsed.detail === 'string' && parsed.detail.trim()) ||
        (parsed && typeof parsed.error === 'string' && parsed.error.trim()) ||
        (parsed && typeof parsed.message === 'string' && parsed.message.trim()) ||
        rawText.trim().slice(0, 300);

      console.error('[ONBOUND Image] Colab HTTP hatası:', {
        endpoint,
        status: response.status,
        statusText: response.statusText,
        detail,
        rawPreview: rawText.slice(0, 400),
      });

      throw new Error(
        detail
          ? `Colab GPU sunucusu hata döndürdü (HTTP ${response.status}): ${detail}`
          : `Colab GPU sunucusu hata döndürdü (HTTP ${response.status}). Lütfen Colab bağlantısını kontrol edip tekrar deneyin.`
      );
    }

    if (!parsed) {
      console.error('[ONBOUND Image] Colab yanıtı geçerli JSON değil:', {
        endpoint,
        status: response.status,
        rawPreview: rawText.slice(0, 400),
      });
      throw new Error(
        'Colab GPU sunucusundan geçerli JSON yanıtı alınamadı. Cloudflare Tunnel bağlantısının aktif ve doğru olduğundan emin olun.'
      );
    }

    const imageUrl = normalizeColabImageDataUrl(
      parsed.image ?? parsed.imageUrl ?? parsed.imageDataUrl
    );
    if (!imageUrl) {
      console.error('[ONBOUND Image] Colab yanıtında geçerli görsel verisi yok:', {
        endpoint,
        keys: Object.keys(parsed),
        imageType: typeof parsed.image,
      });
      throw new Error(
        'Colab GPU sunucusu geçerli bir görsel (image) verisi döndürmedi. Lütfen tekrar deneyin.'
      );
    }

    const translatedPrompt =
      typeof parsed.translated_prompt === 'string' && parsed.translated_prompt.trim()
        ? parsed.translated_prompt.trim()
        : undefined;
    const usedReference = Boolean(parsed.used_reference);

    onProgress?.({
      stage: 'Finalizing',
      percent: 100,
      stepLabel: `${spec.width}×${spec.height}`,
      elapsedSec: Math.floor((Date.now() - startedAtMs) / 1000),
    });

    return {
      id: `colab-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      prompt: originalPrompt,
      enhancedPrompt: translatedPrompt || (effectiveWasEnhanced ? finalPrompt : undefined),
      imageUrl,
      aspectRatio,
      width: spec.width,
      height: spec.height,
      engine: effectiveEngine,
      styleSubMode: effectiveEngine === 'standard_hf' ? styleSubMode : undefined,
      isGhost,
      usedReference,
      qualityTier,
      model: 'COLAB L4 · FLUX.1-dev',
      safetyOff: isGhost,
      seed: normalizeImageSeed(Date.now()),
      latencyMs: Math.round(Date.now() - startedAtMs),
      createdAt: new Date().toISOString(),
      source: 'colab',
    };
  } catch (err) {
    if (signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
      throw new GenerationCancelledError('Görsel üretimi kullanıcı tarafından iptal edildi.');
    }
    if (err instanceof TypeError) {
      console.error('[ONBOUND Image] Ağ / CORS bağlantı hatası:', { endpoint, error: err });
      throw new Error(
        'Colab GPU sunucusuna ulaşılamadı (ağ veya CORS hatası). Colab oturumunun, FastAPI CORS ayarlarının ve Cloudflare Tunnel bağlantısının aktif olduğunu kontrol edin.'
      );
    }
    console.error('[ONBOUND Image] Görsel üretim hatası:', { endpoint, error: err });
    throw err instanceof Error
      ? err
      : new Error('Colab GPU sunucusu ile bağlantı kurulamadı. Lütfen tekrar deneyin.');
  } finally {
    globalThis.clearInterval(progressTimer);
  }
}
