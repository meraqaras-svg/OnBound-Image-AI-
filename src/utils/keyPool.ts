import { cleanEnvValue } from './studioLogic';
import type { ImageEngineMode, QualityTier } from '../types/studio';

export interface CloudflareAccountPair {
  accountId: string;
  token: string;
}

export type RunwareModelId = 'civitai:257749@290640' | 'runware:100@1';
export type ModelslabModelId = 'pony-diffusion-v6-xl';
export type FalModelId = 'fal-ai/pony-v6' | 'fal-ai/flux/dev' | 'fal-ai/flux/schnell';
export type HfModelId =
  | 'Linaqruf/animagine-xl-3.1'
  | 'black-forest-labs/FLUX.1-dev'
  | 'black-forest-labs/FLUX.1-schnell';

export type ImageWaterfallStep =
  | {
      provider: 'nvidia';
      qualityTier: QualityTier;
      keyIndex: number;
      viaProxy: true;
    }
  | {
      provider: 'runware';
      model: RunwareModelId;
      key: string;
      keyIndex: number;
      viaProxy?: boolean;
    }
  | {
      provider: 'modelslab';
      modelId: ModelslabModelId;
      key: string;
      keyIndex: number;
      viaProxy?: boolean;
    }
  | { provider: 'cloudflare'; accountId: string; token: string; keyIndex: number; viaProxy?: boolean }
  | { provider: 'fal'; modelId: FalModelId; key: string; keyIndex: number }
  | {
      provider: 'hf';
      modelId: HfModelId;
      key: string;
      keyIndex: number;
    }
  | {
      provider: 'pollinations';
      model: 'flux' | 'flux-realism';
      key: string | null;
      keyIndex: number;
    };

export const POLLINATIONS_MIN_VALID_BYTES = 45_000;

const FAILOVER_HTTP_STATUSES = new Set([401, 402, 403, 404, 408, 410, 429, 500, 502, 503, 504]);

const RATE_LIMIT_URL_PATTERN =
  /rate[-_]?limit|ratelimit|limit[-_]?reached|refused|placeholder|blocked|enter\.pollinations|upgrade/i;

const CF_ACCOUNT_ID_PATTERN = /^[a-zA-Z0-9_-]{8,64}$/;

export function mergeApiKeyPool(rawValues: Array<unknown>): string[] {
  const seen = new Set<string>();
  const pool: string[] = [];

  for (const raw of rawValues) {
    const cleanedWhole = cleanEnvValue(raw);
    if (!cleanedWhole) continue;

    const parts = cleanedWhole.split(/[\n,;]+/);
    for (const part of parts) {
      const key = cleanEnvValue(part);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      pool.push(key);
    }
  }

  return pool;
}

function splitEnvList(raw: unknown): string[] {
  const cleaned = cleanEnvValue(raw);
  if (!cleaned) return [];
  return cleaned
    .split(',')
    .map((item) => cleanEnvValue(item))
    .filter(Boolean);
}

export function buildCloudflareAccountPool(params: {
  primaryAccountIds?: unknown;
  fallbackAccountIds?: unknown;
  primaryTokens?: unknown;
  fallbackTokens?: unknown;
}): CloudflareAccountPair[] {
  const primaryIds = splitEnvList(params.primaryAccountIds);
  const accountIds =
    primaryIds.length > 0 ? primaryIds : splitEnvList(params.fallbackAccountIds);

  const primaryToks = splitEnvList(params.primaryTokens);
  const tokens = primaryToks.length > 0 ? primaryToks : splitEnvList(params.fallbackTokens);

  if (accountIds.length === 0 || tokens.length === 0) {
    return [];
  }

  const seen = new Set<string>();
  const pairs: CloudflareAccountPair[] = [];

  tokens.forEach((token, idx) => {
    const accountId = accountIds[idx] ?? accountIds[0];
    if (!accountId || !CF_ACCOUNT_ID_PATTERN.test(accountId)) return;
    const dedupeKey = `${accountId}::${token}`;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);
    pairs.push({ accountId, token });
  });

  return pairs;
}

export function shouldFailoverStatus(status: number): boolean {
  return FAILOVER_HTTP_STATUSES.has(status) || status >= 500;
}

