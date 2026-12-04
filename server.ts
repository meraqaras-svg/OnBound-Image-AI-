import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';

const PORT = Number(process.env.PORT || 3000);
const CF_ACCOUNT_ID_PATTERN = /^[a-zA-Z0-9_-]{8,64}$/;
const ALLOWED_RUNWARE_MODELS = new Set(['civitai:257749@290640', 'runware:100@1']);
const ALLOWED_MODELSLAB_MODELS = new Set(['pony-diffusion-v6-xl']);
const ALLOWED_VISION_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const GEMINI_VISION_MODELS = ['gemini-2.5-flash', 'gemini-4-hydrogen'] as const;

interface CloudflarePair {
  accountId: string;
  token: string;
}

function cleanEnv(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  let trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    trimmed = trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function splitEnvList(raw: unknown): string[] {
  const cleaned = cleanEnv(raw);
  if (!cleaned) return [];
  return cleaned
    .split(/[\n,;]+/)
    .map((part) => cleanEnv(part))
    .filter(Boolean);
}

function mergeServerKeyPool(values: Array<unknown>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    for (const key of splitEnvList(value)) {
      if (!seen.has(key)) {
        seen.add(key);
        out.push(key);
      }
    }
  }
  return out;
}

function clampDimension(raw: unknown, fallback: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  const clamped = Math.min(1536, Math.max(512, Math.round(n)));
  return Math.max(512, Math.round(clamped / 64) * 64);
}

function getServerCloudflarePool(): CloudflarePair[] {
  const accountIds = mergeServerKeyPool([
    process.env.CF_ACCOUNT_ID,
    process.env.VITE_CF_ACCOUNT_ID,
  ]);
  const tokens = mergeServerKeyPool([
    process.env.CF_API_TOKEN,
    process.env.VITE_CF_API_TOKEN,
  ]);

  if (accountIds.length === 0 || tokens.length === 0) {
    return [];
  }

  const seen = new Set<string>();
  const pairs: CloudflarePair[] = [];

  tokens.forEach((token, idx) => {
    const accountId = accountIds[idx] ?? accountIds[0];
    if (!accountId || !CF_ACCOUNT_ID_PATTERN.test(accountId)) return;
    const key = `${accountId}::${token}`;
    if (seen.has(key)) return;
    seen.add(key);
    pairs.push({ accountId, token });
  });

  return pairs;
}

const NVIDIA_NIM_SCHNELL_ENDPOINT =
  'https://ai.api.nvidia.com/v1/genai/black-forest-labs/flux.1-schnell';
const NVIDIA_NIM_DEV_ENDPOINT =
  'https://ai.api.nvidia.com/v1/genai/black-forest-labs/flux.1-dev';
const NVIDIA_NIM_TIMEOUT_MS = 45_000;

function getServerNvidiaPool(): string[] {
  return mergeServerKeyPool([
    process.env.NVIDIA_API_KEY,
    process.env.VITE_NVIDIA_API_KEY,
    process.env.NVIDIA_FLUX_SCHNELL_KEY,
    process.env.VITE_NVIDIA_FLUX_SCHNELL_KEY,
  ]);
}

function getServerOpenAiPool(): string[] {
  return mergeServerKeyPool([
    process.env.OPENAI_API_KEY,
    process.env.GPT_AI_API,
    process.env.VITE_GPT_AI_API,
  ]);
}

function getServerOpenRouterPool(): string[] {
  return mergeServerKeyPool([
    process.env.OPENROUTER_API_KEY,
    process.env.OPENROUTER_API_KEY_2,
    process.env.VITE_OPENROUTER_API_KEY,
    process.env.VITE_OPENROUTER_API_KEY_2,
  ]);
}

function getServerRunwarePool(): string[] {
  return mergeServerKeyPool([
    process.env.RUNWARE_API_KEY,
    process.env.VITE_RUNWARE_API_KEY,
  ]);
}

function getServerModelslabPool(): string[] {
  return mergeServerKeyPool([
    process.env.MODELSLAB_KEY,
    process.env.VITE_MODELSLAB_KEY,
  ]);
}

function isAllowedSameOrigin(req: express.Request): boolean {
  const originHeader = req.get('origin');
  if (!originHeader) return true;
  try {
    const originHost = new URL(originHeader).host;
    const forwardedHost = req.get('x-forwarded-host')?.split(',')[0]?.trim();
    const requestHost = forwardedHost || req.get('host') || '';
    return Boolean(requestHost && originHost === requestHost);
  } catch {
    return false;
  }
}

