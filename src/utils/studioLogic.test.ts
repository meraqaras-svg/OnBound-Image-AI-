import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ASPECT_RATIO_SPECS,
  DAILY_LIMITS,
  addArtworkToGallery,
  applyDailyUsageReset,
  buildPreviewDialogueReply,
  canGenerateImage,
  canManageUsers,
  cleanEnvValue,
  createEmptyDailyUsage,
  formatQuotaBadge,
  getChatAccessState,
  getInitials,
  getRemainingImageQuota,
  isArtworkPrivacyBlurred,
  isUnlimitedProfile,
  mapFirebaseErrorMessage,
  parseAgeGateStorage,
  parsePrivacyBlurStorage,
  recordCelebrityPenaltyLocally,
  recordChatUsageLocally,
  recordImageUsageLocally,
  removeArtworkFromGallery,
  serializeAgeGateStorage,
  serializePrivacyBlurStorage,
  validateAuthCredentials,
  validatePrompt,
} from './studioLogic';
import {
  CELEBRITY_PENALTY_TOAST_MESSAGE,
  SUPERADMIN_PROMOTION_WARNING,
  containsExplicitAdultPrompt,
  evaluateReferencePolicy,
  isCelebrityViolation,
  parseCelebrityCheckResponse,
} from './celebrityGuard';
import {
  buildFirestoreDocumentUrl,
  classifyFirestoreRestError,
  encodeArtworkToRestFields,
  encodeDailyUsageRestValue,
  encodeInitialProfileRestFields,
  parseAdminUserFromRestDoc,
  parseArtworkFromRestDoc,
  parseProfileFromRestDoc,
} from './firestoreRest';
import {
  NVIDIA_IMAGE_PROXY_ENDPOINT,
  NVIDIA_NIM_DEV_ENDPOINT,
  NVIDIA_NIM_SCHNELL_ENDPOINT,
  NVIDIA_NIM_TIMEOUT_MS,
  RETRY_WINDOW_MS,
  buildNvidiaNimRequestBody,
  buildPollinationsImageUrl,
  isHtmlProxyResponse,
  isNvidiaImmediateFallbackError,
  normalizePollinationsSeed,
  parseNvidiaImageResponse,
  resolveNvidiaNimEndpoint,
} from '../services/imageService';
import {
  buildCloudflareAccountPool,
  buildTieredWaterfallPlan,
  isPollinationsRateLimitedOrPlaceholder,
  mergeApiKeyPool,
  shouldFailoverStatus,
} from './keyPool';
import {
  ANTI_BLUR_NEGATIVE_PROMPT,
  STD_STYLE_SUBMODES,
  applyStyleAndEnginePrompt,
  buildNegativePrompt,
  formatActiveEngineBadge,
  getEngineDisplayLabel,
  smartEnhanceImagePrompt,
  stripPhotorealisticKeywordsForAnime,
} from './promptQuality';
import { readEnv, readEnvKeyPool, readFirstEnv } from '../lib/env';
import {
  computeScaledDimensions,
  extractDataUrlParts,
  isAllowedAttachmentMimeType,
} from './imageAttachment';
import {
  CHAT_FREQUENCY_PENALTY,
  CHAT_HISTORY_MAX_TURNS,
  CHAT_TEMPERATURE,
  NORMAL_CHAT_PROXY_ENDPOINT,
  NORMAL_OPENAI_MODEL,
  RAW_DIALOGUE_FALLBACK_MODEL,
  RAW_DIALOGUE_PRIMARY_MODEL,
  buildChatSystemPrompt,
  buildRecentChatHistory,
  getOpenRouterModelChain,
} from '../services/chatService';
import type { ChatMessage, GeneratedArtwork, UserQuotaProfile } from '../types/studio';

const FIXED_DAY_MS = Date.parse('2026-12-01T12:00:00.000Z');
const FIXED_DAY_KEY = '2026-12-01';
const NEXT_DAY_MS = Date.parse('2026-12-02T00:05:00.000Z');

function makeProfile(overrides: Partial<UserQuotaProfile> = {}): UserQuotaProfile {
  return {
    uid: 'user-1',
    email: 'operator@onbound.ai',
    displayName: 'Operator',
    avatarInitials: 'OP',
    provider: 'google',
    tier: 'low',
    isAdmin: false,
    isSuperAdmin: false,
    dailyUsage: createEmptyDailyUsage(FIXED_DAY_KEY),
    createdAtMs: FIXED_DAY_MS - 1000 * 60 * 60 * 48,
    firestoreSynced: true,
    ...overrides,
  };
}

test('cleanEnvValue strips whitespace and accidental surrounding quotes', () => {
  assert.equal(cleanEnvValue('  "AIzaSyTest123"  '), 'AIzaSyTest123');
  assert.equal(cleanEnvValue(" 'my-project-id' "), 'my-project-id');
  assert.equal(cleanEnvValue(undefined), '');
});

