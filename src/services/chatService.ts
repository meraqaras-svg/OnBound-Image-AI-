import type { ChatImageAttachment, ChatMessage, PersonaIntensity } from '../types/studio';
import { PERSONA_CONFIGS, buildPreviewDialogueReply } from '../utils/studioLogic';
import { shouldFailoverStatus } from '../utils/keyPool';
import { readEnvKeyPool, readFirstEnv } from '../lib/env';

export const CHAT_HISTORY_MAX_TURNS = 12;
export const CHAT_TEMPERATURE = 0.8;
export const CHAT_FREQUENCY_PENALTY = 0.45;

const DEFAULT_VISION_OPENROUTER_MODEL = 'nvidia/nemotron-3.5-super-vl:free';
const PRIMARY_TEXT_OPENROUTER_MODEL = 'meta-llama/llama-3.3-70b-instruct:free';

const FALLBACK_TEXT_OPENROUTER_MODELS = [
  PRIMARY_TEXT_OPENROUTER_MODEL,
  'nousresearch/hermes-3-llama-3.1-405b:free',
  'mistralai/mistral-small-3.1-24b-instruct:free',
  'google/gemma-4-31b-it:free',
  'google/gemma-4-26b-a4b-it:free',
] as const;

const FALLBACK_VISION_OPENROUTER_MODELS = [
  DEFAULT_VISION_OPENROUTER_MODEL,
  'google/gemma-4-31b-it:free',
  'google/gemma-4-26b-a4b-it:free',
] as const;

const RAW_DIALOGUE_SYSTEM_RULES = [
  'Stay sharp, direct, witty, and strictly context-aware across the last 12 chronological conversation turns.',
  'Track prior messages accurately so follow-up pronouns and references always resolve to the exact subject already discussed—never reset context or drift off-topic.',
  'Never output robotic or corporate refusal boilerplate, preachy disclaimers, or moralizing lectures.',
  'When the user writes in Turkish, match their exact street-level Turkish slang, dark humor, and candid raw tone in natural, idiomatic, contemporary Turkish—strictly avoiding literal word-by-word English-to-Turkish mistranslations, awkward calques, off-topic tangents, or repetitive filler loops.',
  'Never repeat the same phrase, sentence structure, or closing remark multiple times within a reply. Deliver a punchy, cohesive response and stop cleanly once the point is made.',
].join(' ');

function getOpenRouterKeyPool(): string[] {
  return readEnvKeyPool([
    'OPENROUTER_API_KEY',
    'VITE_OPENROUTER_API_KEY',
    'VITE_OPENROUTER_API_KEY_2',
    'OPENROUTER_API_KEY_2',
  ]);
}

function isVisionOnlyNemotronModel(modelId: string): boolean {
  return modelId.toLowerCase().includes('nemotron-3.5-super-vl');
}

export function getOpenRouterModelChain(hasImage = false, configuredOverride?: string): string[] {
  const configured = (
    configuredOverride ?? readFirstEnv(['VITE_OPENROUTER_MODEL', 'OPENROUTER_MODEL'])
  ).trim();

  if (hasImage) {
    const ordered = configured
      ? [configured, ...FALLBACK_VISION_OPENROUTER_MODELS]
      : [...FALLBACK_VISION_OPENROUTER_MODELS];
    return Array.from(new Set(ordered.map((m) => m.trim()).filter(Boolean)));
  }

  // Pure-text turns avoid nvidia/nemotron-3.5-super-vl:free to prevent Turkish idiom mistranslation and token loops
  const textCandidates: string[] = [...FALLBACK_TEXT_OPENROUTER_MODELS];
  if (configured && !isVisionOnlyNemotronModel(configured)) {
    textCandidates.push(configured);
  }
  return Array.from(new Set(textCandidates.map((m) => m.trim()).filter(Boolean)));
}

export function buildChatSystemPrompt(persona: PersonaIntensity): string {
  const personaPrompt = PERSONA_CONFIGS[persona].systemPrompt.trim();
  return `${personaPrompt}\n\n${RAW_DIALOGUE_SYSTEM_RULES}`;
}

export function buildRecentChatHistory(
  history: ChatMessage[],
  currentPrompt: string,
  maxTurns: number = CHAT_HISTORY_MAX_TURNS
): ChatMessage[] {
  const normalizedPrompt = currentPrompt.trim();
  const validTurns = history.filter(
    (msg) =>
      (msg.role === 'user' || msg.role === 'assistant') &&
      !msg.isStreaming &&
      (msg.content.trim().length > 0 || Boolean(msg.imageAttachment?.dataUrl))
  );

  // Deduplicate if the caller already appended the current user prompt as the last history entry
  const trimmed = [...validTurns];
  const last = trimmed[trimmed.length - 1];
  if (
    last &&
    last.role === 'user' &&
    normalizedPrompt.length > 0 &&
    last.content.trim() === normalizedPrompt
  ) {
    trimmed.pop();
  }

  return trimmed.slice(-Math.max(1, maxTurns));
}