export function isPollinationsRateLimitedOrPlaceholder(meta: {
  status: number;
  contentType: string;
  blobSize: number;
  finalUrl?: string;
  headers?: Record<string, string>;
}): boolean {
  if (meta.status < 200 || meta.status >= 300) return true;
  if (!meta.contentType.toLowerCase().startsWith('image/')) return true;
  if (!Number.isFinite(meta.blobSize) || meta.blobSize < POLLINATIONS_MIN_VALID_BYTES) {
    return true;
  }

  if (meta.finalUrl && RATE_LIMIT_URL_PATTERN.test(meta.finalUrl)) {
    return true;
  }

  if (meta.headers) {
    for (const [rawKey, rawVal] of Object.entries(meta.headers)) {
      const key = rawKey.toLowerCase();
      const val = (rawVal || '').trim().toLowerCase();

      if ((key === 'retry-after' || key === 'payment-required' || key === 'x-error') && val) {
        return true;
      }

      if (key.includes('x-ratelimit')) {
        if (
          key === 'x-ratelimit' ||
          key.includes('exceeded') ||
          key.includes('blocked') ||
          val === 'true' ||
          val === 'exceeded' ||
          val === 'blocked'
        ) {
          return true;
        }
        if (key.includes('remaining')) {
          const numeric = Number(val);
          if (Number.isFinite(numeric) && numeric <= 0) {
            return true;
          }
        }
      }
    }
  }

  return false;
}

/**
 * Builds the engine- & tier-aware multi-provider Text-to-Image waterfall plan:
 * - #1 Primary Engine: NVIDIA NIM FLUX (/api/nvidia-image -> flux.1-schnell for low/mid, flux.1-dev for high)
 * - #2 Automatic Fallback: Runware (FLUX / Pony via client key or /api/runware-image)
 * - #3 Final Automatic Fallback: Pollinations (plus any explicitly configured secondary pools)
 */