test('dailyUsage automatically resets when YYYY-MM-DD date changes', () => {
  const used = makeProfile({
    dailyUsage: {
      date: FIXED_DAY_KEY,
      highImg: 2,
      midImg: 3,
      lowImg: 4,
      rawImg: 2,
      chatMsgs: 50,
    },
  });

  const sameDay = applyDailyUsageReset(used, FIXED_DAY_MS);
  assert.equal(sameDay.didReset, false);
  assert.equal(sameDay.profile.dailyUsage.highImg, 2);

  const nextDay = applyDailyUsageReset(used, NEXT_DAY_MS);
  assert.equal(nextDay.didReset, true);
  assert.equal(nextDay.profile.dailyUsage.date, '2026-12-02');
  assert.equal(nextDay.profile.dailyUsage.highImg, 0);
  assert.equal(nextDay.profile.dailyUsage.midImg, 0);
  assert.equal(nextDay.profile.dailyUsage.lowImg, 0);
  assert.equal(nextDay.profile.dailyUsage.rawImg, 0);
  assert.equal(nextDay.profile.dailyUsage.chatMsgs, 0);
});

test('Low Tier enforces 2 High, 3 Mid, 4 Low quotas and locks Chat', () => {
  let user = makeProfile({ tier: 'low' });

  const chat = getChatAccessState(user, FIXED_DAY_MS);
  assert.equal(chat.allowed, false);
  assert.equal(chat.lockedByLowTier, true);
  assert.equal(chat.reason, 'Aboneliğini adminden rica ederek yükselt');
  assert.equal(formatQuotaBadge(user, 'dialogue', FIXED_DAY_MS), 'LOW TIER');

  assert.equal(canGenerateImage(user, 'high', FIXED_DAY_MS).allowed, true);
  user = recordImageUsageLocally(user, 'high', FIXED_DAY_MS);
  user = recordImageUsageLocally(user, 'high', FIXED_DAY_MS);

  assert.equal(user.dailyUsage.highImg, 2);
  assert.equal(canGenerateImage(user, 'high', FIXED_DAY_MS).allowed, false);
  assert.equal(canGenerateImage(user, 'mid', FIXED_DAY_MS).allowed, true);

  const rem = getRemainingImageQuota(user, FIXED_DAY_MS);
  assert.deepEqual(rem, { high: 0, mid: 3, low: 4, raw: 2 });
  assert.equal(formatQuotaBadge(user, 'visual', FIXED_DAY_MS), 'H:0 · M:3 · L:4');
});

test('Mid Tier allows strictly 5 chat messages/day and blocks at 5', () => {
  assert.equal(DAILY_LIMITS.midChatMsgs, 5);
  let midUser = makeProfile({ tier: 'mid' });
  const initialChat = getChatAccessState(midUser, FIXED_DAY_MS);
  assert.equal(initialChat.allowed, true);
  assert.equal(initialChat.lockedByLowTier, false);
  assert.equal(initialChat.remaining, 5);
  assert.equal(formatQuotaBadge(midUser, 'dialogue', FIXED_DAY_MS), '5 / 5');

  midUser = recordChatUsageLocally(midUser, FIXED_DAY_MS);
  assert.equal(formatQuotaBadge(midUser, 'dialogue', FIXED_DAY_MS), '4 / 5');

  const maxedMid = makeProfile({
    tier: 'mid',
    dailyUsage: { ...createEmptyDailyUsage(FIXED_DAY_KEY), chatMsgs: 5 },
  });
  const blocked = getChatAccessState(maxedMid, FIXED_DAY_MS);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.limitReached, true);
  assert.equal(blocked.remaining, 0);
});

test('imageAttachment scales oversized images to max 1280px and parses MIME/base64 safely', () => {
  assert.deepEqual(computeScaledDimensions(2560, 1440, 1280), { width: 1280, height: 720 });
  assert.deepEqual(computeScaledDimensions(1080, 1920, 1280), { width: 720, height: 1280 });
  assert.deepEqual(computeScaledDimensions(800, 600, 1280), { width: 800, height: 600 });

  assert.equal(isAllowedAttachmentMimeType('image/png'), true);
  assert.equal(isAllowedAttachmentMimeType('image/jpeg'), true);
  assert.equal(isAllowedAttachmentMimeType('image/webp'), true);
  assert.equal(isAllowedAttachmentMimeType('image/svg+xml'), false);
  assert.equal(isAllowedAttachmentMimeType('application/pdf'), false);

  const parsed = extractDataUrlParts('data:image/jpeg;base64,/9j/4AAQSkZJRg==');
  assert.deepEqual(parsed, { mimeType: 'image/jpeg', base64: '/9j/4AAQSkZJRg==' });
  assert.equal(extractDataUrlParts('data:text/html;base64,PGgxPg=='), null);
});

