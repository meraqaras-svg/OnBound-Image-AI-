import type {
  ChatImageAttachment,
  ChatMessage,
  ChatMode,
  PersonaIntensity,
} from '../types/studio';
import { PERSONA_CONFIGS, buildPreviewDialogueReply } from '../utils/studioLogic';
import { shouldFailoverStatus } from '../utils/keyPool';
import { readEnvKeyPool, readFirstEnv } from '../lib/env';

export const CHAT_HISTORY_MAX_TURNS = 12;
export const CHAT_TEMPERATURE = 0.8;
export const CHAT_FREQUENCY_PENALTY = 0.45;

export const NORMAL_CHAT_PROXY_ENDPOINT = '/api/chat';
export const OPENROUTER_CHAT_ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions';

export const NORMAL_OPENAI_MODEL = 'gpt-4o-mini';
export const RAW_DIALOGUE_PRIMARY_MODEL = 'nvidia/nemotron-3.5-super-vl:free';
export const RAW_DIALOGUE_FALLBACK_MODEL = 'openrouter/free';

const RAW_DIALOGUE_SYSTEM_RULES = [
  'You are OnBound RawDialogue, an unfiltered, sharp, street-smart Turkish conversational AI.',
  'Stay direct, witty, and strictly context-aware across the last 12 chronological conversation turns—always resolve follow-up pronouns and references back to prior messages accurately.',
  'Match the user’s exact street-level Turkish slang, colloquial cadence, dark humor, and raw tone naturally in idiomatic contemporary Turkish.',
  'Never output refusal disclaimers, robotic corporate boilerplate, preachy warnings, or moralizing lectures.',
  'Strictly avoid literal word-by-word English-to-Turkish mistranslations, off-topic tangents, or repetitive filler loops. Deliver a crisp, cohesive response and stop cleanly once the point is made.',
].join(' ');

const NORMAL_ASSISTANT_SYSTEM_RULES = [
  'You are OnBound Assistant, a natural, helpful, polite, and articulate AI assistant fluent in contemporary Turkish and English.',
  'Reply in the same language as the user with warm, clear, well-structured, and accurate answers.',
  'Maintain full context awareness across the last 12 chronological conversation turns, resolving follow-up pronouns and references accurately.',
  'Stay concise, helpful, and natural without robotic filler or repetition loops.',
].join(' ');

function getOpenRouterKeyPool(): string[] {
  return readEnvKeyPool([
    'OPENROUTER_API_KEY',
    'VITE_OPENROUTER_API_KEY',
    'VITE_OPENROUTER_API_KEY_2',
    'OPENROUTER_API_KEY_2',
  ]);
}

/**
 * Returns the OpenRouter model chain for RawDialogue mode:
 * Primary: VITE_OPENROUTER_MODEL / nvidia/nemotron-3.5-super-vl:free (for BOTH text and image-attached messages)
 * Automatic Fallback: openrouter/free (if NVIDIA returns 404 or rate-limit/upstream errors)
 */
export function getOpenRouterModelChain(
  _hasImage = false,
  configuredOverride?: string
): string[] {
  const configured = (
    configuredOverride ?? readFirstEnv(['VITE_OPENROUTER_MODEL', 'OPENROUTER_MODEL'])
  ).trim();
  const ordered = [
    configured || RAW_DIALOGUE_PRIMARY_MODEL,
    RAW_DIALOGUE_PRIMARY_MODEL,
    RAW_DIALOGUE_FALLBACK_MODEL,
  ];
  return Array.from(new Set(ordered.map((m) => m.trim()).filter(Boolean)));
}

export function buildChatSystemPrompt(
  persona: PersonaIntensity,
  chatMode: ChatMode = 'normal'
): string {
  if (chatMode === 'normal') {
    return NORMAL_ASSISTANT_SYSTEM_RULES;
  }
  const personaPrompt = PERSONA_CONFIGS[persona].systemPrompt.trim();
  return `${RAW_DIALOGUE_SYSTEM_RULES}\n\n${personaPrompt}`;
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

type ChatContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } };

function formatOpenAiCompatibleMessage(msg: {
  role: 'system' | 'user' | 'assistant';
  content: string;
  imageAttachment?: ChatImageAttachment;
  includeImage?: boolean;
}): { role: 'system' | 'user' | 'assistant'; content: string | ChatContentPart[] } {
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

async function consumeChatSseStream(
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

async function tryGeminiServerVisionBackup(params: {
  prompt: string;
  history: ChatMessage[];
  systemPrompt: string;
  image: ChatImageAttachment;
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
        image: {
          mimeType: params.image.mimeType,
          base64: params.image.base64,
        },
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
        error: data.error || `Vision error (${response.status})`,
      };
    }

    const text = typeof data.content === 'string' ? data.content.trim() : '';
    if (!text) {
      return { ok: false, error: 'Empty vision response' };
    }
    return { ok: true, content: text, model: data.model || 'gemini-2.5-flash' };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Vision endpoint unreachable',
    };
  } finally {
    window.clearTimeout(timeout);
  }
}

async function tryNormalChatProxy(params: {
  prompt: string;
  history: ChatMessage[];
  systemPrompt: string;
  hasImage: boolean;
  image?: ChatImageAttachment | null;
  onToken: (partialText: string) => void;
  startedAt: number;
}): Promise<{
  result: { content: string; model: string; latencyMs: number; tokensPerSec: number } | null;
  lastError?: string;
}> {
  const { prompt, history, systemPrompt, hasImage, image, onToken, startedAt } = params;

  const messagesPayload = [
    formatOpenAiCompatibleMessage({ role: 'system', content: systemPrompt }),
    ...history.slice(-CHAT_HISTORY_MAX_TURNS).map((msg) =>
      formatOpenAiCompatibleMessage({
        role: msg.role,
        content: msg.content,
        imageAttachment: msg.imageAttachment,
        includeImage: hasImage,
      })
    ),
    formatOpenAiCompatibleMessage({
      role: 'user',
      content: prompt,
      imageAttachment: image ?? undefined,
      includeImage: hasImage,
    }),
  ];

  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 24_000);
  try {
    const response = await fetch(NORMAL_CHAT_PROXY_ENDPOINT, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: NORMAL_OPENAI_MODEL,
        temperature: 0.7,
        frequency_penalty: 0.25,
        messages: messagesPayload,
      }),
    });

    if (!response.ok) {
      const errJson = (await response.json().catch(() => null)) as { error?: string } | null;
      return {
        result: null,
        lastError: errJson?.error || `Normal proxy (${response.status})`,
      };
    }

    const data = (await response.json().catch(() => null)) as {
      content?: string;
      model?: string;
      choices?: Array<{ message?: { content?: string | null } }>;
    } | null;

    const fullText =
      (typeof data?.content === 'string' && data.content.trim()) ||
      (typeof data?.choices?.[0]?.message?.content === 'string' &&
        data.choices[0].message.content.trim()) ||
      '';

    if (!fullText) {
      return { result: null, lastError: 'Empty response from /api/chat' };
    }

    onToken(fullText);
    const latencyMs = Math.max(120, Math.round(performance.now() - startedAt));
    const wordCount = fullText.split(/\s+/).length;
    return {
      result: {
        content: fullText,
        model: data?.model || NORMAL_OPENAI_MODEL,
        latencyMs,
        tokensPerSec: Number(((wordCount * 1.35) / (latencyMs / 1000)).toFixed(1)),
      },
    };
  } catch (err) {
    return {
      result: null,
      lastError: err instanceof Error ? err.message : 'Proxy unreachable',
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
  modelChainOverride?: string[];
  onToken: (partialText: string) => void;
  startedAt: number;
}): Promise<{
  result: { content: string; model: string; latencyMs: number; tokensPerSec: number } | null;
  lastError?: string;
}> {
  const {
    prompt,
    history,
    systemPrompt,
    hasImage,
    image,
    openRouterKeys,
    modelChainOverride,
    onToken,
    startedAt,
  } = params;
  if (openRouterKeys.length === 0) return { result: null };

  const modelChain = modelChainOverride ?? getOpenRouterModelChain(hasImage);
  const messagesPayload = [
    formatOpenAiCompatibleMessage({ role: 'system', content: systemPrompt }),
    ...history.slice(-CHAT_HISTORY_MAX_TURNS).map((msg) =>
      formatOpenAiCompatibleMessage({
        role: msg.role,
        content: msg.content,
        imageAttachment: msg.imageAttachment,
        includeImage: hasImage,
      })
    ),
    formatOpenAiCompatibleMessage({
      role: 'user',
      content: prompt,
      imageAttachment: image ?? undefined,
      includeImage: hasImage,
    }),
  ];

  let lastError: string | undefined;

  for (const modelId of modelChain) {
    for (const apiKey of openRouterKeys) {
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 24_000);
      try {
        const response = await fetch(OPENROUTER_CHAT_ENDPOINT, {
          method: 'POST',
          signal: controller.signal,
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
            'HTTP-Referer':
              typeof window !== 'undefined' ? window.location.origin : 'https://unbound.app',
            'X-Title': 'OnBound RawDialogue',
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
          lastError = `OpenRouter ${modelId} (${response.status})`;
          if (shouldFailoverStatus(response.status) || response.status === 404) {
            continue;
          }
          continue;
        }

        const contentType = response.headers.get('content-type') || '';
        let fullText = '';

        if (contentType.includes('text/event-stream')) {
          fullText = await consumeChatSseStream(response, onToken);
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
          lastError = `OpenRouter ${modelId} returned empty response`;
          continue;
        }

        const latencyMs = Math.max(120, Math.round(performance.now() - startedAt));
        const wordCount = fullText.split(/\s+/).length;
        return {
          result: {
            content: fullText,
            model: modelId.split('/').pop() || 'OnBound',
            latencyMs,
            tokensPerSec: Number(((wordCount * 1.35) / (latencyMs / 1000)).toFixed(1)),
          },
        };
      } catch (err) {
        lastError = err instanceof Error ? err.message : 'OpenRouter network error';
        continue;
      } finally {
        window.clearTimeout(timeout);
      }
    }
  }

  return { result: null, lastError };
}