export function buildTieredWaterfallPlan(pools: {
  qualityTier: QualityTier;
  mode?: ImageEngineMode;
  hasReferenceImage?: boolean;
  includeNvidiaProxy?: boolean;
  runwareKeys?: string[];
  modelslabKeys?: string[];
  includeRunwareProxy?: boolean;
  includeModelslabProxy?: boolean;
  cloudflarePairs?: CloudflareAccountPair[];
  includeCloudflareProxy?: boolean;
  falKeys: string[];
  hfKeys: string[];
  pollinationsKeys: string[];
}): ImageWaterfallStep[] {
  const plan: ImageWaterfallStep[] = [];
  const mode: ImageEngineMode = pools.mode ?? 'standard_hf';
  const hasReferenceImage = Boolean(pools.hasReferenceImage);
  const cfPairs = pools.cloudflarePairs ?? [];
  const runwareKeys = pools.runwareKeys ?? [];
  const modelslabKeys = pools.modelslabKeys ?? [];
  const useNvidiaProxy = pools.includeNvidiaProxy !== false;
  const useCfProxy = pools.includeCloudflareProxy !== false;
  const useRunwareProxy = pools.includeRunwareProxy !== false;
  const useModelslabProxy = pools.includeModelslabProxy !== false;

  const pushNvidia = () => {
    if (useNvidiaProxy) {
      plan.push({
        provider: 'nvidia',
        qualityTier: pools.qualityTier,
        keyIndex: 0,
        viaProxy: true,
      });
    }
  };

  const pushRunware = (model: RunwareModelId) => {
    runwareKeys.forEach((key, idx) => {
      plan.push({ provider: 'runware', model, key, keyIndex: idx, viaProxy: false });
    });
    if (useRunwareProxy) {
      plan.push({
        provider: 'runware',
        model,
        key: '',
        keyIndex: runwareKeys.length,
        viaProxy: true,
      });
    }
  };

  const pushModelslab = (modelId: ModelslabModelId = 'pony-diffusion-v6-xl') => {
    if (useModelslabProxy) {
      plan.push({
        provider: 'modelslab',
        modelId,
        key: '',
        keyIndex: 0,
        viaProxy: true,
      });
    }
    modelslabKeys.forEach((key, idx) => {
      plan.push({ provider: 'modelslab', modelId, key, keyIndex: idx, viaProxy: false });
    });
  };

  const pushFal = (modelId: FalModelId) => {
    pools.falKeys.forEach((key, idx) => {
      plan.push({ provider: 'fal', modelId, key, keyIndex: idx });
    });
  };

  const pushHf = (modelId: HfModelId) => {
    pools.hfKeys.forEach((key, idx) => {
      plan.push({ provider: 'hf', modelId, key, keyIndex: idx });
    });
  };

  const pushCloudflare = () => {
    if (useCfProxy) {
      plan.push({
        provider: 'cloudflare',
        accountId: 'server-proxy',
        token: '',
        keyIndex: 0,
        viaProxy: true,
      });
    }
    cfPairs.forEach((pair, idx) => {
      plan.push({
        provider: 'cloudflare',
        accountId: pair.accountId,
        token: pair.token,
        keyIndex: idx,
        viaProxy: false,
      });
    });
  };

  const pushPollinations = (model: 'flux' | 'flux-realism') => {
    pools.pollinationsKeys.forEach((key, idx) => {
      plan.push({ provider: 'pollinations', model, key, keyIndex: idx });
    });
    plan.push({
      provider: 'pollinations',
      model,
      key: null,
      keyIndex: pools.pollinationsKeys.length,
    });
  };

  if (hasReferenceImage) {
    // Reference Image-to-Image edits (kept dormant until enabled)
    const runwareModel: RunwareModelId =
      mode === 'standard_hf' ? 'runware:100@1' : 'civitai:257749@290640';
    pushRunware(runwareModel);
    pushModelslab('pony-diffusion-v6-xl');
    pushFal('fal-ai/flux/dev');
    pushFal('fal-ai/flux/schnell');
    if (mode === 'standard_hf') {
      pushCloudflare();
    }
    pushHf('black-forest-labs/FLUX.1-schnell');
    pushPollinations('flux');
    return plan;
  }

  // Strict Text-to-Image Priority:
  // #1 Primary: NVIDIA NIM (FLUX) -> #2 Automatic Fallback: Runware (FLUX / Pony) -> #3 Pollinations
  pushNvidia();

  if (mode === 'ghost') {
    pushRunware('runware:100@1');
    pushFal(pools.qualityTier === 'high' ? 'fal-ai/flux/dev' : 'fal-ai/flux/schnell');
    pushHf(
      pools.qualityTier === 'high'
        ? 'black-forest-labs/FLUX.1-dev'
        : 'black-forest-labs/FLUX.1-schnell'
    );
    pushPollinations(pools.qualityTier === 'low' ? 'flux' : 'flux-realism');
    if (pools.qualityTier !== 'low') {
      pushPollinations('flux');
    }
    return plan;
  }

  if (mode === 'anime') {
    pushRunware('civitai:257749@290640');
    pushRunware('runware:100@1');
    pushModelslab('pony-diffusion-v6-xl');
    pushHf('Linaqruf/animagine-xl-3.1');
    pushFal('fal-ai/pony-v6');
    pushFal('fal-ai/flux/schnell');
    pushPollinations('flux');
    return plan;
  }

  // STD (Standard + Style Sub-Modes): NVIDIA NIM FLUX -> Runware FLUX -> Pollinations
  pushRunware('runware:100@1');
  if (useCfProxy || cfPairs.length > 0) {
    pushCloudflare();
  }
  if (pools.qualityTier === 'high') {
    pushHf('black-forest-labs/FLUX.1-dev');
    pushFal('fal-ai/flux/dev');
    pushHf('black-forest-labs/FLUX.1-schnell');
    pushFal('fal-ai/flux/schnell');
    pushPollinations('flux-realism');
    pushPollinations('flux');
  } else if (pools.qualityTier === 'mid') {
    pushHf('black-forest-labs/FLUX.1-schnell');
    pushFal('fal-ai/flux/schnell');
    pushPollinations('flux-realism');
    pushPollinations('flux');
  } else {
    pushHf('black-forest-labs/FLUX.1-schnell');
    pushFal('fal-ai/flux/schnell');
    pushPollinations('flux');
  }

  return plan;
}