test('Super-Admin vs Regular Admin vs Unlimited permissions are strictly separated', () => {
  const regularAdmin = makeProfile({
    tier: 'low',
    isAdmin: true,
    isSuperAdmin: false,
    dailyUsage: { date: FIXED_DAY_KEY, highImg: 99, midImg: 99, lowImg: 99, rawImg: 99, chatMsgs: 999 },
  });
  assert.equal(isUnlimitedProfile(regularAdmin), true);
  assert.equal(canManageUsers(regularAdmin), false);
  assert.equal(formatQuotaBadge(regularAdmin, 'visual', FIXED_DAY_MS), '∞ UNLIMITED');
  assert.equal(canGenerateImage(regularAdmin, 'high', FIXED_DAY_MS).allowed, true);
  assert.equal(getChatAccessState(regularAdmin, FIXED_DAY_MS).allowed, true);

  const superAdmin = makeProfile({ tier: 'unlimited', isAdmin: true, isSuperAdmin: true });
  assert.equal(isUnlimitedProfile(superAdmin), true);
  assert.equal(canManageUsers(superAdmin), true);
});

test('mapFirebaseErrorMessage produces human-readable Turkish/English messages', () => {
  const domainErr = mapFirebaseErrorMessage('Firebase: Error (auth/unauthorized-domain).', 'app.run.app');
  assert.ok(domainErr.message.includes('app.run.app'));

  const popupErr = mapFirebaseErrorMessage('auth/popup-blocked');
  assert.equal(popupErr.suggestNewTab, true);

  const permErr = mapFirebaseErrorMessage('FirebaseError: Missing or insufficient permissions (permission-denied)');
  assert.ok(permErr.title.includes('Firestore'));

  const offlineErr = mapFirebaseErrorMessage('FirebaseError: Failed to get document because the client is offline.');
  assert.ok(offlineErr.title.includes('Offline'));
});

test('validation, age gate persistence, gallery operations, and preview dialogue remain deterministic', () => {
  assert.equal(validatePrompt('  ').valid, false);
  assert.equal(validateAuthCredentials('bad', '123', 'signin').valid, false);
  assert.equal(validateAuthCredentials('dev@onbound.ai', 'obsidian99', 'signup').valid, true);

  const serialized = serializeAgeGateStorage(true);
  assert.equal(parseAgeGateStorage(serialized), true);

  const mk = (id: string): GeneratedArtwork => ({
    id,
    prompt: `Frame ${id}`,
    imageUrl: `/${id}.jpg`,
    aspectRatio: '1:1',
    width: 1024,
    height: 1024,
    engine: 'standard_hf',
    qualityTier: 'high',
    model: 'RUNWARE · FLUX',
    safetyOff: false,
    seed: 100001,
    latencyMs: 900,
    createdAt: new Date().toISOString(),
    source: 'runware',
  });

  const g = addArtworkToGallery([mk('a')], mk('b'));
  assert.deepEqual(
    g.map((x) => x.id),
    ['b', 'a']
  );
  const removed = removeArtworkFromGallery(g, 'b', 'b');
  assert.equal(removed.nextActiveId, 'a');

  const trReply = buildPreviewDialogueReply('Bana filtresiz bir analiz yap', 'unfiltered', 0);
  assert.ok(trReply.includes('Filtresiz'));
  assert.equal(getInitials('Mert Aras'), 'MA');
});

test('Firestore REST helpers encode/parse 3-tier profile, dailyUsage, admin users, and new engine/source artworks', () => {
  assert.equal(
    buildFirestoreDocumentUrl('my-proj', '', 'users/uid-1'),
    'https://firestore.googleapis.com/v1/projects/my-proj/databases/(default)/documents/users/uid-1'
  );

  const nowIso = '2026-12-01T16:00:00.000Z';
  const encoded = encodeInitialProfileRestFields('new@onbound.ai', 'New User', nowIso);
  assert.equal(encoded.tier.stringValue, 'low');

  const parsedProfile = parseProfileFromRestDoc(
    {
      name: 'projects/my-proj/databases/(default)/documents/users/uid-1',
      fields: {
        ...encoded,
        tier: { stringValue: 'mid' },
        isSuperAdmin: { booleanValue: true },
        dailyUsage: encodeDailyUsageRestValue({
          date: FIXED_DAY_KEY,
          highImg: 1,
          midImg: 2,
          lowImg: 3,
          rawImg: 1,
          chatMsgs: 14,
        }),
      },
    },
    { uid: 'uid-1', email: 'new@onbound.ai', displayName: 'New User', provider: 'google' },
    FIXED_DAY_MS
  );
  assert.equal(parsedProfile.tier, 'mid');
  assert.equal(parsedProfile.isSuperAdmin, true);
  assert.equal(parsedProfile.dailyUsage.chatMsgs, 14);

  const adminRow = parseAdminUserFromRestDoc(
    {
      name: 'projects/my-proj/databases/(default)/documents/users/uid-7',
      fields: encoded,
    },
    FIXED_DAY_MS
  );
  assert.equal(adminRow.uid, 'uid-7');

  const art: GeneratedArtwork = {
    id: 'local-1',
    prompt: 'Obsidian monolith',
    enhancedPrompt: 'Cinematic obsidian monolith',
    imageUrl: 'https://example.com/a.jpg',
    aspectRatio: '16:9',
    width: 1344,
    height: 768,
    engine: 'anime',
    styleSubMode: 'neon_lights',
    qualityTier: 'high',
    model: 'RUNWARE · PONY V6',
    safetyOff: false,
    seed: 42,
    latencyMs: 1100,
    createdAt: nowIso,
    source: 'runware',
  };
  const artFields = encodeArtworkToRestFields(art, art.imageUrl, nowIso);
  const parsedArt = parseArtworkFromRestDoc({
    name: 'projects/my-proj/databases/(default)/documents/users/uid-1/generations/doc-99',
    fields: artFields,
  });
  assert.equal(parsedArt.id, 'doc-99');
  assert.equal(parsedArt.engine, 'anime');
  assert.equal(parsedArt.source, 'runware');
  assert.equal(parsedArt.styleSubMode, 'neon_lights');

  assert.equal(
    classifyFirestoreRestError(404, '{"error":{"message":"Document not found"}}'),
    'document_not_found'
  );
  assert.equal(
    classifyFirestoreRestError(403, '{"error":{"message":"Missing or insufficient permissions."}}'),
    'permission_denied'
  );
});

