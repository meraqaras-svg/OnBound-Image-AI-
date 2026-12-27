import type { ImageEngineMode } from '../types/studio';
import { shouldFailoverStatus } from '../utils/keyPool';
import {
  smartEnhanceImagePrompt,
  stripPhotorealisticKeywordsForAnime,
} from '../utils/promptQuality';
import { readEnvKeyPool, readFirstEnv } from '../lib/env';

function getOpenRouterKeyPool(): string[] {
  return readEnvKeyPool([
    'OPENROUTER_API_KEY',
    'VITE_OPENROUTER_API_KEY',
    'VITE_OPENROUTER_API_KEY_2',
    'OPENROUTER_API_KEY_2',
  ]);
}

function getEnhancerModelChain(): string[] {
  const configured = readFirstEnv(['VITE_OPENROUTER_MODEL', 'OPENROUTER_MODEL']).trim();
  const base = [
    'meta-llama/llama-3.3-70b-instruct:free',
    'google/gemma-4-31b-it:free',
    'google/gemma-4-26b-a4b-it:free',
  ];
  const ordered = configured ? [configured, ...base] : base;
  return Array.from(new Set(ordered.filter(Boolean)));
}

const PHOTO_ENHANCER_SYSTEM_PROMPT =
  'You are a visual prompt engineer for high-resolution FLUX.1 image generation. Silently fix typos and spacing, translate any non-English input (such as Turkish) into English, and expand brief concepts into a razor-sharp, richly detailed English prompt specifying subject, lighting, lens, framing, texture, and atmosphere. Output ONLY the final English prompt text with zero commentary or quotes.';

const ANIME_ENHANCER_SYSTEM_PROMPT =
  'You are a 2D anime illustration prompt engineer for Pony Diffusion V6 XL and Animagine XL. Silently fix typos and translate any non-English input (such as Turkish) into English. Expand brief concepts into a crisp, vibrant 2D anime illustration prompt specifying pose, expression, outfit, clean 2D lineart, cel shading, and anime background. Strictly NEVER include photorealistic or photography terms (never output "photorealistic", "realistic", "35mm lens", "DSLR", "skin texture", "pores", "bokeh", "camera", or "3D render"). Output ONLY the final English anime prompt text with zero commentary or quotes.';

export async function enhanceVisualPrompt(
  rawPrompt: string,
  engine: ImageEngineMode = 'standard_hf'
): Promise<{
  finalPrompt: string;
  wasEnhanced: boolean;
}> {
  const trimmed = rawPrompt.trim();
  if (!trimmed) {
    return { finalPrompt: '', wasEnhanced: false };
  }

  const isAnime = engine === 'anime';
  const finalize = (text: string): string => {
    const cleaned = isAnime ? stripPhotorealisticKeywordsForAnime(text) : text;
    return smartEnhanceImagePrompt(cleaned, engine);
  };

  const keys = getOpenRouterKeyPool();
  if (keys.length === 0) {
    return {
      finalPrompt: finalize(trimmed),
      wasEnhanced: true,
    };
  }

  const models = getEnhancerModelChain();
  const systemPrompt = isAnime ? ANIME_ENHANCER_SYSTEM_PROMPT : PHOTO_ENHANCER_SYSTEM_PROMPT;

  for (const model of models) {
    for (const apiKey of keys) {
      const controller = new AbortController();
      const timeout =
        typeof window !== 'undefined' ? window.setTimeout(() => controller.abort(), 7_000) : null;
      try {
        const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
          method: 'POST',
          signal: controller.signal,
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
            'HTTP-Referer':
              typeof window !== 'undefined' ? window.location.origin : 'https://onbound.app',
            'X-Title': 'ONBOUND Prompt Enhancer',
          },
          body: JSON.stringify({
            model,
            temperature: 0.6,
            max_tokens: 220,
            messages: [
              {
                role: 'system',
                content: systemPrompt,
              },
              {
                role: 'user',
                content: trimmed,
              },
            ],
          }),
        });

        if (!response.ok) {
          if (shouldFailoverStatus(response.status) || response.status === 404) continue;
          continue;
        }

        const data = (await response.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const enhanced = data.choices?.[0]?.message?.content?.trim().replace(/^["']|["']$/g, '');
        if (enhanced && enhanced.length >= 6) {
          return { finalPrompt: finalize(enhanced), wasEnhanced: true };
        }
      } catch {
        continue;
      } finally {
        if (timeout !== null) {
          window.clearTimeout(timeout);
        }
      }
    }
  }

  return {
    finalPrompt: finalize(trimmed),
    wasEnhanced: true,
  };
}