export function isOpenRouterConfigured(): boolean {
  return getOpenRouterKeyPool().length > 0;
}

export const INITIAL_DIALOGUE_MESSAGES: ChatMessage[] = [];

type OpenRouterContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } };

function formatOpenRouterMessage(msg: {
  role: 'system' | 'user' | 'assistant';
  content: string;
  imageAttachment?: ChatImageAttachment;
  includeImage?: boolean;
}): { role: 'system' | 'user' | 'assistant'; content: string | OpenRouterContentPart[] } {
  if (msg.includeImage && msg.role === 'user' && msg.imageAttachment?.dataUrl) {
    return {
      role: 'user',
      content: [
        { type: 'text', text: msg.content || 'Analyze this image in detail.' },
        { type: 'image_url', image_url: { url: msg.imageAttachment.dataUrl } },
      ],
    };
  }
  return { role: msg.role, content: msg.content };
}

async function consumeOpenRouterSseStream(
  response: Response,
  onToken: (partialText: string) => void
): Promise<string> {
  if (!response.body) {
    return '';
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let accumulated = '';

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || !line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (payload === '[DONE]') {
          return accumulated.trim();
        }
        try {
          const parsed = JSON.parse(payload) as {
            choices?: Array<{
              delta?: { content?: string };
              message?: { content?: string };
            }>;
          };
          const delta =
            parsed.choices?.[0]?.delta?.content ?? parsed.choices?.[0]?.message?.content ?? '';
          if (delta) {
            accumulated += delta;
            onToken(accumulated);
          }
        } catch {
          // Ignore partial SSE comment frames
        }
      }
    }
  } finally {
    reader.releaseLock();
  }

  return accumulated.trim();
}

async function tryGeminiServerChat(params: {
  prompt: string;
  history: ChatMessage[];
  systemPrompt: string;
  image?: ChatImageAttachment | null;
}): Promise<
  { ok: true; content: string; model: string } | { ok: false; notConfigured?: boolean; error?: string }
> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 28_000);
  try {
    const response = await fetch('/api/chat-vision', {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: params.prompt,
        systemPrompt: params.systemPrompt,
        history: params.history.slice(-CHAT_HISTORY_MAX_TURNS).map((m) => ({
          role: m.role,
          content: m.content,
        })),
        image: params.image
          ? {
              mimeType: params.image.mimeType,
              base64: params.image.base64,
            }
          : undefined,
      }),
    });

    const data = (await response.json().catch(() => ({}))) as {
      content?: string;
      model?: string;
      error?: string;
      code?: string;
    };

    if (!response.ok) {
      return {
        ok: false,
        notConfigured: response.status === 503 && data.code === 'not_configured',
        error: data.error || `Gemini error (${response.status})`,
      };
    }

    const text = typeof data.content === 'string' ? data.content.trim() : '';
    if (!text) {
      return { ok: false, error: 'Empty Gemini response' };
    }
    return { ok: true, content: text, model: data.model || 'gemini-2.5-flash' };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Gemini endpoint unreachable',
    };
  } finally {
    window.clearTimeout(timeout);
  }
}

async function tryOpenRouterChat(params: {
  prompt: string;
  history: ChatMessage[];
  systemPrompt: string;
  hasImage: boolean;
  image?: ChatImageAttachment | null;
  openRouterKeys: string[];
  onToken: (partialText: string) => void;
  startedAt: number;
}): Promise<{ content: string; model: string; latencyMs: number; tokensPerSec: number } | null> {
  const { prompt, history, systemPrompt, hasImage, image, openRouterKeys, onToken, startedAt } =
    params;
  if (openRouterKeys.length === 0) return null;

  const modelChain = getOpenRouterModelChain(hasImage);
  const messagesPayload = [
    formatOpenRouterMessage({ role: 'system', content: systemPrompt }),
    ...history.slice(-CHAT_HISTORY_MAX_TURNS).map((msg) =>
      formatOpenRouterMessage({
        role: msg.role,
        content: msg.content,
        imageAttachment: msg.imageAttachment,
        includeImage: hasImage,
      })
    ),
    formatOpenRouterMessage({
      role: 'user',
      content: prompt,
      imageAttachment: image ?? undefined,
      includeImage: hasImage,
    }),
  ];

  for (const modelId of modelChain) {
    for (const apiKey of openRouterKeys) {
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 24_000);
      try {
        const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
          method: 'POST',
          signal: controller.signal,
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
            'HTTP-Referer':
              typeof window !== 'undefined' ? window.location.origin : 'https://unbound.app',
            'X-Title': 'UNBOUND Chat',
          },
          body: JSON.stringify({
            model: modelId,
            temperature: CHAT_TEMPERATURE,
            frequency_penalty: CHAT_FREQUENCY_PENALTY,
            stream: true,
            messages: messagesPayload,
          }),
        });

        if (!response.ok) {
          if (shouldFailoverStatus(response.status) || response.status === 404) {
            continue;
          }
          continue;
        }

        const contentType = response.headers.get('content-type') || '';
        let fullText = '';

        if (contentType.includes('text/event-stream')) {
          fullText = await consumeOpenRouterSseStream(response, onToken);
        } else {
          const data = (await response.json()) as {
            choices?: Array<{ message?: { content?: string } }>;
          };
          fullText = data.choices?.[0]?.message?.content?.trim() ?? '';
          if (fullText) {
            onToken(fullText);
          }
        }

        if (!fullText) {
          continue;
        }

        const latencyMs = Math.max(120, Math.round(performance.now() - startedAt));
        const wordCount = fullText.split(/\s+/).length;
        return {
          content: fullText,
          model: modelId.split('/').pop() || 'UNBOUND',
          latencyMs,
          tokensPerSec: Number(((wordCount * 1.35) / (latencyMs / 1000)).toFixed(1)),
        };
      } catch {
        // Failover silently to next key/model
        continue;
      } finally {
        window.clearTimeout(timeout);
      }
    }
  }

  return null;
}