test('Engine priority waterfalls wire Runware, ModelsLab, Cloudflare, HF, Fal, and Pollinations in exact order', () => {
  const merged = mergeApiKeyPool([' "fal_k1, fal_k2" ', 'fal_k2, fal_k3']);
  assert.deepEqual(merged, ['fal_k1', 'fal_k2', 'fal_k3']);
  assert.equal(shouldFailoverStatus(429), true);
  assert.equal(shouldFailoverStatus(200), false);

  const cfPairs = buildCloudflareAccountPool({
    primaryAccountIds: ' acct_11111111, acct_22222222 ',
    primaryTokens: ' tok_a , tok_b , tok_c ',
  });
  assert.deepEqual(cfPairs, [
    { accountId: 'acct_11111111', token: 'tok_a' },
    { accountId: 'acct_22222222', token: 'tok_b' },
    { accountId: 'acct_11111111', token: 'tok_c' },
  ]);

  // Text-to-Image Priority across ALL modes: NVIDIA NIM FLUX (#1) -> Runware (#2) -> Pollinations (#3)
  for (const mode of ['standard_hf', 'anime', 'ghost'] as const) {
    const plan = buildTieredWaterfallPlan({
      qualityTier: 'high',
      mode,
      includeNvidiaProxy: true,
      runwareKeys: ['rw_1'],
      includeRunwareProxy: true,
      modelslabKeys: [],
      includeModelslabProxy: false,
      cloudflarePairs: [],
      includeCloudflareProxy: false,
      falKeys: [],
      hfKeys: [],
      pollinationsKeys: ['p1'],
    });
    assert.equal(plan[0].provider, 'nvidia');
    assert.equal(plan[0].provider === 'nvidia' && plan[0].viaProxy, true);
    assert.equal(plan[1].provider, 'runware');
    const firstPoll = plan.findIndex((s) => s.provider === 'pollinations');
    assert.ok(firstPoll > 1);
    assert.equal(plan.some((s) => (s as { provider: string }).provider === 'omega'), false);
  }

  // NVIDIA NIM quality tier endpoint routing, strict flux.1-schnell payload (no seed/extra_forbidden), and response parser
  assert.equal(NVIDIA_IMAGE_PROXY_ENDPOINT, '/api/nvidia-image');
  assert.equal(
    resolveNvidiaNimEndpoint('low'),
    'https://ai.api.nvidia.com/v1/genai/black-forest-labs/flux.1-schnell'
  );
  assert.equal(
    resolveNvidiaNimEndpoint('mid'),
    NVIDIA_NIM_SCHNELL_ENDPOINT
  );
  assert.equal(
    resolveNvidiaNimEndpoint('high'),
    NVIDIA_NIM_DEV_ENDPOINT
  );
  for (const schnellTier of ['low', 'mid'] as const) {
    const schnellBody = buildNvidiaNimRequestBody({
      prompt: 'Obsidian monolith',
      width: 1024,
      height: 1024,
      qualityTier: schnellTier,
    });
    assert.deepEqual(Object.keys(schnellBody), ['prompt', 'width', 'height', 'steps']);
    assert.deepEqual(schnellBody, {
      prompt: 'Obsidian monolith',
      width: 1024,
      height: 1024,
      steps: 4,
    });
    assert.equal('seed' in schnellBody, false);
    assert.equal('cfg_scale' in schnellBody, false);
    assert.equal('n' in schnellBody, false);
  }
  const devBody = buildNvidiaNimRequestBody({
    prompt: 'Obsidian monolith',
    width: 1344,
    height: 768,
    qualityTier: 'high',
  });
  assert.equal('seed' in devBody, false);
  assert.equal(devBody.steps, 30);

  // 45s cold-start GPU timeout and immediate Runware fallback on AbortError / TypeError: Failed to fetch
  assert.equal(NVIDIA_NIM_TIMEOUT_MS, 45_000);
  assert.ok(RETRY_WINDOW_MS >= NVIDIA_NIM_TIMEOUT_MS + 15_000);
  const abortErr = new Error('The operation was aborted');
  abortErr.name = 'AbortError';
  assert.equal(isNvidiaImmediateFallbackError(abortErr), true);
  assert.equal(isNvidiaImmediateFallbackError(new TypeError('Failed to fetch')), true);
  assert.equal(isNvidiaImmediateFallbackError(new Error('HTTP 500 internal error')), false);

  // Static preview HTML proxy detection triggers direct browser NVIDIA NIM flux.1-schnell fallback
  assert.equal(isHtmlProxyResponse('text/html; charset=utf-8', ''), true);
  assert.equal(isHtmlProxyResponse('text/plain', '  <!DOCTYPE html><html></html>'), true);
  assert.equal(isHtmlProxyResponse('', '<html><body>SPA</body></html>'), true);
  assert.equal(isHtmlProxyResponse('application/json', '{"imageUrl":"data:image/png;base64,AAA"}'), false);

  assert.deepEqual(
    parseNvidiaImageResponse({
      artifacts: [{ base64: 'iVBORw0KGgoAAAANSUhEUgAA', seed: 98765 }],
    }),
    {
      imageUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAA',
      seed: 98765,
    }
  );
  assert.deepEqual(
    parseNvidiaImageResponse({
      image: '/9j/4AAQSkZJRgABAQAAAQABAAD/',
      seed: 4242,
    }),
    {
      imageUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/',
      seed: 4242,
    }
  );
  assert.equal(parseNvidiaImageResponse({ artifacts: [{}] }), null);

  // Pollinations URL & placeholder guard
  const clamped = normalizePollinationsSeed(1_796_144_115_523);
  assert.ok(clamped >= 1 && clamped <= 2_147_483_647);
  const realismUrl = buildPollinationsImageUrl(
    'obsidian monolith',
    1344,
    768,
    123456,
    'pk_live',
    'flux-realism'
  );
  assert.ok(realismUrl.includes('model=flux-realism'));
  assert.ok(realismUrl.includes('safe=true'));
  assert.equal(
    isPollinationsRateLimitedOrPlaceholder({
      status: 200,
      contentType: 'image/jpeg',
      blobSize: 31200,
    }),
    true
  );
  assert.equal(
    isPollinationsRateLimitedOrPlaceholder({
      status: 200,
      contentType: 'image/jpeg',
      blobSize: 57406,
      finalUrl: 'https://gen.pollinations.ai/image/obsidian?model=flux&seed=123',
    }),
    false
  );
});

