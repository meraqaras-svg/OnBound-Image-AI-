import type {
  AdminUserRecord,
  DailyUsage,
  GeneratedArtwork,
  QualityTier,
  UserQuotaProfile,
} from '../types/studio';
import {
  createEmptyDailyUsage,
  getInitials,
  getTodayDateKey,
  normalizeDailyUsage,
  normalizeTier,
} from './studioLogic';

export interface FirestoreRestValue {
  stringValue?: string;
  integerValue?: string;
  doubleValue?: number;
  booleanValue?: boolean;
  timestampValue?: string;
  nullValue?: null;
  mapValue?: {
    fields?: Record<string, FirestoreRestValue>;
  };
}

export interface FirestoreRestDocument {
  name?: string;
  fields?: Record<string, FirestoreRestValue>;
  createTime?: string;
  updateTime?: string;
}

export function buildFirestoreDocumentUrl(
  projectId: string,
  databaseId: string,
  documentPath: string
): string {
  const dbName = databaseId.trim() || '(default)';
  const cleanPath = documentPath.replace(/^\/+/, '');
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(dbName)}/documents/${cleanPath}`;
}

export function readRestString(
  fields: Record<string, FirestoreRestValue> | undefined,
  key: string,
  fallback = ''
): string {
  const val = fields?.[key];
  if (val && typeof val.stringValue === 'string') return val.stringValue;
  return fallback;
}

export function readRestNumber(
  fields: Record<string, FirestoreRestValue> | undefined,
  key: string,
  fallback: number
): number {
  const val = fields?.[key];
  if (!val) return fallback;
  if (typeof val.integerValue === 'string') {
    const parsed = Number.parseInt(val.integerValue, 10);
    if (Number.isFinite(parsed)) return parsed;
  }
  if (typeof val.doubleValue === 'number' && Number.isFinite(val.doubleValue)) {
    return val.doubleValue;
  }
  return fallback;
}

export function readRestBoolean(
  fields: Record<string, FirestoreRestValue> | undefined,
  key: string,
  fallback: boolean
): boolean {
  const val = fields?.[key];
  if (val && typeof val.booleanValue === 'boolean') return val.booleanValue;
  return fallback;
}

export function readRestTimestampMs(
  fields: Record<string, FirestoreRestValue> | undefined,
  key: string,
  fallbackMs: number
): number {
  const val = fields?.[key];
  if (val && typeof val.timestampValue === 'string') {
    const ms = Date.parse(val.timestampValue);
    if (Number.isFinite(ms)) return ms;
  }
  return fallbackMs;
}

export function encodeDailyUsageRestValue(usage: DailyUsage): FirestoreRestValue {
  return {
    mapValue: {
      fields: {
        date: { stringValue: usage.date },
        highImg: { integerValue: String(usage.highImg) },
        midImg: { integerValue: String(usage.midImg) },
        lowImg: { integerValue: String(usage.lowImg) },
        rawImg: { integerValue: String(usage.rawImg) },
        chatMsgs: { integerValue: String(usage.chatMsgs) },
      },
    },
  };
}

export function readRestDailyUsage(
  fields: Record<string, FirestoreRestValue> | undefined,
  nowMs: number = Date.now()
): DailyUsage {
  const mapFields = fields?.dailyUsage?.mapValue?.fields;
  if (!mapFields) {
    return createEmptyDailyUsage(getTodayDateKey(nowMs));
  }
  return normalizeDailyUsage(
    {
      date: readRestString(mapFields, 'date', ''),
      highImg: readRestNumber(mapFields, 'highImg', 0),
      midImg: readRestNumber(mapFields, 'midImg', 0),
      lowImg: readRestNumber(mapFields, 'lowImg', 0),
      rawImg: readRestNumber(mapFields, 'rawImg', 0),
      chatMsgs: readRestNumber(mapFields, 'chatMsgs', 0),
    },
    nowMs
  );
}

export function encodeInitialProfileRestFields(
  email: string,
  displayName: string,
  nowIso: string
): Record<string, FirestoreRestValue> {
  const today = nowIso.slice(0, 10);
  return {
    email: { stringValue: email },
    displayName: { stringValue: displayName },
    tier: { stringValue: 'low' },
    isAdmin: { booleanValue: false },
    isSuperAdmin: { booleanValue: false },
    dailyUsage: encodeDailyUsageRestValue(createEmptyDailyUsage(today)),
    createdAt: { timestampValue: nowIso },
  };
}

export function parseProfileFromRestDoc(
  doc: FirestoreRestDocument,
  userInfo: {
    uid: string;
    email: string;
    displayName: string;
    provider: 'google' | 'password';
  },
  nowMs: number = Date.now()
): UserQuotaProfile {
  const fields = doc.fields;
  const resolvedName = readRestString(fields, 'displayName', userInfo.displayName) || userInfo.displayName;
  const isAdmin = readRestBoolean(fields, 'isAdmin', false);
  const isSuperAdmin = readRestBoolean(fields, 'isSuperAdmin', false);
  const rawTier = readRestString(fields, 'tier', isAdmin || isSuperAdmin ? 'unlimited' : 'low');

  return {
    uid: userInfo.uid,
    email: readRestString(fields, 'email', userInfo.email),
    displayName: resolvedName,
    avatarInitials: getInitials(resolvedName),
    provider: userInfo.provider,
    tier: normalizeTier(rawTier),
    isAdmin,
    isSuperAdmin,
    dailyUsage: readRestDailyUsage(fields, nowMs),
    createdAtMs: readRestTimestampMs(fields, 'createdAt', nowMs),
    firestoreSynced: true,
  };
}

export function parseAdminUserFromRestDoc(
  doc: FirestoreRestDocument,
  nowMs: number = Date.now()
): AdminUserRecord {
  const fields = doc.fields;
  const uid = doc.name ? doc.name.split('/').pop() || 'unknown' : 'unknown';
  const email = readRestString(fields, 'email', '');
  const displayName =
    readRestString(fields, 'displayName', '') || email.split('@')[0] || 'Operator';
  const isAdmin = readRestBoolean(fields, 'isAdmin', false);
  const isSuperAdmin = readRestBoolean(fields, 'isSuperAdmin', false);
  const tier = normalizeTier(
    readRestString(fields, 'tier', isAdmin || isSuperAdmin ? 'unlimited' : 'low')
  );

  return {
    uid,
    email,
    displayName,
    tier,
    isAdmin,
    isSuperAdmin,
    dailyUsage: readRestDailyUsage(fields, nowMs),
  };
}

export function encodeArtworkToRestFields(
  artwork: GeneratedArtwork,
  safeImageUrl: string,
  nowIso: string
): Record<string, FirestoreRestValue> {
  const fields: Record<string, FirestoreRestValue> = {
    prompt: { stringValue: artwork.prompt.slice(0, 2000) },
    imageUrl: { stringValue: safeImageUrl },
    aspectRatio: { stringValue: artwork.aspectRatio },
    width: { integerValue: String(Math.round(artwork.width)) },
    height: { integerValue: String(Math.round(artwork.height)) },
    engine: { stringValue: artwork.engine },
    qualityTier: { stringValue: artwork.qualityTier },
    model: { stringValue: artwork.model },
    safetyOff: { booleanValue: artwork.safetyOff },
    seed: { integerValue: String(Math.round(artwork.seed)) },
    latencyMs: { integerValue: String(Math.round(artwork.latencyMs)) },
    source: { stringValue: artwork.source },
    createdAt: { timestampValue: nowIso },
  };
  if (artwork.enhancedPrompt) {
    fields.enhancedPrompt = { stringValue: artwork.enhancedPrompt.slice(0, 2500) };
  }
  if (artwork.styleSubMode) {
    fields.styleSubMode = { stringValue: artwork.styleSubMode };
  }
  return fields;
}

export function parseArtworkFromRestDoc(
  doc: FirestoreRestDocument,
  fallbackNowMs: number = Date.now()
): GeneratedArtwork {
  const fields = doc.fields;
  const docId = doc.name ? doc.name.split('/').pop() || `gen-${fallbackNowMs}` : `gen-${fallbackNowMs}`;
  const ratioRaw = readRestString(fields, 'aspectRatio', '16:9');
  const aspectRatio = ratioRaw === '1:1' || ratioRaw === '9:16' ? ratioRaw : '16:9';
  const engineRaw = readRestString(fields, 'engine', 'standard_hf');
  const sourceRaw = readRestString(fields, 'source', 'preview');
  const qualityRaw = readRestString(fields, 'qualityTier', 'mid');
  const qualityTier: QualityTier =
    qualityRaw === 'high' || qualityRaw === 'low' ? qualityRaw : 'mid';
  const createdAtMs = readRestTimestampMs(fields, 'createdAt', fallbackNowMs);
  const enhancedPrompt = readRestString(fields, 'enhancedPrompt', '');
  const styleSubModeRaw = readRestString(fields, 'styleSubMode', '');

  const parsedEngine =
    engineRaw === 'standard_hf' || engineRaw === 'anime' || engineRaw === 'ghost'
      ? engineRaw
      : 'standard_hf';

  const parsedStyleSubMode =
    styleSubModeRaw === 'general' ||
    styleSubModeRaw === 'typography' ||
    styleSubModeRaw === 'landscape' ||
    styleSubModeRaw === 'neon_lights' ||
    styleSubModeRaw === 'cinematic_noir' ||
    styleSubModeRaw === 'dark_editorial' ||
    styleSubModeRaw === '3d_render' ||
    styleSubModeRaw === 'retro_analog'
      ? styleSubModeRaw
      : undefined;

  return {
    id: docId,
    prompt: readRestString(fields, 'prompt', ''),
    enhancedPrompt: enhancedPrompt || undefined,
    imageUrl: readRestString(fields, 'imageUrl', ''),
    aspectRatio,
    width: readRestNumber(fields, 'width', 1024),
    height: readRestNumber(fields, 'height', 1024),
    engine: parsedEngine,
    styleSubMode: parsedStyleSubMode,
    isGhost: parsedEngine === 'ghost',
    qualityTier,
    model: readRestString(fields, 'model', 'FLUX.1-DEV'),
    safetyOff: readRestBoolean(fields, 'safetyOff', true),
    seed: readRestNumber(fields, 'seed', 100001),
    latencyMs: readRestNumber(fields, 'latencyMs', 1200),
    createdAt: new Date(createdAtMs).toISOString(),
    source:
      sourceRaw === 'nvidia' ||
      sourceRaw === 'runware' ||
      sourceRaw === 'modelslab' ||
      sourceRaw === 'cloudflare' ||
      sourceRaw === 'pollinations' ||
      sourceRaw === 'fal' ||
      sourceRaw === 'hf'
        ? sourceRaw
        : 'preview',
  };
}

export type RestErrorClassification =
  | 'document_not_found'
  | 'database_not_found'
  | 'permission_denied'
  | 'api_disabled'
  | 'offline_or_network';

export function classifyFirestoreRestError(status: number, bodyText: string): RestErrorClassification {
  const lower = bodyText.toLowerCase();
  if (status === 403) {
    if (
      lower.includes('has not been used') ||
      lower.includes('is disabled') ||
      lower.includes('firestore.googleapis.com')
    ) {
      return 'api_disabled';
    }
    return 'permission_denied';
  }
  if (status === 404) {
    if (
      lower.includes('database') &&
      (lower.includes('does not exist') || lower.includes('not found'))
    ) {
      return 'database_not_found';
    }
    if (lower.includes('project') && lower.includes('does not exist')) {
      return 'database_not_found';
    }
    return 'document_not_found';
  }
  return 'offline_or_network';
}
