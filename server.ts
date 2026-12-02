import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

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
  const primaryIds = splitEnvList(process.env.VITE_CF_ACCOUNT_ID);
  const accountIds =
    primaryIds.length > 0 ? primaryIds : splitEnvList(process.env.CF_ACCOUNT_ID);

  const primaryTokens = splitEnvList(process.env.VITE_CF_API_TOKEN);
  const tokens =
    primaryTokens.length > 0 ? primaryTokens : splitEnvList(process.env.CF_API_TOKEN);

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

function getServerRunwarePool(): string[] {
  return mergeServerKeyPool([
    process.env.VITE_RUNWARE_API_KEY,
    process.env.RUNWARE_API_KEY,
  ]);
}

function getServerModelslabPool(): string[] {
  return mergeServerKeyPool([
    process.env.VITE_MODELSLAB_KEY,
    process.env.MODELSLAB_KEY,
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

  const pairs = getServerCloudflarePool();
  if (pairs.length === 0) {
    res.status(503).json({ error: 'Cloudflare Workers AI not configured' });
    return;
  }

  for (const pair of pairs) {
    try {
      const endpoint = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(pair.accountId)}/ai/run/@cf/black-forest-labs/flux-1-schnell`;
      const upstream = await fetch(endpoint, {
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
    : model === 'runware:100@1'
      ? 4
      : 28;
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

      const upstream = await fetch('https://api.runware.ai/v1', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify([task]),
      });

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
  const steps = Number.isFinite(rawSteps) ? Math.min(40, Math.max(10, Math.round(rawSteps))) : 28;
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

function getServerGeminiClient(): GoogleGenAI | null {
  const apiKey = cleanEnv(process.env.GEMINI_API_KEY);
  if (!apiKey) return null;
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

  const ai = getServerGeminiClient();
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

  const ai = getServerGeminiClient();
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

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  const smallJson = express.json({ limit: '128kb' });
  const mediaJson = express.json({ limit: '6mb' });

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

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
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

void startServer();