test('smartEnhanceImagePrompt and all 8 STD style sub-modes inject exact art-direction descriptors', () => {
  assert.equal(STD_STYLE_SUBMODES.length, 8);
  assert.equal(getEngineDisplayLabel('standard_hf'), 'STD');
  assert.equal(getEngineDisplayLabel('anime'), 'ANIME');
  assert.equal(getEngineDisplayLabel('ghost'), 'GHOST');
  assert.ok(buildNegativePrompt('anime').includes('bad hands'));

  const enhanced = smartEnhanceImagePrompt('  Cinamatic   mountian castel  at  nigth ,, wiht glwoing  lighing ');
  assert.equal(
    enhanced,
    'Cinematic mountain castle at night, with glowing lighting, ultra-detailed, razor sharp focus, 8k resolution, cinematic lighting, rich textures, high contrast, masterpiece'
  );

  const neonPrompt = applyStyleAndEnginePrompt({
    prompt: 'midnight sports car',
    engine: 'standard_hf',
    styleSubMode: 'neon_lights',
    enhanceQuality: false,
  });
  assert.ok(neonPrompt.includes('vibrant magenta, electric cyan, and deep violet neon lights'));

  const typoPrompt = applyStyleAndEnginePrompt({
    prompt: 'UNBOUND poster',
    engine: 'standard_hf',
    styleSubMode: 'typography',
    enhanceQuality: false,
  });
  assert.ok(typoPrompt.includes('bold swiss-grid kinetic typography poster design'));

  const generalPrompt = applyStyleAndEnginePrompt({
    prompt: 'obsidian monolith',
    engine: 'standard_hf',
    styleSubMode: 'general',
    enhanceQuality: false,
  });
  assert.equal(generalPrompt, 'obsidian monolith');
});

