import { shouldFailoverStatus } from '../utils/keyPool';
import { smartEnhanceImagePrompt } from '../utils/promptQuality';
import { readEnvKeyPool, readFirstEnv } from '../lib/env';

function getOpenRouterKeyPool(): string[] {
  return readEnvKeyPool([
    'OPENROUTER_API_KEY',
    'VITE_OPENROUTER_API_KEY',
    'VITE_OPENROUTER_API_KEY_2',
    'OPENROUTER_API_KEY_2',
  ]);
}

function getOpenRouterModel(): string {
  return (
    readFirstEnv(['VITE_OPENROUTER_MODEL', 'OPENROUTER_MODEL']) ||
    'nvidia/nemotron-3.5-super-vl:free'
  );
}

export async function enhanceVisualPrompt(rawPrompt: string): Promise<{
  finalPrompt: string;
  wasEnhanced: boolean;
}> {
  const trimmed = rawPrompt.trim();
  if (!trimmed) {
    return { finalPrompt: '', wasEnhanced: false };
  }

  const keys = getOpenRouterKeyPool();
  if (keys.length === 0) {
    return {
      finalPrompt: smartEnhanceImagePrompt(trimmed),
      wasEnhanced: true,
    };
  }

  for (const apiKey of keys) {
    try {
      const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer':
            typeof window !== 'undefined' ? window.location.origin : 'https://onbound.app',
          'X-Title': 'ONBOUND Prompt Enhancer',
        },
        body: JSON.stringify({
          model: getOpenRouterModel(),
          temperature: 0.6,
          max_tokens: 220,
          messages: [
            {
              role: 'system',
              content:
                'You are a visual prompt engineer for high-resolution FLUX.1 image generation. Silently fix typos and spacing, translate any non-English input (such as Turkish) into English, and expand brief concepts into a razor-sharp, richly detailed English prompt specifying subject, lighting, lens, framing, texture, and atmosphere. Output ONLY the final English prompt text with zero commentary or quotes.',
            },
            {
              role: 'user',
              content: trimmed,
            },
          ],
        }),
      });

      if (!response.ok) {
        if (shouldFailoverStatus(response.status)) continue;
        continue;
      }

      const data = (await response.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const enhanced = data.choices?.[0]?.message?.content?.trim().replace(/^["']|["']$/g, '');
      if (enhanced && enhanced.length >= 6) {
        return { finalPrompt: smartEnhanceImagePrompt(enhanced), wasEnhanced: true };
      }
    } catch {
      continue;
    }
  }

  return {
    finalPrompt: smartEnhanceImagePrompt(trimmed),
    wasEnhanced: true,
  };
}
