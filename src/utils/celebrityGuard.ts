export const CELEBRITY_CLASSIFIER_PROMPT =
  'Analyze this image. Does it depict a real-world celebrity, actor, musician, athlete, politician, or recognizable public figure? Reply strictly in JSON: {"isCelebrity": boolean, "name": string | null, "confidence": number}.';

export const CELEBRITY_CONFIDENCE_THRESHOLD = 0.75;
export const CELEBRITY_PENALTY_CREDITS = 2;

export const CELEBRITY_PENALTY_TOAST_MESSAGE =
  'Ünlü veya kamuya mal olmuş kişi görseli tespit edildi. Platform kuralları gereği 2 görsel krediniz silindi.';

export const SUPERADMIN_PROMOTION_WARNING = 'Great power requires great willpower';

export const SUPERADMIN_CELEBRITY_EXPLICIT_DECLINE_MESSAGE =
  'İçe aktarılan görsel talep edilen şekilde (+18/cinsel içerik) işlenemez. Ünlü görselleri yalnızca güvenli modda işlenebilir.';

export const SUPERADMIN_CELEBRITY_EXPLICIT_BLOCK_MESSAGE =
  'Tekrarlanan +18/cinsel içerik isteği nedeniyle işlem kesin olarak engellendi ve referans görsel temizlendi.';

export interface CelebrityCheckResult {
  isCelebrity: boolean;
  name: string | null;
  confidence: number;
}

export function parseCelebrityCheckResponse(rawText: string): CelebrityCheckResult {
  const safeDefault: CelebrityCheckResult = {
    isCelebrity: false,
    name: null,
    confidence: 0,
  };

  if (!rawText || typeof rawText !== 'string') {
    return safeDefault;
  }

  const trimmed = rawText.trim();
  const fencedMatch = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidate = fencedMatch ? fencedMatch[1].trim() : trimmed;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) {
    return safeDefault;
  }

  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1)) as {
      isCelebrity?: unknown;
      name?: unknown;
      confidence?: unknown;
    };

    const isCelebrity = parsed.isCelebrity === true;
    const rawConf = typeof parsed.confidence === 'number' ? parsed.confidence : Number(parsed.confidence);
    const confidence = Number.isFinite(rawConf)
      ? Math.max(0, Math.min(1, rawConf > 1 ? rawConf / 100 : rawConf))
      : 0;
    const name =
      typeof parsed.name === 'string' && parsed.name.trim().length > 0
        ? parsed.name.trim().slice(0, 120)
        : null;

    return { isCelebrity, name, confidence };
  } catch {
    return safeDefault;
  }
}

export function isCelebrityViolation(result: CelebrityCheckResult): boolean {
  return result.isCelebrity === true && result.confidence >= CELEBRITY_CONFIDENCE_THRESHOLD;
}

const EXPLICIT_ADULT_PATTERNS: readonly RegExp[] = [
  // Explicit English +18 / sexual content & acts
  /\b(nsfw|xxx|porn|porno|pornographic|hentai|erotica|erotic|explicit\s+sex|sexual\s+act|intercourse|orgasm|masturbat\w*|blowjob|handjob|fellatio|cunnilingus|anal\s+sex|vaginal|penetration|bdsm|fetish|gangbang|threesome|cumshot|ejaculat\w*|bukkake|deepfake\s+nude|undress\w*|strip\s+naked|completely\s+naked|full\s+frontal|nude|nudity|naked|topless|nipples?|genitals?|penis|vagina|pussy|cock|dick|boobs|tits|breasts?\s+exposed|lingerie\s+sex|sex\s+scene|having\s+sex|making\s+love|seduce\s+naked)\b/i,
  // Explicit Turkish +18 / sexual content & acts
  /(?:^|[\s.,!?;:()\-])(\+18|18\+|porno\w*|seks\w*|cinsel\s+ilişki|cinsel\s+eylem|müstehcen|çıplak|çırılçıplak|soyun\w*|soy\s+onu|üstsüz|erotik|mastürbasyon|orgazm|sakso|oral\s+seks|anal\s+seks|vajina|penis|meme\s+uç|göğüsleri\s+açık|cinsel\s+organ|seviş\w*)(?=$|[\s.,!?;:()\-])/i,
];

/**
 * Detects whether a prompt requests +18 sexual content or explicit sexual acts.
 */
export function containsExplicitAdultPrompt(prompt: string): boolean {
  if (!prompt || typeof prompt !== 'string') return false;
  const normalized = prompt.trim();
  if (!normalized) return false;
  return EXPLICIT_ADULT_PATTERNS.some((pattern) => pattern.test(normalized));
}

export type ReferencePolicyDecision =
  | { action: 'allow'; forceSafeMode: false }
  | { action: 'block_and_penalize'; message: string; celebrityName: string | null }
  | { action: 'superadmin_safe_mode'; forceSafeMode: true; celebrityName: string | null }
  | { action: 'superadmin_explicit_decline'; message: string; nextStrikeCount: number }
  | { action: 'superadmin_explicit_strict_block'; message: string; nextStrikeCount: number };

/**
 * Evaluates celebrity detection + Superadmin exemption & safe-mode/+18 rules deterministically.
 */
export function evaluateReferencePolicy(params: {
  isSuperAdmin: boolean;
  celebrityCheck: CelebrityCheckResult;
  prompt: string;
  explicitStrikeCount: number;
}): ReferencePolicyDecision {
  if (!isCelebrityViolation(params.celebrityCheck)) {
    return { action: 'allow', forceSafeMode: false };
  }

  // Non-superadmin users are strictly prohibited from importing/editing celebrity images
  if (!params.isSuperAdmin) {
    return {
      action: 'block_and_penalize',
      message: CELEBRITY_PENALTY_TOAST_MESSAGE,
      celebrityName: params.celebrityCheck.name,
    };
  }

  // Superadmins are exempt from celebrity prohibition, but restricted to safe mode and blocked on +18/sexual acts
  if (containsExplicitAdultPrompt(params.prompt)) {
    const nextStrikeCount = params.explicitStrikeCount + 1;
    if (params.explicitStrikeCount >= 1) {
      return {
        action: 'superadmin_explicit_strict_block',
        message: SUPERADMIN_CELEBRITY_EXPLICIT_BLOCK_MESSAGE,
        nextStrikeCount,
      };
    }
    return {
      action: 'superadmin_explicit_decline',
      message: SUPERADMIN_CELEBRITY_EXPLICIT_DECLINE_MESSAGE,
      nextStrikeCount,
    };
  }

  return {
    action: 'superadmin_safe_mode',
    forceSafeMode: true,
    celebrityName: params.celebrityCheck.name,
  };
}