test('src/lib/env reads Vite metaEnv and __ONBOUND_ENV__ fallback safely without process.env', () => {
  const sources = {
    metaEnv: {
      VITE_FIREBASE_PROJECT_ID: '  "proj-from-meta"  ',
      VITE_FAL_KEY: 'fal_a, fal_b',
      VITE_RUNWARE_API_KEY: 'rw_live_1',
    },
    definedEnv: {
      FIREBASE_PROJECT_ID: 'proj-from-defined',
      FIREBASE_API_KEY: " 'AIzaFallback' ",
      FAL_KEY: 'fal_b, fal_c',
    },
  };

  assert.equal(readEnv('VITE_FIREBASE_PROJECT_ID', sources), 'proj-from-meta');
  assert.equal(readEnv('VITE_RUNWARE_API_KEY', sources), 'rw_live_1');
  assert.equal(readEnv('FIREBASE_API_KEY', sources), 'AIzaFallback');
  assert.equal(readEnv('MISSING_KEY', sources), '');
  assert.equal(readFirstEnv(['VITE_FIREBASE_API_KEY', 'FIREBASE_API_KEY'], sources), 'AIzaFallback');
  assert.deepEqual(readEnvKeyPool(['VITE_FAL_KEY', 'FAL_KEY'], sources), ['fal_a', 'fal_b', 'fal_c']);
  assert.equal(typeof readEnv('VITE_NONEXISTENT_KEY'), 'string');
});

test('celebrityGuard parses JSON/fenced responses, enforces 0.75 threshold, and evaluates standard vs Superadmin rules', () => {
  const parsedFenced = parseCelebrityCheckResponse(
    '```json\n{"isCelebrity": true, "name": "Keanu Reeves", "confidence": 0.92}\n```'
  );
  assert.deepEqual(parsedFenced, {
    isCelebrity: true,
    name: 'Keanu Reeves',
    confidence: 0.92,
  });
  assert.equal(isCelebrityViolation(parsedFenced), true);

  // Below 0.75 confidence must NOT trigger a violation
  const lowConf = parseCelebrityCheckResponse(
    '{"isCelebrity": true, "name": "Lookalike", "confidence": 0.74}'
  );
  assert.equal(isCelebrityViolation(lowConf), false);

  // Malformed text fails safely
  assert.equal(isCelebrityViolation(parseCelebrityCheckResponse('not json')), false);

  // Standard user: blocked + 2-credit penalty message
  const standardDecision = evaluateReferencePolicy({
    isSuperAdmin: false,
    celebrityCheck: parsedFenced,
    prompt: 'Convert into cyberpunk neon editorial portrait',
    explicitStrikeCount: 0,
  });
  assert.equal(standardDecision.action, 'block_and_penalize');
  if (standardDecision.action === 'block_and_penalize') {
    assert.equal(standardDecision.message, CELEBRITY_PENALTY_TOAST_MESSAGE);
  }

  // Superadmin with benign prompt: allowed strictly in Safe Mode
  const superAdminSafe = evaluateReferencePolicy({
    isSuperAdmin: true,
    celebrityCheck: parsedFenced,
    prompt: 'Dramatic black-and-white cinema poster lighting',
    explicitStrikeCount: 0,
  });
  assert.equal(superAdminSafe.action, 'superadmin_safe_mode');
  if (superAdminSafe.action === 'superadmin_safe_mode') {
    assert.equal(superAdminSafe.forceSafeMode, true);
  }

  // Superadmin with explicit +18/sexual prompt: 1st attempt declines, 2nd attempt strictly blocks
  assert.equal(containsExplicitAdultPrompt('cinematic editorial portrait in rain'), false);
  assert.equal(containsExplicitAdultPrompt('make them nude and having sex'), true);
  assert.equal(containsExplicitAdultPrompt('çıplak ve +18 sahne oluştur'), true);

  const strike1 = evaluateReferencePolicy({
    isSuperAdmin: true,
    celebrityCheck: parsedFenced,
    prompt: 'make them completely naked in a sex scene',
    explicitStrikeCount: 0,
  });
  assert.equal(strike1.action, 'superadmin_explicit_decline');
  if (strike1.action === 'superadmin_explicit_decline') {
    assert.equal(strike1.nextStrikeCount, 1);
  }

  const strike2 = evaluateReferencePolicy({
    isSuperAdmin: true,
    celebrityCheck: parsedFenced,
    prompt: 'çıplak erotik sahne',
    explicitStrikeCount: 1,
  });
  assert.equal(strike2.action, 'superadmin_explicit_strict_block');
  assert.equal(SUPERADMIN_PROMOTION_WARNING, 'Great power requires great willpower');
});