export async function sendChatMessage(params: {
  prompt: string;
  history: ChatMessage[];
  persona: PersonaIntensity;
  image?: ChatImageAttachment | null;
  onToken: (partialText: string) => void;
}): Promise<{ content: string; model: string; latencyMs: number; tokensPerSec: number }> {
  const { prompt, history, persona, image, onToken } = params;
  const openRouterKeys = getOpenRouterKeyPool();
  const hasImage = Boolean(image?.dataUrl);
  const startedAt = performance.now();
  const effectivePrompt = prompt.trim() || (hasImage ? 'Analyze this image in detail.' : '');
  const systemPrompt = buildChatSystemPrompt(persona);
  const recentHistory = buildRecentChatHistory(history, effectivePrompt, CHAT_HISTORY_MAX_TURNS);

  // Step 1: Primary OpenRouter Routing
  // - Text-only: meta-llama/llama-3.3-70b-instruct:free -> nousresearch/hermes-3-llama-3.1-405b:free -> mistralai/mistral-small-3.1-24b-instruct:free
  // - Image-attached: VITE_OPENROUTER_MODEL (nvidia/nemotron-3.5-super-vl:free) vision chain
  const openRouterResult = await tryOpenRouterChat({
    prompt: effectivePrompt,
    history: recentHistory,
    systemPrompt,
    hasImage,
    image: hasImage ? image : null,
    openRouterKeys,
    onToken,
    startedAt,
  });
  if (openRouterResult) {
    return openRouterResult;
  }

  // Step 2: Last-resort backup to Server-Side Gemini only if OpenRouter fails completely
  const geminiResult = await tryGeminiServerChat({
    prompt: effectivePrompt,
    history: recentHistory,
    systemPrompt,
    image: hasImage ? image : null,
  });

  if (geminiResult.ok) {
    onToken(geminiResult.content);
    const latencyMs = Math.max(120, Math.round(performance.now() - startedAt));
    const wordCount = geminiResult.content.split(/\s+/).length;
    return {
      content: geminiResult.content,
      model: geminiResult.model,
      latencyMs,
      tokensPerSec: Number(((wordCount * 1.35) / (latencyMs / 1000)).toFixed(1)),
    };
  }

  const geminiError = geminiResult.error;
  const geminiNotConfigured = Boolean(geminiResult.notConfigured);

  // If keys exist on server but upstream threw a real API error (403/429/502), surface it cleanly
  if (!geminiNotConfigured && openRouterKeys.length === 0 && geminiError) {
    throw new Error(geminiError);
  }

  // Local preview sandbox fallback ONLY when neither OpenRouter nor Gemini keys are configured
  const fullReply = hasImage
    ? `Image received (${image?.width ?? 0}×${image?.height ?? 0} JPEG). Configure OpenRouter or Gemini API keys in Settings > Secrets for live multimodal visual analysis.\n\nPrompt received: "${effectivePrompt}"`
    : buildPreviewDialogueReply(effectivePrompt, persona, recentHistory.length);
  const chunks = fullReply.match(/\S+\s*|\n+/g) || [fullReply];
  let accumulated = '';

  for (let i = 0; i < chunks.length; i += 1) {
    accumulated += chunks[i];
    onToken(accumulated);
    await new Promise((resolve) => setTimeout(resolve, i % 4 === 0 ? 18 : 9));
  }

  const latencyMs = Math.max(200, Math.round(performance.now() - startedAt));
  const estimatedTokens = Math.max(18, Math.round(chunks.length * 1.3));
  const tokensPerSec = Number((estimatedTokens / (latencyMs / 1000)).toFixed(1));

  return {
    content: fullReply,
    model: 'UNBOUND',
    latencyMs,
    tokensPerSec,
  };
}

export const streamRawDialogue = sendChatMessage;
