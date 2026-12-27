import fs from 'node:fs';
import path from 'node:path';
import express from 'express';

const PORT = Number(process.env.PORT || 3000);
const ALLOWED_VISION_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const GEMINI_VISION_MODELS = ['gemini-2.5-flash', 'gemini-4-hydrogen'] as const;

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

  if (
    rawHistoryEntries.length > 0 &&
    rawHistoryEntries[rawHistoryEntries.length - 1].role === 'user' &&
    rawHistoryEntries[rawHistoryEntries.length - 1].text === effectivePrompt
  ) {
    rawHistoryEntries.pop();
  }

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
const mediaJson = express.json({ limit: '6mb' });

app.get('/api/health', (_req, res) => {
  res.status(200).json({
    ok: true,
    runtime: process.env.VERCEL ? 'vercel' : 'node',
    providers: {
      colab: Boolean(cleanEnv(process.env.VITE_COLAB_IMAGE_URL)),
      openai: getServerOpenAiPool().length > 0,
      openrouter: getServerOpenRouterPool().length > 0,
    },
  });
});

app.post('/api/chat', mediaJson, (req, res) => {
  void handleOpenAiChatRequest(req, res);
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