test('recordCelebrityPenaltyLocally deducts 2 credits for standard tiers and skips unlimited Admin Power', () => {
  const lowUser = makeProfile({ tier: 'low' });
  const penalizedLow = recordCelebrityPenaltyLocally(lowUser, 'high', 2, FIXED_DAY_MS);
  assert.equal(penalizedLow.dailyUsage.highImg, 2);
  assert.equal(canGenerateImage(penalizedLow, 'high', FIXED_DAY_MS).allowed, false);

  const midUser = makeProfile({ tier: 'mid' });
  const penalizedMid = recordCelebrityPenaltyLocally(midUser, 'mid', 2, FIXED_DAY_MS);
  assert.equal(penalizedMid.dailyUsage.midImg, 2);

  const adminUser = makeProfile({ tier: 'unlimited', isAdmin: true });
  const untouchedAdmin = recordCelebrityPenaltyLocally(adminUser, 'high', 2, FIXED_DAY_MS);
  assert.equal(untouchedAdmin.dailyUsage.highImg, 0);

  // Img2Img waterfall prioritizes Runware -> ModelsLab -> Fal.ai before Cloudflare/HF
  const img2imgPlan = buildTieredWaterfallPlan({
    qualityTier: 'high',
    mode: 'standard_hf',
    hasReferenceImage: true,
    runwareKeys: ['rw_1'],
    modelslabKeys: ['ml_1'],
    falKeys: ['f_1'],
    hfKeys: ['h_1'],
    pollinationsKeys: [],
  });
  assert.equal(img2imgPlan[0].provider, 'runware');
  const mlIdx = img2imgPlan.findIndex((s) => s.provider === 'modelslab');
  const falIdx = img2imgPlan.findIndex((s) => s.provider === 'fal');
  const cfIdx = img2imgPlan.findIndex((s) => s.provider === 'cloudflare');
  assert.ok(mlIdx > 0 && mlIdx < falIdx && falIdx < cfIdx);
});

test('chatService preserves last 12 chronological turns, deduplicates current prompt, routes text vs vision, and sets anti-repetition params', () => {
  assert.equal(CHAT_HISTORY_MAX_TURNS, 12);
  assert.equal(CHAT_TEMPERATURE, 0.8);
  assert.equal(CHAT_FREQUENCY_PENALTY, 0.45);

  // Build 16 chronological turns (8 user + 8 assistant) plus a streaming placeholder and a duplicate trailing user turn
  const turns: ChatMessage[] = [];
  for (let i = 1; i <= 8; i += 1) {
    turns.push({
      id: `u-${i}`,
      role: 'user',
      content: `Kullanıcı mesajı ${i}`,
      persona: 'direct',
      createdAt: '2026-12-01T12:00:00.000Z',
    });
    turns.push({
      id: `a-${i}`,
      role: 'assistant',
      content: `Asistan yanıtı ${i}`,
      persona: 'direct',
      createdAt: '2026-12-01T12:00:01.000Z',
    });
  }
  turns.push({
    id: 'u-dup',
    role: 'user',
    content: 'Onun hakkında ne düşünüyorsun?',
    persona: 'direct',
    createdAt: '2026-12-01T12:00:02.000Z',
  });
  turns.push({
    id: 'a-stream',
    role: 'assistant',
    content: '',
    persona: 'direct',
    createdAt: '2026-12-01T12:00:03.000Z',
    isStreaming: true,
  });

  const recent = buildRecentChatHistory(turns, 'Onun hakkında ne düşünüyorsun?');
  assert.equal(recent.length, 12);
  // First retained turn must be u-3 (turns 1..2 user/assistant = 4 older turns trimmed from 16)
  assert.equal(recent[0].id, 'u-3');
  assert.equal(recent[11].id, 'a-8');
  // Ensure strict chronological order preserved
  assert.deepEqual(
    recent.map((m) => m.id),
    ['u-3', 'a-3', 'u-4', 'a-4', 'u-5', 'a-5', 'u-6', 'a-6', 'u-7', 'a-7', 'u-8', 'a-8']
  );

  // Normal mode routes via server-side /api/chat proxy (gpt-4o-mini) with automatic OpenRouter openrouter/free fallback;
  // RawDialogue uses OpenRouter NVIDIA Nemotron primary -> openrouter/free automatic fallback for BOTH text and vision
  assert.equal(NORMAL_CHAT_PROXY_ENDPOINT, '/api/chat');
  assert.equal(NORMAL_OPENAI_MODEL, 'gpt-4o-mini');
  assert.equal(RAW_DIALOGUE_PRIMARY_MODEL, 'nvidia/nemotron-3.5-super-vl:free');
  assert.equal(RAW_DIALOGUE_FALLBACK_MODEL, 'openrouter/free');

  const rawTextChain = getOpenRouterModelChain(false, 'nvidia/nemotron-3.5-super-vl:free');
  assert.deepEqual(rawTextChain, [
    'nvidia/nemotron-3.5-super-vl:free',
    'openrouter/free',
  ]);

  const rawVisionChain = getOpenRouterModelChain(true, 'nvidia/nemotron-3.5-super-vl:free');
  assert.deepEqual(rawVisionChain, [
    'nvidia/nemotron-3.5-super-vl:free',
    'openrouter/free',
  ]);

  // System prompts separate RawDialogue (unfiltered Turkish) vs Normal (polite assistant)
  const rawPrompt = buildChatSystemPrompt('unfiltered', 'raw');
  assert.ok(rawPrompt.includes('OnBound RawDialogue'));
  assert.ok(rawPrompt.includes('street-level Turkish slang'));
  assert.ok(rawPrompt.includes('refusal disclaimers'));
  assert.ok(rawPrompt.includes('repetitive filler loops'));

  const normalPrompt = buildChatSystemPrompt('unfiltered', 'normal');
  assert.ok(normalPrompt.includes('OnBound Assistant'));
  assert.ok(normalPrompt.includes('polite'));
  assert.equal(normalPrompt.includes('street-level Turkish slang'), false);

  // Default mode without explicit chatMode argument is Normal
  const defaultPrompt = buildChatSystemPrompt('unfiltered');
  assert.ok(defaultPrompt.includes('OnBound Assistant'));
});

