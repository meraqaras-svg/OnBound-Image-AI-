import { cleanEnvValue } from './studioLogic';

const FAILOVER_HTTP_STATUSES = new Set([401, 402, 403, 404, 408, 410, 429, 500, 502, 503, 504]);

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

export function shouldFailoverStatus(status: number): boolean {
  return FAILOVER_HTTP_STATUSES.has(status) || status >= 500;
}