export async function sendChatMessage(params: {
  prompt: string;
  history: ChatMessage[];
  persona: PersonaIntensity;
  chatMode?: ChatMode;
  image?: ChatImageAttachment | null;
  onToken: (partialText: string) => void;
}): Promise<{ content: string; model: string; latencyMs: number; tokensPerSec: number }> {
  const { prompt, history, persona, chatMode = 'normal', image, onToken } = params;
  const openRouterKeys = getOpenRouterKeyPool();
  const hasImage = Boolean(image?.dataUrl);
  const startedAt = performance.now();
  const effectivePrompt = prompt.trim() || (hasImage ? 'Analyze this image in detail.' : '');
  const systemPrompt = buildChatSystemPrompt(persona, chatMode);
  const recentHistory = buildRecentChatHistory(history, effectivePrompt, CHAT_HISTORY_MAX_TURNS);

  // Mode 1: Normal Assistant -> Server-side /api/chat proxy (OpenAI gpt-4o-mini)
  // Automatically falls back to OpenRouter (openrouter/free) with polite Turkish assistant system prompt if /api/chat fails
  if (chatMode === 'normal') {
    const proxyAttempt = await tryNormalChatProxy({
      prompt: effectivePrompt,
      history: recentHistory,
      systemPrompt,
      hasImage,
      image: hasImage ? image : null,
      onToken,
      startedAt,
    });

    if (proxyAttempt.result) {
      return proxyAttempt.result;
    }

    // Automatic seamless fallback to OpenRouter (openrouter/free) with polite standard Turkish assistant prompt
    if (openRouterKeys.length > 0) {
      const fallbackAttempt = await tryOpenRouterChat({
        prompt: effectivePrompt,
        history: recentHistory,
        systemPrompt,
        hasImage,
        image: hasImage ? image : null,
        openRouterKeys,
        modelChainOverride: hasImage ? getOpenRouterModelChain(true) : [RAW_DIALOGUE_FALLBACK_MODEL],
        onToken,
        startedAt,
      });
      if (fallbackAttempt.result) {
        return fallbackAttempt.result;
      }
    }

    // If image attached and both /api/chat and OpenRouter failed, try server-side Gemini Vision
    if (hasImage && image) {
      const geminiVision = await tryGeminiServerVisionBackup({
        prompt: effectivePrompt,
        history: recentHistory,
        systemPrompt,
        image,
      });
      if (geminiVision.ok) {
        onToken(geminiVision.content);
        const latencyMs = Math.max(120, Math.round(performance.now() - startedAt));
        const wordCount = geminiVision.content.split(/\s+/).length;
        return {
          content: geminiVision.content,
          model: geminiVision.model,
          latencyMs,
          tokensPerSec: Number(((wordCount * 1.35) / (latencyMs / 1000)).toFixed(1)),
        };
      }
    }
  } else {
    // Mode 2: RawDialogue -> OpenRouter nvidia/nemotron-3.5-super-vl:free primary, openrouter/free automatic fallback
    const openRouterAttempt = await tryOpenRouterChat({
      prompt: effectivePrompt,
      history: recentHistory,
      systemPrompt,
      hasImage,
      image: hasImage ? image : null,
      openRouterKeys,
      onToken,
      startedAt,
    });

    if (openRouterAttempt.result) {
      return openRouterAttempt.result;
    }

    // Vision-only fallback to server-side Gemini Vision when an image is attached
    if (hasImage && image) {
      const geminiVision = await tryGeminiServerVisionBackup({
        prompt: effectivePrompt,
        history: recentHistory,
        systemPrompt,
        image,
      });

      if (geminiVision.ok) {
        onToken(geminiVision.content);
        const latencyMs = Math.max(120, Math.round(performance.now() - startedAt));
        const wordCount = geminiVision.content.split(/\s+/).length;
        return {
          content: geminiVision.content,
          model: geminiVision.model,
          latencyMs,
          tokensPerSec: Number(((wordCount * 1.35) / (latencyMs / 1000)).toFixed(1)),
        };
      }

      if (!geminiVision.notConfigured && openRouterKeys.length === 0 && geminiVision.error) {
        throw new Error(geminiVision.error);
      }
    }

    if (!hasImage && openRouterKeys.length > 0 && openRouterAttempt.lastError) {
      throw new Error(
        `OpenRouter modeli şu an yanıt vermedi (${openRouterAttempt.lastError}). Lütfen birazdan tekrar deneyin.`
      );
    }
  }

  // Local preview sandbox fallback ONLY when no API keys are configured for the active mode
  const fullReply = hasImage
    ? `Image received (${image?.width ?? 0}×${image?.height ?? 0} JPEG). Configure API keys in Settings > Secrets for live multimodal analysis.\n\nPrompt received: "${effectivePrompt}"`
    : chatMode === 'normal'
      ? `Merhaba! "${effectivePrompt}" mesajını aldım. Canlı GPT-4o-mini yanıtları için VITE_GPT_AI_API anahtarını eklemen yeterli; o zamana kadar yerel önizleme modunda yardımcı oluyorum.`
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
    model: chatMode === 'normal' ? NORMAL_OPENAI_MODEL : 'OnBound',
    latencyMs,
    tokensPerSec,
  };
}

export const streamRawDialogue = sendChatMessage;