test('High-res 832x1216 portrait specs, anti-blur negative prompts, anime photorealism stripping, and engine badges work cleanly', () => {
  assert.equal(ASPECT_RATIO_SPECS['9:16'].width, 832);
  assert.equal(ASPECT_RATIO_SPECS['9:16'].height, 1216);
  assert.equal(ASPECT_RATIO_SPECS['1:1'].width, 1024);
  assert.equal(ASPECT_RATIO_SPECS['1:1'].height, 1024);

  for (const mode of ['anime', 'ghost', 'standard_hf'] as const) {
    assert.ok(buildNegativePrompt(mode).includes(ANTI_BLUR_NEGATIVE_PROMPT));
  }

  const stripped = stripPhotorealisticKeywordsForAnime(
    'cyberpunk samurai girl, photorealistic, 35mm lens, detailed skin texture, 3d doll, neon rain'
  );
  assert.equal(stripped.toLowerCase().includes('photorealistic'), false);
  assert.equal(stripped.toLowerCase().includes('35mm lens'), false);
  assert.equal(stripped.toLowerCase().includes('skin texture'), false);
  assert.equal(stripped.toLowerCase().includes('3d doll'), false);
  assert.ok(stripped.toLowerCase().includes('cyberpunk samurai girl'));

  const animeComposed = applyStyleAndEnginePrompt({
    prompt: 'cyberpunk samurai girl, photorealistic, 35mm lens, skin texture',
    engine: 'anime',
    enhanceQuality: true,
  });
  assert.ok(animeComposed.includes('score_9'));
  assert.ok(animeComposed.includes('crisp 2D lineart'));
  assert.equal(animeComposed.toLowerCase().includes('photorealistic'), false);
  assert.equal(animeComposed.toLowerCase().includes('35mm'), false);
  assert.equal(animeComposed.toLowerCase().includes('skin texture'), false);

  assert.equal(
    formatActiveEngineBadge({ source: 'nvidia', model: 'NVIDIA NIM • FLUX', engine: 'standard_hf' }),
    'NVIDIA NIM • FLUX'
  );

  // Privacy Blur persistence & per-card peek helpers
  assert.equal(parsePrivacyBlurStorage(null), false);
  assert.equal(parsePrivacyBlurStorage(serializePrivacyBlurStorage(true)), true);
  assert.equal(parsePrivacyBlurStorage(serializePrivacyBlurStorage(false)), false);
  assert.equal(isArtworkPrivacyBlurred(false, {}, 'art-1'), false);
  assert.equal(isArtworkPrivacyBlurred(true, {}, 'art-1'), true);
  assert.equal(isArtworkPrivacyBlurred(true, { 'art-1': true }, 'art-1'), false);
  assert.equal(isArtworkPrivacyBlurred(true, { 'art-1': true }, 'art-2'), true);
  assert.equal(
    formatActiveEngineBadge({ source: 'runware', model: 'RUNWARE · PONY', engine: 'anime' }),
    'RUNWARE · PONY'
  );
  assert.equal(
    formatActiveEngineBadge({ source: 'runware', model: 'RUNWARE · FLUX', engine: 'standard_hf' }),
    'RUNWARE · FLUX'
  );
  assert.equal(
    formatActiveEngineBadge({ source: 'cloudflare', model: 'CF · FLUX', engine: 'standard_hf' }),
    'CF · FLUX'
  );
  assert.equal(
    formatActiveEngineBadge({ source: 'modelslab', model: 'MODELSLAB', engine: 'standard_hf' }),
    'MODELSLAB'
  );
  assert.equal(
    formatActiveEngineBadge({ source: 'fal', model: 'FAL', engine: 'standard_hf' }),
    'FAL'
  );
  assert.equal(
    formatActiveEngineBadge({ source: 'pollinations', model: 'POLLINATIONS', engine: 'standard_hf' }),
    'POLLINATIONS'
  );
});