async function handleCloudflareImageRequest(req: express.Request, res: express.Response) {
  if (!isAllowedSameOrigin(req)) {
    res.status(403).json({ error: 'Forbidden origin' });
    return;
  }

  const rawPrompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
  if (!rawPrompt || rawPrompt.length > 2500) {
    res.status(400).json({ error: 'Valid prompt is required' });
    return;
  }

  const rawSteps = Number(req.body?.num_steps);
  const numSteps = Number.isFinite(rawSteps)
    ? Math.min(8, Math.max(1, Math.round(rawSteps)))
    : 8;
  const width = clampDimension(req.body?.width, 1024);
  const height = clampDimension(req.body?.height, 1024);

  const pairs = getServerCloudflarePool();
  if (pairs.length === 0) {
    res.status(503).json({ error: 'Cloudflare Workers AI not configured' });
    return;
  }

  for (const pair of pairs) {
    try {
      const endpoint = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(pair.accountId)}/ai/run/@cf/black-forest-labs/flux-1-schnell`;
      let upstream = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${pair.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          prompt: rawPrompt,
          num_steps: numSteps,
          width,
          height,
        }),
      });

      // Fallback cleanly if an account's FLUX Schnell deployment rejects explicit width/height params
      if (upstream.status === 400 || upstream.status === 422) {
        upstream = await fetch(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${pair.token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            prompt: rawPrompt,
            num_steps: numSteps,
          }),
        });
      }

      if (!upstream.ok) {
        continue;
      }

      const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
      if (contentType.startsWith('image/')) {
        const arrayBuf = await upstream.arrayBuffer();
        if (arrayBuf.byteLength < 4096) continue;
        const mime = contentType.split(';')[0].trim() || 'image/png';
        const base64 = Buffer.from(arrayBuf).toString('base64');
        res.status(200).json({ imageDataUrl: `data:${mime};base64,${base64}` });
        return;
      }

      const data = (await upstream.json()) as {
        success?: boolean;
        result?: { image?: string };
      };
      const base64 = typeof data.result?.image === 'string' ? data.result.image.trim() : '';
      if (!base64) {
        continue;
      }

      const imageDataUrl = base64.startsWith('data:image/')
        ? base64
        : `data:image/png;base64,${base64}`;
      res.status(200).json({ imageDataUrl });
      return;
    } catch {
      continue;
    }
  }

  res.status(503).json({ error: 'Cloudflare Workers AI unavailable' });
}

function detectBase64ImageMime(cleanBase64: string): string {
  if (cleanBase64.startsWith('iVBOR')) return 'image/png';
  if (cleanBase64.startsWith('UklGR')) return 'image/webp';
  return 'image/jpeg';
}

function base64ToImageDataUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('data:image/')) return trimmed;
  const clean = trimmed.replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/=]{64,}$/.test(clean)) return '';
  const mime = detectBase64ImageMime(clean);
  return `data:${mime};base64,${clean}`;
}

function extractNvidiaErrorMessage(rawText: string, status: number): string {
  const trimmed = rawText.trim();
  if (!trimmed) return `NVIDIA NIM HTTP ${status}`;
  try {
    const parsed = JSON.parse(trimmed) as {
      error?: { message?: unknown } | unknown;
      message?: unknown;
      detail?: unknown;
      title?: unknown;
    };
    const nested =
      parsed.error && typeof parsed.error === 'object'
        ? (parsed.error as { message?: unknown }).message
        : parsed.error;
    const candidate =
      (typeof nested === 'string' && nested.trim()) ||
      (typeof parsed.detail === 'string' && parsed.detail.trim()) ||
      (typeof parsed.message === 'string' && parsed.message.trim()) ||
      (typeof parsed.title === 'string' && parsed.title.trim()) ||
      '';
    if (candidate) return candidate;
  } catch {
    // Non-JSON error body
  }
  if (/^<!doctype\s+html|^<html/i.test(trimmed)) {
    return `NVIDIA NIM HTTP ${status} (upstream returned HTML error page)`;
  }
  return trimmed.slice(0, 400);
}

async function handleNvidiaImageRequest(req: express.Request, res: express.Response) {
  if (!isAllowedSameOrigin(req)) {
    res.status(403).json({ error: 'Forbidden origin', status: 403 });
    return;
  }

  const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
  if (!prompt || prompt.length > 2500) {
    res.status(400).json({ error: 'Valid prompt is required', status: 400 });
    return;
  }

  const rawQuality = typeof req.body?.qualityTier === 'string' ? req.body.qualityTier.trim().toLowerCase() : 'mid';
  const isHighQuality = rawQuality === 'high' || rawQuality === 'max';
  const width = clampDimension(req.body?.width, 1024);
  const height = clampDimension(req.body?.height, 1024);

  const keys = getServerNvidiaPool();
  if (keys.length === 0) {
    res.status(503).json({
      error: 'NVIDIA NIM not configured (missing VITE_NVIDIA_API_KEY or NVIDIA_API_KEY)',
      status: 503,
      code: 'not_configured',
    });
    return;
  }

  const endpoint = isHighQuality ? NVIDIA_NIM_DEV_ENDPOINT : NVIDIA_NIM_SCHNELL_ENDPOINT;
  const modelName = isHighQuality ? 'black-forest-labs/flux.1-dev' : 'black-forest-labs/flux.1-schnell';

  let lastStatus = 502;
  let lastError = 'NVIDIA NIM image generation unavailable';
  let skipRetry = false;

  for (const apiKey of keys) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), NVIDIA_NIM_TIMEOUT_MS);
    try {
      const requestBody: Record<string, unknown> = isHighQuality
        ? {
            prompt,
            mode: 'base',
            cfg_scale: 3.5,
            width,
            height,
            steps: 30,
          }
        : {
            prompt,
            width,
            height,
            steps: 4,
          };

      let upstream = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(requestBody),
        signal: controller.signal,
      });

      // Retry cleanly with 1024x1024 strict minimal schema if NIM rejects custom aspect dimensions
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
            steps: isHighQuality ? 28 : 4,
          }),
          signal: controller.signal,
        });
      }

      if (!upstream.ok) {
        const rawErr = await upstream.text().catch(() => '');
        lastStatus = upstream.status;
        lastError = extractNvidiaErrorMessage(rawErr, upstream.status);
        continue;
      }

      const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
      if (contentType.startsWith('image/')) {
        const arrayBuf = await upstream.arrayBuffer();
        if (arrayBuf.byteLength < 4096) {
          lastStatus = 502;
          lastError = `NVIDIA NIM returned an undersized image (${arrayBuf.byteLength} bytes)`;
          continue;
        }
        const mime = contentType.split(';')[0].trim() || 'image/jpeg';
        const base64 = Buffer.from(arrayBuf).toString('base64');
        res.status(200).json({
          imageUrl: `data:${mime};base64,${base64}`,
          width,
          height,
          model: modelName,
          provider: 'NVIDIA NIM • FLUX',
        });
        return;
      }

      const rawText = await upstream.text().catch(() => '');
      let payload: {
        image?: string;
        seed?: number;
        artifacts?: Array<{ base64?: string; seed?: number; finishReason?: string }>;
        data?: Array<{ b64_json?: string; url?: string }>;
      };
      try {
        payload = (rawText ? JSON.parse(rawText) : {}) as typeof payload;
      } catch {
        lastStatus = 502;
        lastError = `NVIDIA NIM returned non-JSON payload: ${rawText.slice(0, 200) || 'empty body'}`;
        continue;
      }

      const firstArtifact = Array.isArray(payload.artifacts) ? payload.artifacts[0] : undefined;
      const firstData = Array.isArray(payload.data) ? payload.data[0] : undefined;
      const rawBase64 =
        (typeof payload.image === 'string' && payload.image.trim()) ||
        (typeof firstArtifact?.base64 === 'string' && firstArtifact.base64.trim()) ||
        (typeof firstData?.b64_json === 'string' && firstData.b64_json.trim()) ||
        '';
      const imageUrl =
        base64ToImageDataUrl(rawBase64) ||
        (typeof firstData?.url === 'string' && /^https?:\/\//i.test(firstData.url.trim())
          ? firstData.url.trim()
          : '');

      if (!imageUrl) {
        lastStatus = 502;
        lastError = 'NVIDIA NIM returned an invalid payload without image or artifacts[0].base64';
        continue;
      }

      const resolvedSeed =
        typeof firstArtifact?.seed === 'number'
          ? firstArtifact.seed
          : typeof payload.seed === 'number'
            ? payload.seed
            : undefined;

      res.status(200).json({
        imageUrl,
        width,
        height,
        seed: resolvedSeed,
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
        // Skip retrying the second NVIDIA key so the client falls back immediately to Runware (FLUX)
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

  const responseStatus = lastStatus >= 400 && lastStatus <= 599 ? lastStatus : 502;
  res.status(responseStatus).json({ error: lastError, status: responseStatus, skipRetry });
}

async function handleRunwareImageRequest(req: express.Request, res: express.Response) {
  if (!isAllowedSameOrigin(req)) {
    res.status(403).json({ error: 'Forbidden origin' });
    return;
  }

  const positivePrompt =
    typeof req.body?.positivePrompt === 'string' ? req.body.positivePrompt.trim() : '';
  const negativePrompt =
    typeof req.body?.negativePrompt === 'string' ? req.body.negativePrompt.trim().slice(0, 1000) : '';
  const model = typeof req.body?.model === 'string' ? req.body.model.trim() : '';

  if (!positivePrompt || positivePrompt.length > 2500) {
    res.status(400).json({ error: 'Valid positivePrompt is required' });
    return;
  }
  if (!ALLOWED_RUNWARE_MODELS.has(model)) {
    res.status(400).json({ error: 'Unsupported Runware model' });
    return;
  }

  const width = clampDimension(req.body?.width, 1024);
  const height = clampDimension(req.body?.height, 1024);
  const rawSteps = Number(req.body?.steps);
  const steps = Number.isFinite(rawSteps)
    ? Math.min(40, Math.max(4, Math.round(rawSteps)))
    : 30;
  const rawCfg = Number(req.body?.CFGScale);
  const cfgScale = Number.isFinite(rawCfg) ? Math.min(15, Math.max(1, rawCfg)) : 7;
  const checkNSFW = req.body?.checkNSFW === true;

  let seedImage: string | undefined;
  if (typeof req.body?.seedImage === 'string' && req.body.seedImage.trim()) {
    const candidate = req.body.seedImage.trim();
    const isDataImg = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/i.test(candidate);
    const isHttpImg = /^https?:\/\//i.test(candidate);
    if ((!isDataImg && !isHttpImg) || candidate.length > 4_000_000) {
      res.status(400).json({ error: 'Invalid seedImage payload' });
      return;
    }
    seedImage = candidate;
  }
  const rawStrength = Number(req.body?.strength);
  const strength = Number.isFinite(rawStrength)
    ? Math.min(0.95, Math.max(0.15, rawStrength))
    : 0.68;

  const keys = getServerRunwarePool();
  if (keys.length === 0) {
    res.status(503).json({ error: 'Runware API not configured' });
    return;
  }

  for (const apiKey of keys) {
    try {
      const task: Record<string, unknown> = {
        taskType: 'imageInference',
        taskUUID: crypto.randomUUID(),
        positivePrompt,
        negativePrompt,
        model,
        width,
        height,
        steps,
        CFGScale: cfgScale,
        numberResults: 1,
        outputType: 'URL',
        checkNSFW,
      };
      if (seedImage) {
        task.seedImage = seedImage;
        task.strength = strength;
      }

      let upstream = await fetch('https://api.runware.ai/v1', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify([task]),
      });

      // If FLUX Schnell rejects high step counts or negativePrompt, retry with Schnell-compatible params
      if ((upstream.status === 400 || upstream.status === 422) && model === 'runware:100@1') {
        const retryTask: Record<string, unknown> = {
          ...task,
          taskUUID: crypto.randomUUID(),
          steps: Math.min(steps, 8),
        };
        delete retryTask.negativePrompt;
        upstream = await fetch('https://api.runware.ai/v1', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify([retryTask]),
        });
      }

      if (!upstream.ok) {
        continue;
      }

      const payload = (await upstream.json()) as {
        data?: Array<{ imageURL?: string; seed?: number }>;
      };
      const first = payload.data?.[0];
      const imageUrl = typeof first?.imageURL === 'string' ? first.imageURL.trim() : '';
      if (!imageUrl || !/^https?:\/\//i.test(imageUrl)) {
        continue;
      }

      res.status(200).json({
        imageUrl,
        width,
        height,
        seed: typeof first?.seed === 'number' ? first.seed : undefined,
      });
      return;
    } catch {
      continue;
    }
  }

  res.status(503).json({ error: 'Runware API unavailable' });
}

async function handleModelslabImageRequest(req: express.Request, res: express.Response) {
  if (!isAllowedSameOrigin(req)) {
    res.status(403).json({ error: 'Forbidden origin' });
    return;
  }

  const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
  const negativePrompt =
    typeof req.body?.negative_prompt === 'string'
      ? req.body.negative_prompt.trim().slice(0, 1000)
      : '';
  const modelId =
    typeof req.body?.model_id === 'string' ? req.body.model_id.trim() : 'pony-diffusion-v6-xl';

  if (!prompt || prompt.length > 2500) {
    res.status(400).json({ error: 'Valid prompt is required' });
    return;
  }
  if (!ALLOWED_MODELSLAB_MODELS.has(modelId)) {
    res.status(400).json({ error: 'Unsupported ModelsLab model' });
    return;
  }

  const width = clampDimension(req.body?.width, 1024);
  const height = clampDimension(req.body?.height, 1024);
  const rawSteps = Number(req.body?.num_inference_steps);
  const steps = Number.isFinite(rawSteps) ? Math.min(40, Math.max(10, Math.round(rawSteps))) : 30;
  const rawGuidance = Number(req.body?.guidance_scale);
  const guidanceScale = Number.isFinite(rawGuidance)
    ? Math.min(15, Math.max(1, rawGuidance))
    : 7.5;
  const safetyChecker = req.body?.safety_checker === 'yes' ? 'yes' : 'no';

  let initImage: string | undefined;
  if (typeof req.body?.init_image === 'string' && req.body.init_image.trim()) {
    const candidate = req.body.init_image.trim();
    const isDataImg = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/i.test(candidate);
    const isHttpImg = /^https?:\/\//i.test(candidate);
    if ((!isDataImg && !isHttpImg) || candidate.length > 4_000_000) {
      res.status(400).json({ error: 'Invalid init_image payload' });
      return;
    }
    initImage = candidate;
  }
  const rawStrength = Number(req.body?.strength);
  const strength = Number.isFinite(rawStrength)
    ? Math.min(0.95, Math.max(0.15, rawStrength))
    : 0.68;

  const keys = getServerModelslabPool();
  if (keys.length === 0) {
    res.status(503).json({ error: 'ModelsLab API not configured' });
    return;
  }

  const endpoint = initImage
    ? 'https://modelslab.com/api/v6/images/img2img'
    : 'https://modelslab.com/api/v6/images/text2img';

  for (const apiKey of keys) {
    try {
      const payload: Record<string, unknown> = {
        key: apiKey,
        model_id: modelId,
        prompt,
        negative_prompt: negativePrompt,
        width: String(width),
        height: String(height),
        samples: '1',
        num_inference_steps: String(steps),
        safety_checker: safetyChecker,
        enhance_prompt: 'yes',
        guidance_scale: guidanceScale,
      };
      if (initImage) {
        payload.init_image = initImage;
        payload.strength = strength;
      }

      const upstream = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });

      if (!upstream.ok) {
        continue;
      }

      const data = (await upstream.json()) as {
        status?: string;
        output?: string[];
        proxy_links?: string[];
        future_links?: string[];
      };

      const candidate =
        data.output?.[0] || data.proxy_links?.[0] || data.future_links?.[0] || '';
      if (typeof candidate === 'string' && /^https?:\/\//i.test(candidate)) {
        res.status(200).json({ imageUrl: candidate, width, height });
        return;
      }
    } catch {
      continue;
    }
  }

  res.status(503).json({ error: 'ModelsLab API unavailable' });
}

async function getServerGeminiClient() {
  const apiKey = cleanEnv(process.env.GEMINI_API_KEY);
  if (!apiKey) return null;
  const { GoogleGenAI } = await import('@google/genai');
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function handleGeminiChatVisionRequest(req: express.Request, res: express.Response) {
  if (!isAllowedSameOrigin(req)) {
    res.status(403).json({ error: 'Forbidden origin' });
    return;
  }

  const rawPrompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
  const systemPrompt =
    typeof req.body?.systemPrompt === 'string' ? req.body.systemPrompt.trim().slice(0, 3000) : '';
  const rawImage = req.body?.image as { mimeType?: unknown; base64?: unknown } | undefined;

  let validatedImage: { mimeType: string; base64: string } | null = null;
  if (rawImage && typeof rawImage === 'object') {
    const mimeType =
      typeof rawImage.mimeType === 'string' ? rawImage.mimeType.trim().toLowerCase() : '';
    const base64 =
      typeof rawImage.base64 === 'string' ? rawImage.base64.replace(/\s+/g, '') : '';
    if (!ALLOWED_VISION_MIMES.has(mimeType)) {
      res.status(400).json({ error: 'Unsupported image MIME type' });
      return;
    }
    if (!base64 || base64.length > 5_500_000) {
      res.status(400).json({ error: 'Invalid or oversized image payload' });
      return;
    }
    validatedImage = { mimeType, base64 };
  }

  if ((!rawPrompt && !validatedImage) || rawPrompt.length > 6000) {
    res.status(400).json({ error: 'Valid prompt or image is required' });
    return;
  }

  const ai = await getServerGeminiClient();
  if (!ai) {
    res.status(503).json({ error: 'Gemini API not configured', code: 'not_configured' });
    return;
  }

  const effectivePrompt = rawPrompt || 'Analyze this image in detail.';
  const rawHistoryEntries: Array<{ role: 'user' | 'model'; text: string }> = [];
  if (Array.isArray(req.body?.history)) {
    for (const entry of req.body.history) {
      if (!entry || typeof entry !== 'object') continue;
      const role = entry.role === 'assistant' ? 'model' : entry.role === 'user' ? 'user' : null;
      const text = typeof entry.content === 'string' ? entry.content.trim().slice(0, 4000) : '';
      if (!role || !text) continue;
      rawHistoryEntries.push({ role, text });
    }
  }

  // Deduplicate if caller already appended the current user message to history
  if (
    rawHistoryEntries.length > 0 &&
    rawHistoryEntries[rawHistoryEntries.length - 1].role === 'user' &&
    rawHistoryEntries[rawHistoryEntries.length - 1].text === effectivePrompt
  ) {
    rawHistoryEntries.pop();
  }

  // Preserve the exact chronological last 12 prior user/assistant turns
  const recentHistory = rawHistoryEntries.slice(-12);

  const contents: Array<{
    role: 'user' | 'model';
    parts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }>;
  }> = [];

  for (const item of recentHistory) {
    const prev = contents[contents.length - 1];
    if (prev && prev.role === item.role) {
      prev.parts.push({ text: item.text });
    } else {
      contents.push({ role: item.role, parts: [{ text: item.text }] });
    }
  }

  const currentParts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }> = [];
  if (validatedImage) {
    currentParts.push({
      inlineData: {
        mimeType: validatedImage.mimeType,
        data: validatedImage.base64,
      },
    });
  }
  currentParts.push({ text: effectivePrompt });

  const lastEntry = contents[contents.length - 1];
  if (lastEntry && lastEntry.role === 'user') {
    lastEntry.parts.push(...currentParts);
  } else {
    contents.push({ role: 'user', parts: currentParts });
  }

  let lastErrorMessage = 'Gemini request failed';

  for (const modelName of GEMINI_VISION_MODELS) {
    try {
      const config: { systemInstruction?: string; temperature?: number } = {};
      if (systemPrompt) {
        config.systemInstruction = systemPrompt;
      }
      if (modelName === 'gemini-2.5-flash') {
        config.temperature = 0.8;
      }

      const response = await ai.models.generateContent({
        model: modelName,
        contents,
        config: Object.keys(config).length > 0 ? config : undefined,
      });

      const text = response.text?.trim() ?? '';
      if (text) {
        res.status(200).json({ content: text, model: modelName });
        return;
      }
    } catch (err) {
      lastErrorMessage = err instanceof Error ? err.message : String(err);
      const lower = lastErrorMessage.toLowerCase();
      if (
        lower.includes('404') ||
        lower.includes('not_found') ||
        lower.includes('not found') ||
        lower.includes('503') ||
        lower.includes('unavailable') ||
        lower.includes('overloaded')
      ) {
        continue;
      }
      if (lower.includes('429') || lower.includes('resource_exhausted')) {
        res.status(429).json({ error: 'Gemini quota temporarily exhausted' });
        return;
      }
      break;
    }
  }

  res.status(502).json({ error: lastErrorMessage });
}

const CELEBRITY_CLASSIFIER_PROMPT =
  'Analyze this image. Does it depict a real-world celebrity, actor, musician, athlete, politician, or recognizable public figure? Reply strictly in JSON: {"isCelebrity": boolean, "name": string | null, "confidence": number}.';

async function handleCelebrityCheckRequest(req: express.Request, res: express.Response) {
  if (!isAllowedSameOrigin(req)) {
    res.status(403).json({ error: 'Forbidden origin' });
    return;
  }

  const mimeType =
    typeof req.body?.mimeType === 'string' ? req.body.mimeType.trim().toLowerCase() : 'image/jpeg';
  const base64 =
    typeof req.body?.base64 === 'string' ? req.body.base64.replace(/\s+/g, '') : '';

  if (!ALLOWED_VISION_MIMES.has(mimeType)) {
    res.status(400).json({ error: 'Unsupported image MIME type' });
    return;
  }
  if (!base64 || base64.length > 4_500_000) {
    res.status(400).json({ error: 'Valid base64 image payload is required' });
    return;
  }

  const ai = await getServerGeminiClient();
  if (!ai) {
    res.status(503).json({ error: 'Gemini API not configured', code: 'not_configured' });
    return;
  }

  for (const modelName of GEMINI_VISION_MODELS) {
    try {
      const response = await ai.models.generateContent({
        model: modelName,
        contents: {
          parts: [
            { inlineData: { mimeType, data: base64 } },
            { text: CELEBRITY_CLASSIFIER_PROMPT },
          ],
        },
        config: {
          responseMimeType: 'application/json',
        },
      });
      const text = response.text?.trim() ?? '';
      if (text) {
        res.status(200).json({ raw: text, model: modelName });
        return;
      }
    } catch (err) {
      const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
      if (msg.includes('404') || msg.includes('not_found') || msg.includes('not found')) {
        continue;
      }
      break;
    }
  }

  res.status(502).json({ error: 'Celebrity vision check failed' });
}

async function handleOpenAiChatRequest(req: express.Request, res: express.Response) {
  if (!isAllowedSameOrigin(req)) {
    res.status(403).json({ error: 'Forbidden origin' });
    return;
  }

  const rawMessages = req.body?.messages;
  if (!Array.isArray(rawMessages) || rawMessages.length === 0) {
    res.status(400).json({ error: 'Valid messages array is required' });
    return;
  }

  const allowedRoles = new Set(['system', 'user', 'assistant']);
  const sanitizedMessages: Array<{
    role: 'system' | 'user' | 'assistant';
    content: string | Array<{ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }>;
  }> = [];

  for (const item of rawMessages.slice(0, 20)) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as { role?: unknown; content?: unknown };
    const role = typeof rec.role === 'string' ? rec.role.trim() : '';
    if (!allowedRoles.has(role)) continue;

    if (typeof rec.content === 'string') {
      const text = rec.content.trim().slice(0, 8000);
      if (!text) continue;
      sanitizedMessages.push({ role: role as 'system' | 'user' | 'assistant', content: text });
    } else if (Array.isArray(rec.content)) {
      const parts: Array<
        { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }
      > = [];
      for (const part of rec.content.slice(0, 4)) {
        if (!part || typeof part !== 'object') continue;
        const p = part as { type?: unknown; text?: unknown; image_url?: { url?: unknown } };
        if (p.type === 'text' && typeof p.text === 'string' && p.text.trim()) {
          parts.push({ type: 'text', text: p.text.trim().slice(0, 6000) });
        } else if (
          p.type === 'image_url' &&
          p.image_url &&
          typeof p.image_url.url === 'string'
        ) {
          const url = p.image_url.url.trim();
          const isDataImg = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/i.test(url);
          const isHttpImg = /^https?:\/\//i.test(url);
          if ((isDataImg || isHttpImg) && url.length <= 5_500_000) {
            parts.push({ type: 'image_url', image_url: { url } });
          }
        }
      }
      if (parts.length > 0) {
        sanitizedMessages.push({ role: role as 'system' | 'user' | 'assistant', content: parts });
      }
    }
  }

  if (sanitizedMessages.length === 0) {
    res.status(400).json({ error: 'Valid messages array is required' });
    return;
  }

  const rawTemp = Number(req.body?.temperature);
  const temperature = Number.isFinite(rawTemp) ? Math.min(1.4, Math.max(0, rawTemp)) : 0.7;
  const rawFreq = Number(req.body?.frequency_penalty);
  const frequencyPenalty = Number.isFinite(rawFreq) ? Math.min(2, Math.max(-2, rawFreq)) : 0.25;

  const keys = getServerOpenAiPool();
  if (keys.length === 0) {
    res.status(503).json({ error: 'OpenAI API not configured', code: 'not_configured' });
    return;
  }

  let lastStatus = 502;
  let lastError = 'OpenAI request failed';

  for (const apiKey of keys) {
    try {
      const upstream = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'gpt-4o-mini',
          temperature,
          frequency_penalty: frequencyPenalty,
          stream: false,
          messages: sanitizedMessages,
        }),
      });

      if (!upstream.ok) {
        lastStatus = upstream.status;
        const errPayload = (await upstream.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        lastError = errPayload?.error?.message || `OpenAI error (${upstream.status})`;
        continue;
      }

      const data = (await upstream.json()) as {
        model?: string;
        choices?: Array<{ message?: { content?: string | null } }>;
      };
      const content = data.choices?.[0]?.message?.content?.trim() ?? '';
      if (!content) {
        lastError = 'OpenAI returned an empty response';
        continue;
      }

      res.status(200).json({
        content,
        model: data.model || 'gpt-4o-mini',
        choices: data.choices,
      });
      return;
    } catch (err) {
      lastError = err instanceof Error ? err.message : 'OpenAI network error';
      continue;
    }
  }

  res.status(lastStatus === 429 ? 429 : 502).json({ error: lastError });
}

export const app = express();
app.disable('x-powered-by');
const smallJson = express.json({ limit: '128kb' });
const mediaJson = express.json({ limit: '6mb' });

app.get('/api/health', (_req, res) => {
  res.status(200).json({
    ok: true,
    runtime: process.env.VERCEL ? 'vercel' : 'node',
    providers: {
      nvidia: getServerNvidiaPool().length > 0,
      runware: getServerRunwarePool().length > 0,
      cloudflare: getServerCloudflarePool().length > 0,
      openai: getServerOpenAiPool().length > 0,
      openrouter: getServerOpenRouterPool().length > 0,
    },
  });
});

app.post('/api/chat', mediaJson, (req, res) => {
  void handleOpenAiChatRequest(req, res);
});
app.post('/api/nvidia-image', smallJson, (req, res) => {
  void handleNvidiaImageRequest(req, res);
});
app.post('/api/cf-image', smallJson, (req, res) => {
  void handleCloudflareImageRequest(req, res);
});
app.post('/api/cloudflare-ai', smallJson, (req, res) => {
  void handleCloudflareImageRequest(req, res);
});
app.post('/api/runware-image', mediaJson, (req, res) => {
  void handleRunwareImageRequest(req, res);
});
app.post('/api/modelslab-image', mediaJson, (req, res) => {
  void handleModelslabImageRequest(req, res);
});
app.post('/api/chat-vision', mediaJson, (req, res) => {
  void handleGeminiChatVisionRequest(req, res);
});
app.post('/api/check-celebrity', mediaJson, (req, res) => {
  void handleCelebrityCheckRequest(req, res);
});

app.use(
  (
    err: unknown,
    _req: express.Request,
    res: express.Response,
    _next: express.NextFunction
  ) => {
    if (res.headersSent) return;
    const status =
      typeof err === 'object' &&
      err !== null &&
      'status' in err &&
      typeof (err as { status?: unknown }).status === 'number'
        ? (err as { status: number }).status
        : 500;
    const message =
      err instanceof Error ? err.message : 'Internal server error';
    res.status(status).json({ error: message, status });
  }
);

async function startServer() {
  try {
    const dotenvPkg = 'dotenv/config';
    await import(dotenvPkg);
  } catch {
    // Environment variables already injected by host runtime
  }

  if (!process.env.VERCEL && process.env.NODE_ENV !== 'production') {
    const vitePkg = 'vite';
    const { createServer: createViteServer } = (await import(vitePkg)) as typeof import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Not Found');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[ONBOUND] Server listening on http://0.0.0.0:${PORT}`);
  });
}

if (!process.env.VERCEL) {
  void startServer();
}

export default app;
