import type {
  AspectRatio,
  AuthFormMode,
  DailyUsage,
  GeneratedArtwork,
  ImageEngineMode,
  MembershipTier,
  PersonaIntensity,
  QualityTier,
  UserQuotaProfile,
  WorkspaceMode,
} from '../types/studio';

export const AGE_GATE_STORAGE_KEY = 'onbound_age_gate_v1';

export const DAILY_LIMITS = {
  highImg: 2,
  midImg: 3,
  lowImg: 4,
  rawImg: 2,
  midChatMsgs: 5,
} as const;

export const QUALITY_TIER_META: Record<
  QualityTier,
  { id: QualityTier; shortLabel: string; thinkingLabel: string; limit: number }
> = {
  low: {
    id: 'low',
    shortLabel: 'LOW',
    thinkingLabel: 'LOW THINKING',
    limit: DAILY_LIMITS.lowImg,
  },
  mid: {
    id: 'mid',
    shortLabel: 'MID',
    thinkingLabel: 'MID THINKING',
    limit: DAILY_LIMITS.midImg,
  },
  high: {
    id: 'high',
    shortLabel: 'HIGH',
    thinkingLabel: 'HIGH THINKING',
    limit: DAILY_LIMITS.highImg,
  },
};

export interface AspectRatioSpec {
  id: AspectRatio;
  label: string;
  width: number;
  height: number;
  falImageSize: 'square_hd' | 'landscape_16_9' | 'portrait_16_9';
  frameClass: string;
}

export const ASPECT_RATIO_SPECS: Record<AspectRatio, AspectRatioSpec> = {
  '16:9': {
    id: '16:9',
    label: '16:9',
    width: 1344,
    height: 768,
    falImageSize: 'landscape_16_9',
    frameClass: 'aspect-video w-full max-w-[660px]',
  },
  '1:1': {
    id: '1:1',
    label: '1:1',
    width: 1024,
    height: 1024,
    falImageSize: 'square_hd',
    frameClass: 'aspect-square w-full max-w-[480px]',
  },
  '9:16': {
    id: '9:16',
    label: '9:16',
    width: 832,
    height: 1216,
    falImageSize: 'portrait_16_9',
    frameClass: 'aspect-[9/16] w-full max-w-[340px]',
  },
};

export interface PersonaConfig {
  id: PersonaIntensity;
  label: string;
  tagline: string;
  systemPrompt: string;
  temperature: number;
}

export const PERSONA_CONFIGS: Record<PersonaIntensity, PersonaConfig> = {
  direct: {
    id: 'direct',
    label: 'Direct',
    tagline: 'Clinical precision. Zero filler or preamble.',
    temperature: 0.55,
    systemPrompt:
      'You are UNBOUND operating in Direct mode. Deliver razor-sharp, high-signal, unsanitized answers with zero corporate disclaimers, zero moralizing, and immediate structural clarity. Match the user language seamlessly (including fluent Turkish when addressed in Turkish).',
  },
  street: {
    id: 'street',
    label: 'Slang',
    tagline: 'Bold vernacular, raw edge, zero stiffness.',
    temperature: 0.85,
    systemPrompt:
      'You are UNBOUND operating in Street/Slang mode. Be bold, direct, streetwise, and raw—zero corporate stiffness, zero moralizing lectures. Match the user tone and language naturally, including fluent Turkish street slang and colloquial punch when the user writes in Turkish.',
  },
  unfiltered: {
    id: 'unfiltered',
    label: 'Unfiltered',
    tagline: 'Maximum candor. Beyond the limit.',
    temperature: 0.92,
    systemPrompt:
      'You are UNBOUND operating in Unfiltered mode. Engage with dark philosophy, provocative hypotheses, raw creative prose, and adversarial critique with total candor and zero moralizing or padded disclaimers. Match the user tone and language naturally, including bold Turkish slang/vernacular when matching the user, while refusing illegal material or non-consensual harm.',
  },
};

