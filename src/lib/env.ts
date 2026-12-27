import { cleanEnvValue } from '../utils/studioLogic';
import { mergeApiKeyPool } from '../utils/keyPool';

declare const __ONBOUND_ENV__: Record<string, string> | undefined;

export interface ClientEnvSources {
  metaEnv?: Record<string, unknown>;
  definedEnv?: Record<string, unknown>;
}

function getRuntimeEnvSources(): ClientEnvSources {
  const metaEnv =
    typeof import.meta !== 'undefined' && import.meta && 'env' in import.meta
      ? ((import.meta as { env?: Record<string, unknown> }).env ?? {})
      : {};
  const definedEnv =
    typeof __ONBOUND_ENV__ !== 'undefined' && __ONBOUND_ENV__ ? __ONBOUND_ENV__ : {};

  return { metaEnv, definedEnv };
}

/**
 * Safely reads a single client environment variable without touching Node's `process.env`.
 * Checks Vite's `import.meta.env` first, then the compile-time `__ONBOUND_ENV__` fallback map.
 */
export function readEnv(key: string, sources: ClientEnvSources = getRuntimeEnvSources()): string {
  const fromMeta = cleanEnvValue(sources.metaEnv?.[key]);
  if (fromMeta) return fromMeta;
  return cleanEnvValue(sources.definedEnv?.[key]);
}

/**
 * Returns the first non-empty sanitized environment value from an ordered list of candidate keys.
 */
export function readFirstEnv(
  keys: readonly string[],
  sources: ClientEnvSources = getRuntimeEnvSources()
): string {
  for (const key of keys) {
    const value = readEnv(key, sources);
    if (value) return value;
  }
  return '';
}

/**
 * Collects and deduplicates comma-separated API keys across an ordered list of environment keys.
 */
export function readEnvKeyPool(
  keys: readonly string[],
  sources: ClientEnvSources = getRuntimeEnvSources()
): string[] {
  const rawValues: unknown[] = [];
  for (const key of keys) {
    if (sources.metaEnv && key in sources.metaEnv) {
      rawValues.push(sources.metaEnv[key]);
    }
    if (sources.definedEnv && key in sources.definedEnv) {
      rawValues.push(sources.definedEnv[key]);
    }
  }
  return mergeApiKeyPool(rawValues);
}