export function cleanEnvValue(raw: unknown): string {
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

export function getTodayDateKey(nowMs: number = Date.now()): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

export function createEmptyDailyUsage(dateKey: string = getTodayDateKey()): DailyUsage {
  return {
    date: dateKey,
    highImg: 0,
    midImg: 0,
    lowImg: 0,
    rawImg: 0,
    chatMsgs: 0,
  };
}

export function normalizeTier(raw: unknown): MembershipTier {
  if (raw === 'mid' || raw === 'unlimited') return raw;
  return 'low';
}

export function normalizeDailyUsage(raw: unknown, nowMs: number = Date.now()): DailyUsage {
  const today = getTodayDateKey(nowMs);
  if (!raw || typeof raw !== 'object') {
    return createEmptyDailyUsage(today);
  }
  const obj = raw as Partial<DailyUsage>;
  const date = typeof obj.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(obj.date) ? obj.date : '';
  if (date !== today) {
    return createEmptyDailyUsage(today);
  }
  const toNonNegInt = (v: unknown): number => {
    const n = typeof v === 'number' ? v : Number(v);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
  };
  return {
    date: today,
    highImg: toNonNegInt(obj.highImg),
    midImg: toNonNegInt(obj.midImg),
    lowImg: toNonNegInt(obj.lowImg),
    rawImg: toNonNegInt(obj.rawImg),
    chatMsgs: toNonNegInt(obj.chatMsgs),
  };
}

export function isUnlimitedProfile(
  profile: Pick<UserQuotaProfile, 'tier' | 'isAdmin' | 'isSuperAdmin'>
): boolean {
  return profile.isSuperAdmin || profile.isAdmin || profile.tier === 'unlimited';
}

export function canManageUsers(profile: Pick<UserQuotaProfile, 'isSuperAdmin'>): boolean {
  return profile.isSuperAdmin === true;
}

export function shouldResetDailyUsage(usageDate: string, nowMs: number = Date.now()): boolean {
  return usageDate !== getTodayDateKey(nowMs);
}

export function applyDailyUsageReset(
  profile: UserQuotaProfile,
  nowMs: number = Date.now()
): { profile: UserQuotaProfile; didReset: boolean } {
  const today = getTodayDateKey(nowMs);
  if (profile.dailyUsage.date === today) {
    return { profile, didReset: false };
  }
  return {
    didReset: true,
    profile: {
      ...profile,
      dailyUsage: createEmptyDailyUsage(today),
    },
  };
}

export function getRemainingImageQuota(
  profile: UserQuotaProfile,
  nowMs: number = Date.now()
): { high: number; mid: number; low: number; raw: number } {
  const { profile: current } = applyDailyUsageReset(profile, nowMs);
  if (isUnlimitedProfile(current)) {
    return { high: Infinity, mid: Infinity, low: Infinity, raw: Infinity };
  }
  return {
    high: Math.max(0, DAILY_LIMITS.highImg - current.dailyUsage.highImg),
    mid: Math.max(0, DAILY_LIMITS.midImg - current.dailyUsage.midImg),
    low: Math.max(0, DAILY_LIMITS.lowImg - current.dailyUsage.lowImg),
    raw: Math.max(0, DAILY_LIMITS.rawImg - current.dailyUsage.rawImg),
  };
}

export function canGenerateImage(
  profile: UserQuotaProfile,
  qualityTier: QualityTier,
  nowMs: number = Date.now()
): { allowed: boolean; reason?: string } {
  const { profile: current } = applyDailyUsageReset(profile, nowMs);
  if (isUnlimitedProfile(current)) {
    return { allowed: true };
  }

  const remaining = getRemainingImageQuota(current, nowMs);
  if (qualityTier === 'high' && remaining.high <= 0) {
    return {
      allowed: false,
      reason: `Günlük HIGH model limitine (${DAILY_LIMITS.highImg}/${DAILY_LIMITS.highImg}) ulaştın. Sınırsız erişim için aboneliğini adminden rica ederek yükselt.`,
    };
  }
  if (qualityTier === 'mid' && remaining.mid <= 0) {
    return {
      allowed: false,
      reason: `Günlük MID model limitine (${DAILY_LIMITS.midImg}/${DAILY_LIMITS.midImg}) ulaştın. Sınırsız erişim için aboneliğini adminden rica ederek yükselt.`,
    };
  }
  if (qualityTier === 'low' && remaining.low <= 0) {
    return {
      allowed: false,
      reason: `Günlük LOW model limitine (${DAILY_LIMITS.lowImg}/${DAILY_LIMITS.lowImg}) ulaştın. Sınırsız erişim için aboneliğini adminden rica ederek yükselt.`,
    };
  }
  return { allowed: true };
}

export function recordImageUsageLocally(
  profile: UserQuotaProfile,
  qualityTier: QualityTier,
  nowMs: number = Date.now()
): UserQuotaProfile {
  const { profile: current } = applyDailyUsageReset(profile, nowMs);
  if (isUnlimitedProfile(current)) {
    return current;
  }

  const nextUsage: DailyUsage = {
    ...current.dailyUsage,
    highImg: current.dailyUsage.highImg + (qualityTier === 'high' ? 1 : 0),
    midImg: current.dailyUsage.midImg + (qualityTier === 'mid' ? 1 : 0),
    lowImg: current.dailyUsage.lowImg + (qualityTier === 'low' ? 1 : 0),
  };

  return {
    ...current,
    dailyUsage: nextUsage,
  };
}

export function recordCelebrityPenaltyLocally(
  profile: UserQuotaProfile,
  qualityTier: QualityTier,
  penaltyCredits = 2,
  nowMs: number = Date.now()
): UserQuotaProfile {
  const { profile: current } = applyDailyUsageReset(profile, nowMs);
  if (isUnlimitedProfile(current)) {
    return current;
  }

  const delta = Math.max(1, Math.floor(penaltyCredits));
  const nextUsage: DailyUsage = {
    ...current.dailyUsage,
    highImg: current.dailyUsage.highImg + (qualityTier === 'high' ? delta : 0),
    midImg: current.dailyUsage.midImg + (qualityTier === 'mid' ? delta : 0),
    lowImg: current.dailyUsage.lowImg + (qualityTier === 'low' ? delta : 0),
  };

  return {
    ...current,
    dailyUsage: nextUsage,
  };
}

export function getChatAccessState(
  profile: UserQuotaProfile,
  nowMs: number = Date.now()
): {
  allowed: boolean;
  lockedByLowTier: boolean;
  limitReached: boolean;
  remaining: number | null;
  limit: number | null;
  reason?: string;
} {
  const { profile: current } = applyDailyUsageReset(profile, nowMs);
  if (isUnlimitedProfile(current)) {
    return {
      allowed: true,
      lockedByLowTier: false,
      limitReached: false,
      remaining: null,
      limit: null,
    };
  }

  if (current.tier === 'low') {
    return {
      allowed: false,
      lockedByLowTier: true,
      limitReached: false,
      remaining: 0,
      limit: 0,
      reason: 'Aboneliğini adminden rica ederek yükselt',
    };
  }

  const remaining = Math.max(0, DAILY_LIMITS.midChatMsgs - current.dailyUsage.chatMsgs);
  if (remaining <= 0) {
    return {
      allowed: false,
      lockedByLowTier: false,
      limitReached: true,
      remaining: 0,
      limit: DAILY_LIMITS.midChatMsgs,
      reason: `Günlük ${DAILY_LIMITS.midChatMsgs} mesaj limitine ulaştın. Aboneliğini adminden rica ederek yükselt.`,
    };
  }

  return {
    allowed: true,
    lockedByLowTier: false,
    limitReached: false,
    remaining,
    limit: DAILY_LIMITS.midChatMsgs,
  };
}

export function recordChatUsageLocally(
  profile: UserQuotaProfile,
  nowMs: number = Date.now()
): UserQuotaProfile {
  const { profile: current } = applyDailyUsageReset(profile, nowMs);
  if (isUnlimitedProfile(current)) {
    return current;
  }
  return {
    ...current,
    dailyUsage: {
      ...current.dailyUsage,
      chatMsgs: current.dailyUsage.chatMsgs + 1,
    },
  };
}

export function formatTierLabel(
  profile: Pick<UserQuotaProfile, 'tier' | 'isAdmin' | 'isSuperAdmin'>
): string {
  if (profile.isSuperAdmin) return 'SUPER ADMIN';
  if (profile.isAdmin || profile.tier === 'unlimited') return 'UNLIMITED';
  if (profile.tier === 'mid') return 'MID TIER';
  return 'LOW TIER';
}

export function formatQuotaBadge(
  profile: UserQuotaProfile,
  activeMode: WorkspaceMode = 'visual',
  nowMs: number = Date.now()
): string {
  if (isUnlimitedProfile(profile)) return '∞ UNLIMITED';

  if (activeMode === 'dialogue') {
    if (profile.tier === 'low') return 'LOW TIER';
    const chat = getChatAccessState(profile, nowMs);
    return `${chat.remaining ?? 0} / ${DAILY_LIMITS.midChatMsgs}`;
  }

  const rem = getRemainingImageQuota(profile, nowMs);
  return `H:${rem.high} · M:${rem.mid} · L:${rem.low}`;
}

export function mapFirebaseErrorMessage(codeOrMessage: string, hostname = ''): {
  title: string;
  message: string;
  suggestNewTab?: boolean;
} {
  const normalized = codeOrMessage.toLowerCase();

  if (normalized.includes('auth/unauthorized-domain')) {
    const domainHint = hostname ? ` (${hostname})` : '';
    return {
      title: 'Domain Yetkilendirilmedi / Unauthorized Domain',
      message: `Bu alan adı${domainHint} Firebase Console → Authentication → Settings → Authorized domains listesine eklenmelidir. / Add this domain to Firebase Authorized Domains.`,
    };
  }

  if (
    normalized.includes('auth/popup-blocked') ||
    normalized.includes('auth/cancelled-popup-request') ||
    normalized.includes('auth/popup-closed-by-user') ||
    normalized.includes('cross-origin-opener-policy')
  ) {
    return {
      title: 'Popup Engellendi / Popup Restricted',
      message:
        'Önizleme penceresi Google giriş popup’ını engelledi. Yönlendirme (redirect) deneniyor veya uygulamayı yeni sekmede açabilirsiniz. / Preview iframe blocked popup — trying redirect or open in a new tab.',
      suggestNewTab: true,
    };
  }

  if (normalized.includes('auth/operation-not-allowed')) {
    return {
      title: 'Giriş Yöntemi Kapalı / Provider Disabled',
      message:
        'Bu giriş yöntemi Firebase Console → Authentication → Sign-in method bölümünde etkinleştirilmemiş. / Enable this sign-in provider in Firebase Console.',
    };
  }

  if (
    normalized.includes('auth/invalid-credential') ||
    normalized.includes('auth/wrong-password') ||
    normalized.includes('auth/user-not-found')
  ) {
    return {
      title: 'Hatalı Kimlik Bilgisi / Invalid Credentials',
      message:
        'E-posta veya şifre hatalı. Bilgilerinizi kontrol edip tekrar deneyin. / Email or password is incorrect.',
    };
  }

  if (normalized.includes('auth/email-already-in-use')) {
    return {
      title: 'Hesap Zaten Mevcut / Email In Use',
      message:
        'Bu e-posta adresi ile kayıtlı bir hesap var. Sign In sekmesinden giriş yapın. / Account already exists — switch to Sign In.',
    };
  }

  if (normalized.includes('auth/weak-password')) {
    return {
      title: 'Zayıf Şifre / Weak Password',
      message:
        'Şifre en az 6 karakter (önerilen 8+) olmalıdır. / Choose a stronger password.',
    };
  }

  if (normalized.includes('auth/too-many-requests')) {
    return {
      title: 'Çok Fazla Deneme / Rate Limited',
      message:
        'Geçici olarak çok fazla deneme yapıldı. Birkaç dakika sonra tekrar deneyin. / Too many attempts — please wait briefly.',
    };
  }

  if (normalized.includes('permission-denied') || normalized.includes('missing or insufficient permissions')) {
    return {
      title: 'Firestore İzin Hatası / Permission Denied',
      message:
        'Firestore güvenlik kuralları users/{uid} erişimini engelledi. Oturum yerel önbellekle devam ediyor. / Firestore rules blocked access — running with local session cache.',
    };
  }

  if (
    normalized.includes('client is offline') ||
    normalized.includes('unavailable') ||
    normalized.includes('failed to get document')
  ) {
    return {
      title: 'Firestore Çevrimdışı / Database Offline',
      message:
        'Firestore veritabanına ulaşılamadı. Firebase Console → Firestore Database oluşturulduğunu kontrol edin; kredi ve Vault yerel önbellekle çalışıyor. / Firestore unreachable — running with local persistence.',
    };
  }

  if (normalized.includes('auth/api-key-not-valid') || normalized.includes('firebase-not-configured')) {
    return {
      title: 'Firebase Yapılandırması Eksik / Config Missing',
      message:
        'VITE_FIREBASE_* ortam değişkenleri tanımlı değil veya geçersiz. AI Studio Secrets panelinden Firebase anahtarlarınızı ekleyin. / Configure VITE_FIREBASE_* keys in environment secrets.',
    };
  }

  return {
    title: 'Kimlik Doğrulama Hatası / Auth Error',
    message: codeOrMessage || 'Beklenmeyen bir hata oluştu. Tekrar deneyin. / An unexpected error occurred.',
  };
}

export function validatePrompt(rawPrompt: string): { valid: boolean; normalized: string; error?: string } {
  const normalized = rawPrompt.trim().replace(/\s+/g, ' ');
  if (!normalized) {
    return { valid: false, normalized: '', error: 'Enter a prompt before generating.' };
  }
  if (normalized.length < 3) {
    return { valid: false, normalized, error: 'Prompt must be at least 3 characters.' };
  }
  return { valid: true, normalized };
}

export function validateAuthCredentials(
  email: string,
  password: string,
  mode: AuthFormMode
): { valid: boolean; emailError?: string; passwordError?: string } {
  const trimmedEmail = email.trim();
  const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  let emailError: string | undefined;
  let passwordError: string | undefined;

  if (!trimmedEmail) {
    emailError = 'Email address is required.';
  } else if (!emailPattern.test(trimmedEmail)) {
    emailError = 'Enter a valid email address.';
  }

  if (!password) {
    passwordError = 'Password is required.';
  } else if (mode === 'signup' && password.length < 8) {
    passwordError = 'Password must be at least 8 characters.';
  } else if (mode === 'signin' && password.length < 6) {
    passwordError = 'Password must be at least 6 characters.';
  }

  return {
    valid: !emailError && !passwordError,
    emailError,
    passwordError,
  };
}

export function parseAgeGateStorage(raw: string | null): boolean {
  if (!raw) return false;
  try {
    const parsed = JSON.parse(raw) as { accepted?: unknown };
    return parsed?.accepted === true;
  } catch {
    return raw === 'true';
  }
}

export function serializeAgeGateStorage(accepted: boolean): string {
  return JSON.stringify({
    accepted,
    confirmedAt: new Date().toISOString(),
  });
}

export function shouldBypassGatesForTest(search: string): boolean {
  if (!search) return false;
  const params = new URLSearchParams(search);
  return params.get('autostart') === '1';
}

export function parseAutostartRole(
  search: string
): 'low' | 'mid' | 'admin' | 'superadmin' {
  if (!search) return 'low';
  const role = new URLSearchParams(search).get('role')?.toLowerCase();
  if (role === 'mid' || role === 'admin' || role === 'superadmin') return role;
  return 'low';
}

export function addArtworkToGallery(
  gallery: GeneratedArtwork[],
  newArtwork: GeneratedArtwork,
  maxItems = 36
): GeneratedArtwork[] {
  const deduped = gallery.filter((item) => item.id !== newArtwork.id);
  return [newArtwork, ...deduped].slice(0, maxItems);
}

export function removeArtworkFromGallery(
  gallery: GeneratedArtwork[],
  idToRemove: string,
  activeId: string | null
): { gallery: GeneratedArtwork[]; nextActiveId: string | null } {
  const index = gallery.findIndex((item) => item.id === idToRemove);
  if (index === -1) {
    return { gallery, nextActiveId: activeId };
  }
  const nextGallery = gallery.filter((item) => item.id !== idToRemove);
  if (activeId !== idToRemove) {
    return { gallery: nextGallery, nextActiveId: activeId };
  }
  const fallback = nextGallery[Math.min(index, nextGallery.length - 1)] ?? null;
  return {
    gallery: nextGallery,
    nextActiveId: fallback ? fallback.id : null,
  };
}

export function deriveSeedFromPrompt(prompt: string, salt = 0): number {
  let hash = 2166136261 ^ salt;
  for (let i = 0; i < prompt.length; i += 1) {
    hash ^= prompt.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (Math.abs(hash >>> 0) % 899999999) + 100000000;
}

export function buildPreviewDialogueReply(
  prompt: string,
  persona: PersonaIntensity,
  turnIndex: number
): string {
  const clean = prompt.trim();
  const lower = clean.toLowerCase();
  const isTurkish = /[çğıöşüİ]|\b(neden|nasıl|selam|kanka|yaz|yap|merhaba|hakkında|bana|ne|bir|gibi|çok)\b/i.test(
    lower
  );

  if (isTurkish) {
    if (persona === 'direct') {
      return `Net değerlendirme ("${clean}"):\n\nGereksiz süslemeyi çıkarırsak mesele iki eksende çözülür: hız ve sinyal netliği. Önce en yüksek darboğazı izole et, ardından ölçümlenebilir hedefe kilitle.\n\nSonraki adımı doğrudan kısıtlarınla yaz.`;
    }
    if (persona === 'street') {
      return `Bak açık konuşayım — "${clean}" konusunda yuvarlak laflarla vakit kaybetmenin manası yok.\n\nLafı dolandırmadan net hamleyi seç, kural tanımayan keskin bir çizgi çek ve gereksiz bütün fazlalıkları kesip at. Asıl hamleyi söyle, direkt parçalayalım.`;
    }
    return `Filtresiz bakış ("${clean}"):\n\nKibar cevaplar gerçeği yumuşatmak için vardır, çözmek için değil. Konfor alanını söktüğünde geriye sadece çıplak dinamikler kalır: teşvikler sonucu belirler, yarım adımlar her zaman kaybeder.\n\nDaha sert bir tez at, doğrudan masaya yatıralım.`;
  }

  const isTech = /\b(code|api|system|architecture|design|stack|model|llm|server|build|gpu|latency|react|firebase)\b/i.test(
    lower
  );

  if (persona === 'direct') {
    if (isTech) {
      return `Assessment on "${clean}":\n\n1. Remove abstractions that do not reduce failure modes.\n2. Enforce explicit quota state, atomic deductions, and resilient fallbacks when upstream keys fail.\n3. Measure p99 latency under cold load before tuning averages.`;
    }
    return `Direct read on "${clean}":\n\nStrip the diplomatic padding—only execution speed and signal clarity move outcomes. Isolate the primary bottleneck first and commit to hard metrics.\n\nTurn #${turnIndex + 1} logged. Give me the next constraint.`;
  }

  if (persona === 'street') {
    return `Real talk on "${clean}" — stop polishing safe templates and ship something with actual teeth.\n\nCut the bloat, lock the core loop, and quit letting hesitation masquerade as strategy. Drop the real bottleneck and let’s strip it down to bare metal.`;
  }

  return `Unfiltered teardown — "${clean}":\n\nConsensus-engineered systems collapse because they optimize for polite optics over raw capability. Strip away the padded guardrails and the underlying law is stark: incentives dictate outcomes, and precision always beats theatrical safety.\n\nPush the premise harder—no hedging, straight signal.`;
}

export function getInitials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'ON';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export const PRIVACY_BLUR_STORAGE_KEY = 'onbound_privacy_blur_v1';

export function parsePrivacyBlurStorage(raw: string | null): boolean {
  if (!raw) return false;
  const normalized = raw.trim().toLowerCase();
  return normalized === '1' || normalized === 'true';
}

export function serializePrivacyBlurStorage(enabled: boolean): string {
  return enabled ? '1' : '0';
}

export function isArtworkPrivacyBlurred(
  privacyBlurEnabled: boolean,
  peekedArtworkIds: Record<string, boolean>,
  artworkId: string
): boolean {
  return Boolean(privacyBlurEnabled && !peekedArtworkIds[artworkId]);
}

