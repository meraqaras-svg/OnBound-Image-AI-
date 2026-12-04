import type { User } from 'firebase/auth';
import {
  Timestamp,
  addDoc,
  collection,
  deleteDoc,
  doc,
  enableNetwork,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { auth, db, firebaseConfig, firestoreDatabaseId } from '../lib/firebase';
import type {
  AdminUserRecord,
  GeneratedArtwork,
  MembershipTier,
  QualityTier,
  UserQuotaProfile,
} from '../types/studio';
import {
  applyDailyUsageReset,
  canManageUsers,
  createEmptyDailyUsage,
  getInitials,
  getTodayDateKey,
  isUnlimitedProfile,
  mapFirebaseErrorMessage,
  normalizeDailyUsage,
  normalizeTier,
  recordCelebrityPenaltyLocally,
  recordChatUsageLocally,
  recordImageUsageLocally,
} from '../utils/studioLogic';
import {
  type FirestoreRestDocument,
  buildFirestoreDocumentUrl,
  classifyFirestoreRestError,
  encodeArtworkToRestFields,
  encodeDailyUsageRestValue,
  encodeInitialProfileRestFields,
  parseAdminUserFromRestDoc,
  parseArtworkFromRestDoc,
  parseProfileFromRestDoc,
} from '../utils/firestoreRest';

const LOCAL_PROFILE_PREFIX = 'onbound_profile_cache_v2_';
const LOCAL_VAULT_PREFIX = 'onbound_vault_cache_v1_';
const LOCAL_DELETED_IDS_PREFIX = 'onbound_deleted_gallery_ids_v1_';
const LOCAL_ADMIN_USERS_KEY = 'onbound_admin_users_preview_v1';
const SDK_CONNECT_TIMEOUT_MS = 4500;

let preferRestTransport = false;

export function readDeletedArtworkIds(uid: string): string[] {
  if (typeof window === 'undefined' || !uid) return [];
  try {
    const raw = window.localStorage.getItem(`${LOCAL_DELETED_IDS_PREFIX}${uid}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
      : [];
  } catch {
    return [];
  }
}

export function recordDeletedArtworkId(uid: string, artworkId: string): string[] {
  if (typeof window === 'undefined' || !uid || !artworkId) return [];
  const next = Array.from(new Set([artworkId, ...readDeletedArtworkIds(uid)])).slice(0, 200);
  try {
    window.localStorage.setItem(`${LOCAL_DELETED_IDS_PREFIX}${uid}`, JSON.stringify(next));
  } catch {
    // Ignore storage restriction
  }
  return next;
}

function toEpochMs(value: unknown, fallbackMs: number): number {
  if (value instanceof Timestamp) return value.toMillis();
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (value && typeof (value as { toMillis?: () => number }).toMillis === 'function') {
    return (value as { toMillis: () => number }).toMillis();
  }
  return fallbackMs;
}

function readCachedProfile(uid: string): UserQuotaProfile | null {
  try {
    const raw = window.localStorage.getItem(`${LOCAL_PROFILE_PREFIX}${uid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as UserQuotaProfile;
    if (parsed && parsed.uid === uid && parsed.dailyUsage) {
      return applyDailyUsageReset(parsed).profile;
    }
    return null;
  } catch {
    return null;
  }
}

function writeCachedProfile(profile: UserQuotaProfile): void {
  try {
    window.localStorage.setItem(`${LOCAL_PROFILE_PREFIX}${profile.uid}`, JSON.stringify(profile));
  } catch {
    // Ignore storage restriction
  }
}

function readCachedVault(uid: string): GeneratedArtwork[] {
  try {
    const raw = window.localStorage.getItem(`${LOCAL_VAULT_PREFIX}${uid}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as GeneratedArtwork[];
    return Array.isArray(parsed)
      ? parsed.map((item) => ({
          ...item,
          qualityTier:
            item.qualityTier === 'high' || item.qualityTier === 'low' ? item.qualityTier : 'mid',
        }))
      : [];
  } catch {
    return [];
  }
}

function writeCachedVault(uid: string, items: GeneratedArtwork[]): void {
  try {
    window.localStorage.setItem(`${LOCAL_VAULT_PREFIX}${uid}`, JSON.stringify(items.slice(0, 36)));
  } catch {
    // Ignore storage quota errors
  }
}

function getPreviewSeedUsers(actor: UserQuotaProfile): AdminUserRecord[] {
  const today = getTodayDateKey();
  try {
    const stored = window.localStorage.getItem(LOCAL_ADMIN_USERS_KEY);
    if (stored) {
      const parsed = JSON.parse(stored) as AdminUserRecord[];
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.map((u) => ({
          ...u,
          dailyUsage: normalizeDailyUsage(u.dailyUsage),
        }));
      }
    }
  } catch {
    // Ignore
  }

  const seeded: AdminUserRecord[] = [
    {
      uid: actor.uid,
      email: actor.email,
      displayName: actor.displayName,
      tier: actor.tier,
      isAdmin: actor.isAdmin,
      isSuperAdmin: actor.isSuperAdmin,
      dailyUsage: actor.dailyUsage,
    },
    {
      uid: 'usr-selin-01',
      email: 'selin.kaya@onbound.studio',
      displayName: 'Selin Kaya',
      tier: 'low',
      isAdmin: false,
      isSuperAdmin: false,
      dailyUsage: { date: today, highImg: 1, midImg: 2, lowImg: 1, rawImg: 1, chatMsgs: 0 },
    },
    {
      uid: 'usr-demir-02',
      email: 'demir.yilmaz@onbound.studio',
      displayName: 'Demir Yılmaz',
      tier: 'mid',
      isAdmin: false,
      isSuperAdmin: false,
      dailyUsage: { date: today, highImg: 2, midImg: 1, lowImg: 0, rawImg: 1, chatMsgs: 18 },
    },
    {
      uid: 'usr-eren-03',
      email: 'eren.aksoy@onbound.studio',
      displayName: 'Eren Aksoy',
      tier: 'unlimited',
      isAdmin: true,
      isSuperAdmin: false,
      dailyUsage: { date: today, highImg: 6, midImg: 4, lowImg: 2, rawImg: 5, chatMsgs: 42 },
    },
  ];
  try {
    window.localStorage.setItem(LOCAL_ADMIN_USERS_KEY, JSON.stringify(seeded));
  } catch {
    // Ignore
  }
  return seeded;
}

function savePreviewUsers(users: AdminUserRecord[]): void {
  try {
    window.localStorage.setItem(LOCAL_ADMIN_USERS_KEY, JSON.stringify(users));
  } catch {
    // Ignore
  }
}

function buildFallbackProfile(user: User, firestoreSynced: boolean): UserQuotaProfile {
  const cached = readCachedProfile(user.uid);
  if (cached) {
    return { ...cached, firestoreSynced };
  }

  const now = Date.now();
  const displayName = user.displayName || user.email?.split('@')[0] || 'Operator';
  const email = user.email || 'operator@onbound.local';
  const isGoogle = user.providerData?.some((p) => p.providerId === 'google.com') ?? false;

  const created: UserQuotaProfile = {
    uid: user.uid,
    email,
    displayName,
    avatarInitials: getInitials(displayName),
    provider: isGoogle ? 'google' : 'password',
    tier: 'low',
    isAdmin: false,
    isSuperAdmin: false,
    dailyUsage: createEmptyDailyUsage(getTodayDateKey(now)),
    createdAtMs: now,
    firestoreSynced,
  };
  writeCachedProfile(created);
  return created;
}

function isOfflineOrTransportError(error: unknown): boolean {
  const msg = (error instanceof Error ? error.message : String(error)).toLowerCase();
  return (
    msg.includes('client is offline') ||
    msg.includes('unavailable') ||
    msg.includes('sdk_timeout') ||
    msg.includes('network')
  );
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('sdk_timeout')), timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

async function getDocWithReconnect(userRef: ReturnType<typeof doc>) {
  try {
    return await withTimeout(getDoc(userRef), SDK_CONNECT_TIMEOUT_MS);
  } catch (firstErr) {
    if (db && isOfflineOrTransportError(firstErr)) {
      await withTimeout(enableNetwork(db), 2000);
      return await withTimeout(getDoc(userRef), 3000);
    }
    throw firstErr;
  }
}

async function getActiveIdToken(explicitUser?: User): Promise<string | null> {
  const target = explicitUser ?? auth?.currentUser ?? null;
  if (!target) return null;
  try {
    return await target.getIdToken();
  } catch {
    return null;
  }
}

async function ensureUserQuotaProfileViaRest(user: User): Promise<{
  profile: UserQuotaProfile;
  warning?: { title: string; message: string };
}> {
  const projectId = firebaseConfig.projectId;
  const idToken = await getActiveIdToken(user);
  if (!projectId || !idToken) {
    return { profile: buildFallbackProfile(user, false) };
  }

  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const docUrl = buildFirestoreDocumentUrl(projectId, firestoreDatabaseId, `users/${user.uid}`);
  const headers = {
    Authorization: `Bearer ${idToken}`,
    'Content-Type': 'application/json',
  };

  const displayName = user.displayName || user.email?.split('@')[0] || 'Operator';
  const email = user.email || '';
  const provider: 'google' | 'password' =
    user.providerData?.some((p) => p.providerId === 'google.com') ? 'google' : 'password';

  try {
    const getResp = await fetch(docUrl, { method: 'GET', headers });

    if (getResp.ok) {
      const restDoc = (await getResp.json()) as FirestoreRestDocument;
      const loaded = parseProfileFromRestDoc(
        restDoc,
        { uid: user.uid, email, displayName, provider },
        now
      );
      const resetResult = applyDailyUsageReset(loaded, now);
      if (resetResult.didReset || !restDoc.fields?.dailyUsage || !restDoc.fields?.tier) {
        const patchUrl =
          `${docUrl}?updateMask.fieldPaths=dailyUsage` +
          `&updateMask.fieldPaths=tier` +
          `&updateMask.fieldPaths=displayName`;
        await fetch(patchUrl, {
          method: 'PATCH',
          headers,
          body: JSON.stringify({
            fields: {
              dailyUsage: encodeDailyUsageRestValue(resetResult.profile.dailyUsage),
              tier: { stringValue: resetResult.profile.tier },
              displayName: { stringValue: resetResult.profile.displayName },
            },
          }),
        }).catch(() => undefined);
      }

      preferRestTransport = true;
      writeCachedProfile(resetResult.profile);
      return { profile: resetResult.profile };
    }

    const errText = await getResp.text();
    const kind = classifyFirestoreRestError(getResp.status, errText);

    if (kind === 'document_not_found') {
      const createResp = await fetch(docUrl, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          fields: encodeInitialProfileRestFields(email, displayName, nowIso),
        }),
      });
      if (createResp.ok) {
        preferRestTransport = true;
        const fresh = buildFallbackProfile(user, true);
        writeCachedProfile(fresh);
        return { profile: fresh };
      }
      const createErr = await createResp.text();
      const createKind = classifyFirestoreRestError(createResp.status, createErr);
      return {
        profile: buildFallbackProfile(user, false),
        warning:
          createKind === 'permission_denied'
            ? mapFirebaseErrorMessage('permission-denied')
            : mapFirebaseErrorMessage('client is offline'),
      };
    }

    if (kind === 'permission_denied') {
      return {
        profile: buildFallbackProfile(user, false),
        warning: mapFirebaseErrorMessage('permission-denied'),
      };
    }

    if (kind === 'database_not_found' || kind === 'api_disabled') {
      return {
        profile: buildFallbackProfile(user, false),
        warning: {
          title: 'Firestore Veritabanı Bulunamadı / Database Not Created',
          message:
            'Bu Firebase projesinde Firestore Database henüz oluşturulmamış görünüyor. Firebase Console → Build → Firestore Database → Create database adımlarını tamamlayın; şu an yerel önbellekle çalışıyorsunuz.',
        },
      };
    }

    return {
      profile: buildFallbackProfile(user, false),
      warning: mapFirebaseErrorMessage('client is offline'),
    };
  } catch {
    return {
      profile: buildFallbackProfile(user, false),
      warning: mapFirebaseErrorMessage('client is offline'),
    };
  }
}

export async function ensureUserQuotaProfile(user: User): Promise<{
  profile: UserQuotaProfile;
  warning?: { title: string; message: string };
}> {
  if (!db) {
    return { profile: buildFallbackProfile(user, false) };
  }

  if (preferRestTransport) {
    return ensureUserQuotaProfileViaRest(user);
  }

  const userRef = doc(db, 'users', user.uid);
  const now = Date.now();
  const today = getTodayDateKey(now);

  try {
    const snap = await getDocWithReconnect(userRef);
    const displayName = user.displayName || user.email?.split('@')[0] || 'Operator';

    if (!snap.exists()) {
      const initialUsage = createEmptyDailyUsage(today);
      const initialDoc = {
        email: user.email || '',
        displayName,
        tier: 'low' as MembershipTier,
        isAdmin: false,
        isSuperAdmin: false,
        dailyUsage: initialUsage,
        createdAt: serverTimestamp(),
      };

      await withTimeout(setDoc(userRef, initialDoc, { merge: true }), SDK_CONNECT_TIMEOUT_MS);
      const fresh = buildFallbackProfile(user, true);
      writeCachedProfile(fresh);
      return { profile: fresh };
    }

    const data = snap.data() as Record<string, unknown>;
    const resolvedName =
      typeof data.displayName === 'string' && data.displayName.trim()
        ? data.displayName.trim()
        : displayName;
    const isGoogle = user.providerData?.some((p) => p.providerId === 'google.com') ?? false;
    const isAdmin = data.isAdmin === true;
    const isSuperAdmin = data.isSuperAdmin === true;
    const tier = normalizeTier(
      data.tier ?? (isAdmin || isSuperAdmin ? 'unlimited' : 'low')
    );

    const rawUsage = data.dailyUsage as Record<string, unknown> | undefined;
    const rawUsageDate = typeof rawUsage?.date === 'string' ? rawUsage.date : '';
    const dailyUsage = normalizeDailyUsage(data.dailyUsage, now);

    const loadedProfile: UserQuotaProfile = {
      uid: user.uid,
      email: typeof data.email === 'string' && data.email ? data.email : user.email || '',
      displayName: resolvedName,
      avatarInitials: getInitials(resolvedName),
      provider: isGoogle ? 'google' : 'password',
      tier,
      isAdmin,
      isSuperAdmin,
      dailyUsage,
      createdAtMs: toEpochMs(data.createdAt, now),
      firestoreSynced: true,
    };

    // Persist dailyUsage reset or schema migration when date changed or fields were missing
    if (rawUsageDate !== today || !data.tier || !data.displayName) {
      try {
        await withTimeout(
          updateDoc(userRef, {
            displayName: resolvedName,
            tier,
            dailyUsage,
          }),
          SDK_CONNECT_TIMEOUT_MS
        );
      } catch (resetErr) {
        console.warn('[ONBOUND Firestore] Daily usage sync skipped:', resetErr);
      }
    }

    writeCachedProfile(loadedProfile);
    return { profile: loadedProfile };
  } catch (error) {
    if (isOfflineOrTransportError(error)) {
      console.warn('[ONBOUND Firestore] Switching to REST transport fallback:', error);
      return ensureUserQuotaProfileViaRest(user);
    }

    console.warn('[ONBOUND Firestore] Using local profile cache:', error);
    const errMsg = error instanceof Error ? error.message : String(error);
    const mapped = mapFirebaseErrorMessage(errMsg);
    return {
      profile: buildFallbackProfile(user, false),
      warning: {
        title: mapped.title,
        message: mapped.message,
      },
    };
  }
}

async function persistDailyUsage(profile: UserQuotaProfile): Promise<void> {
  writeCachedProfile(profile);
  if (!profile.firestoreSynced) return;

  if (preferRestTransport || !db) {
    const idToken = await getActiveIdToken();
    if (idToken && firebaseConfig.projectId) {
      const patchUrl =
        `${buildFirestoreDocumentUrl(firebaseConfig.projectId, firestoreDatabaseId, `users/${profile.uid}`)}` +
        `?updateMask.fieldPaths=dailyUsage`;
      await fetch(patchUrl, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${idToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          fields: {
            dailyUsage: encodeDailyUsageRestValue(profile.dailyUsage),
          },
        }),
      }).catch(() => undefined);
    }
    return;
  }

  try {
    const userRef = doc(db, 'users', profile.uid);
    await withTimeout(
      updateDoc(userRef, { dailyUsage: profile.dailyUsage }),
      SDK_CONNECT_TIMEOUT_MS
    );
  } catch (error) {
    if (isOfflineOrTransportError(error)) {
      preferRestTransport = true;
      const idToken = await getActiveIdToken();
      if (idToken && firebaseConfig.projectId) {
        const patchUrl =
          `${buildFirestoreDocumentUrl(firebaseConfig.projectId, firestoreDatabaseId, `users/${profile.uid}`)}` +
          `?updateMask.fieldPaths=dailyUsage`;
        await fetch(patchUrl, {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${idToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            fields: {
              dailyUsage: encodeDailyUsageRestValue(profile.dailyUsage),
            },
          }),
        }).catch(() => undefined);
      }
    }
  }
}

export async function consumeImageGenerationUsage(
  profile: UserQuotaProfile,
  qualityTier: QualityTier
): Promise<UserQuotaProfile> {
  if (isUnlimitedProfile(profile)) return profile;
  const updated = recordImageUsageLocally(profile, qualityTier);
  await persistDailyUsage(updated);
  return updated;
}

export async function consumeChatMessageUsage(
  profile: UserQuotaProfile
): Promise<UserQuotaProfile> {
  if (isUnlimitedProfile(profile)) return profile;
  const updated = recordChatUsageLocally(profile);
  await persistDailyUsage(updated);
  return updated;
}

export async function applyCelebrityPenaltyUsage(
  profile: UserQuotaProfile,
  qualityTier: QualityTier,
  penaltyCredits: number = 2
): Promise<UserQuotaProfile> {
  if (isUnlimitedProfile(profile)) return profile;
  const updated = recordCelebrityPenaltyLocally(profile, qualityTier, penaltyCredits);
  await persistDailyUsage(updated);
  return updated;
}

// --- Super-Admin User Management (Strictly restricted to isSuperAdmin === true) ---

async function listUsersViaRest(): Promise<AdminUserRecord[] | null> {
  const idToken = await getActiveIdToken();
  if (!idToken || !firebaseConfig.projectId) return null;

  try {
    const url = `${buildFirestoreDocumentUrl(
      firebaseConfig.projectId,
      firestoreDatabaseId,
      'users'
    )}?pageSize=200`;
    const resp = await fetch(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (!resp.ok) return null;
    const json = (await resp.json()) as { documents?: FirestoreRestDocument[] };
    const docs = Array.isArray(json.documents) ? json.documents : [];
    return docs.map((d) => parseAdminUserFromRestDoc(d));
  } catch {
    return null;
  }
}

export async function listAllUsersForSuperAdmin(
  actor: UserQuotaProfile
): Promise<AdminUserRecord[]> {
  if (!canManageUsers(actor)) {
    throw new Error('Only Super-Admin accounts can access user management.');
  }

  if (!db || !actor.firestoreSynced) {
    return getPreviewSeedUsers(actor);
  }

  if (preferRestTransport) {
    const restUsers = await listUsersViaRest();
    return restUsers && restUsers.length > 0 ? restUsers : getPreviewSeedUsers(actor);
  }

  try {
    const snap = await withTimeout(getDocs(collection(db, 'users')), SDK_CONNECT_TIMEOUT_MS);
    const records: AdminUserRecord[] = snap.docs.map((docSnap) => {
      const d = docSnap.data() as Record<string, unknown>;
      const email = typeof d.email === 'string' ? d.email : '';
      const displayName =
        typeof d.displayName === 'string' && d.displayName.trim()
          ? d.displayName.trim()
          : email.split('@')[0] || 'Operator';
      const isAdmin = d.isAdmin === true;
      const isSuperAdmin = d.isSuperAdmin === true;
      const tier = normalizeTier(d.tier ?? (isAdmin || isSuperAdmin ? 'unlimited' : 'low'));

      return {
        uid: docSnap.id,
        email,
        displayName,
        tier,
        isAdmin,
        isSuperAdmin,
        dailyUsage: normalizeDailyUsage(d.dailyUsage),
      };
    });

    if (records.length > 0) {
      return records;
    }
    return getPreviewSeedUsers(actor);
  } catch (error) {
    if (isOfflineOrTransportError(error)) {
      preferRestTransport = true;
      const restUsers = await listUsersViaRest();
      if (restUsers && restUsers.length > 0) return restUsers;
    }
    return getPreviewSeedUsers(actor);
  }
}

export async function updateUserPermissionsAsSuperAdmin(
  actor: UserQuotaProfile,
  targetUid: string,
  updates: { tier?: MembershipTier; isAdmin?: boolean; isSuperAdmin?: boolean }
): Promise<void> {
  if (!canManageUsers(actor)) {
    throw new Error('Only Super-Admin accounts can modify user permissions.');
  }

  const effectiveUpdates = {
    tier: updates.isSuperAdmin === true ? 'unlimited' : updates.tier,
    isAdmin: updates.isSuperAdmin === true ? true : updates.isAdmin,
    isSuperAdmin: updates.isSuperAdmin,
  };

  // Always update preview cache if present
  const existingPreview = getPreviewSeedUsers(actor);
  const nextPreview = existingPreview.map((u) =>
    u.uid === targetUid
      ? {
          ...u,
          tier: effectiveUpdates.tier ?? u.tier,
          isAdmin: effectiveUpdates.isAdmin !== undefined ? effectiveUpdates.isAdmin : u.isAdmin,
          isSuperAdmin:
            effectiveUpdates.isSuperAdmin !== undefined
              ? effectiveUpdates.isSuperAdmin
              : u.isSuperAdmin,
        }
      : u
  );
  savePreviewUsers(nextPreview);

  if (!db || !actor.firestoreSynced) {
    return;
  }

  const patchFields: Record<string, unknown> = {};
  const maskParams: string[] = [];
  const restFields: Record<string, { stringValue?: string; booleanValue?: boolean }> = {};

  if (effectiveUpdates.tier !== undefined) {
    patchFields.tier = effectiveUpdates.tier;
    maskParams.push('updateMask.fieldPaths=tier');
    restFields.tier = { stringValue: effectiveUpdates.tier };
  }
  if (effectiveUpdates.isAdmin !== undefined) {
    patchFields.isAdmin = effectiveUpdates.isAdmin;
    maskParams.push('updateMask.fieldPaths=isAdmin');
    restFields.isAdmin = { booleanValue: effectiveUpdates.isAdmin };
  }
  if (effectiveUpdates.isSuperAdmin !== undefined) {
    patchFields.isSuperAdmin = effectiveUpdates.isSuperAdmin;
    maskParams.push('updateMask.fieldPaths=isSuperAdmin');
    restFields.isSuperAdmin = { booleanValue: effectiveUpdates.isSuperAdmin };
  }

  if (maskParams.length === 0) return;

  if (preferRestTransport) {
    const idToken = await getActiveIdToken();
    if (idToken && firebaseConfig.projectId) {
      const url = `${buildFirestoreDocumentUrl(
        firebaseConfig.projectId,
        firestoreDatabaseId,
        `users/${encodeURIComponent(targetUid)}`
      )}?${maskParams.join('&')}`;
      await fetch(url, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${idToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ fields: restFields }),
      });
    }
    return;
  }

  try {
    await withTimeout(updateDoc(doc(db, 'users', targetUid), patchFields), SDK_CONNECT_TIMEOUT_MS);
  } catch (error) {
    if (isOfflineOrTransportError(error)) {
      preferRestTransport = true;
      const idToken = await getActiveIdToken();
      if (idToken && firebaseConfig.projectId) {
        const url = `${buildFirestoreDocumentUrl(
          firebaseConfig.projectId,
          firestoreDatabaseId,
          `users/${encodeURIComponent(targetUid)}`
        )}?${maskParams.join('&')}`;
        await fetch(url, {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${idToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ fields: restFields }),
        });
      }
      return;
    }
    throw error;
  }
}

// --- Vault Generations ---

async function loadVaultGenerationsViaRest(uid: string): Promise<GeneratedArtwork[]> {
  const idToken = await getActiveIdToken();
  if (!idToken || !firebaseConfig.projectId) return readCachedVault(uid);

  try {
    const url = `${buildFirestoreDocumentUrl(
      firebaseConfig.projectId,
      firestoreDatabaseId,
      `users/${uid}/generations`
    )}?pageSize=40&orderBy=createdAt%20desc`;
    const resp = await fetch(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (!resp.ok) return readCachedVault(uid);
    const json = (await resp.json()) as { documents?: FirestoreRestDocument[] };
    const docs = Array.isArray(json.documents) ? json.documents : [];
    const items = docs.map((d) => parseArtworkFromRestDoc(d));
    if (items.length > 0) {
      writeCachedVault(uid, items);
      return items;
    }
    return readCachedVault(uid);
  } catch {
    return readCachedVault(uid);
  }
}

export async function loadVaultGenerations(uid: string): Promise<GeneratedArtwork[]> {
  if (!db) return readCachedVault(uid);
  if (preferRestTransport) return loadVaultGenerationsViaRest(uid);

  try {
    const genCol = collection(db, 'users', uid, 'generations');
    const q = query(genCol, orderBy('createdAt', 'desc'), limit(40));
    const snapshot = await withTimeout(getDocs(q), SDK_CONNECT_TIMEOUT_MS);

    const items: GeneratedArtwork[] = snapshot.docs.map((docSnap) => {
      const d = docSnap.data();
      const createdAtMs = toEpochMs(d.createdAt, Date.now());
      const qualityRaw = String(d.qualityTier ?? 'mid');
      const qualityTier: QualityTier =
        qualityRaw === 'high' || qualityRaw === 'low' ? qualityRaw : 'mid';
      return {
        id: docSnap.id,
        prompt: String(d.prompt ?? ''),
        enhancedPrompt: typeof d.enhancedPrompt === 'string' ? d.enhancedPrompt : undefined,
        imageUrl: String(d.imageUrl ?? ''),
        aspectRatio: d.aspectRatio === '1:1' || d.aspectRatio === '9:16' ? d.aspectRatio : '16:9',
        width: typeof d.width === 'number' ? d.width : 1024,
        height: typeof d.height === 'number' ? d.height : 1024,
        engine:
          d.engine === 'anime' || d.engine === 'ghost' ? d.engine : 'standard_hf',
        qualityTier,
        model: String(d.model ?? 'FLUX.1-DEV'),
        safetyOff: d.safetyOff !== false,
        seed: typeof d.seed === 'number' ? d.seed : 100001,
        latencyMs: typeof d.latencyMs === 'number' ? d.latencyMs : 1200,
        createdAt: new Date(createdAtMs).toISOString(),
        source:
          d.source === 'nvidia' ||
          d.source === 'runware' ||
          d.source === 'modelslab' ||
          d.source === 'cloudflare' ||
          d.source === 'pollinations' ||
          d.source === 'fal' ||
          d.source === 'hf'
            ? d.source
            : 'preview',
      };
    });

    if (items.length > 0) {
      writeCachedVault(uid, items);
      return items;
    }
    return readCachedVault(uid);
  } catch (error) {
    if (isOfflineOrTransportError(error)) {
      preferRestTransport = true;
      return loadVaultGenerationsViaRest(uid);
    }
    console.warn('[ONBOUND Firestore] Vault loaded from local cache:', error);
    return readCachedVault(uid);
  }
}

async function saveGenerationToVaultViaRest(
  uid: string,
  artwork: GeneratedArtwork,
  safeImageUrl: string,
  cachedWithoutCurrent: GeneratedArtwork[]
): Promise<GeneratedArtwork> {
  const idToken = await getActiveIdToken();
  if (!idToken || !firebaseConfig.projectId) return artwork;

  try {
    const url = buildFirestoreDocumentUrl(
      firebaseConfig.projectId,
      firestoreDatabaseId,
      `users/${uid}/generations`
    );
    const resp = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        fields: encodeArtworkToRestFields(artwork, safeImageUrl, new Date().toISOString()),
      }),
    });
    if (!resp.ok) return artwork;
    const createdDoc = (await resp.json()) as FirestoreRestDocument;
    const newId = createdDoc.name ? createdDoc.name.split('/').pop() || artwork.id : artwork.id;
    const saved = { ...artwork, id: newId };
    writeCachedVault(uid, [saved, ...cachedWithoutCurrent]);
    return saved;
  } catch {
    return artwork;
  }
}

async function resolvePersistableImageUrl(imageUrl: string): Promise<string> {
  if (!imageUrl) return '';
  if (imageUrl.startsWith('blob:')) {
    try {
      const resp = await fetch(imageUrl);
      const blob = await resp.blob();
      if (blob.size > 500_000) return '';
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(String(reader.result || ''));
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
      return dataUrl.length <= 680_000 ? dataUrl : '';
    } catch {
      return '';
    }
  }
  if (imageUrl.startsWith('data:') && imageUrl.length > 680_000) {
    return '';
  }
  return imageUrl;
}

export async function saveGenerationToVault(
  uid: string,
  artwork: GeneratedArtwork
): Promise<GeneratedArtwork> {
  const persistableUrl = await resolvePersistableImageUrl(artwork.imageUrl);
  const persistableArtwork = persistableUrl ? { ...artwork, imageUrl: persistableUrl } : artwork;

  const cached = readCachedVault(uid).filter((item) => item.id !== artwork.id);
  if (persistableUrl) {
    writeCachedVault(uid, [persistableArtwork, ...cached]);
  }

  if (!persistableUrl) return artwork;

  if (preferRestTransport || !db) {
    const saved = await saveGenerationToVaultViaRest(
      uid,
      persistableArtwork,
      persistableUrl,
      cached
    );
    return { ...artwork, id: saved.id };
  }

  try {
    const genCol = collection(db, 'users', uid, 'generations');
    const docRef = await withTimeout(
      addDoc(genCol, {
        prompt: artwork.prompt.slice(0, 2000),
        enhancedPrompt: artwork.enhancedPrompt ? artwork.enhancedPrompt.slice(0, 2500) : null,
        imageUrl: persistableUrl,
        aspectRatio: artwork.aspectRatio,
        width: artwork.width,
        height: artwork.height,
        engine: artwork.engine,
        qualityTier: artwork.qualityTier,
        model: artwork.model,
        safetyOff: artwork.safetyOff,
        seed: artwork.seed,
        latencyMs: artwork.latencyMs,
        source: artwork.source,
        createdAt: serverTimestamp(),
      }),
      SDK_CONNECT_TIMEOUT_MS
    );
    const savedForCache = { ...persistableArtwork, id: docRef.id };
    writeCachedVault(uid, [savedForCache, ...cached]);
    return { ...artwork, id: docRef.id };
  } catch (error) {
    if (isOfflineOrTransportError(error)) {
      preferRestTransport = true;
      const saved = await saveGenerationToVaultViaRest(
        uid,
        persistableArtwork,
        persistableUrl,
        cached
      );
      return { ...artwork, id: saved.id };
    }
    console.warn('[ONBOUND Firestore] Saved generation to local Vault cache:', error);
    return artwork;
  }
}

export async function deleteGenerationFromVault(uid: string, generationId: string): Promise<void> {
  recordDeletedArtworkId(uid, generationId);
  const remaining = readCachedVault(uid).filter((item) => item.id !== generationId);
  writeCachedVault(uid, remaining);

  if (preferRestTransport || !db) {
    const idToken = await getActiveIdToken();
    if (idToken && firebaseConfig.projectId) {
      const url = buildFirestoreDocumentUrl(
        firebaseConfig.projectId,
        firestoreDatabaseId,
        `users/${uid}/generations/${encodeURIComponent(generationId)}`
      );
      await fetch(url, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${idToken}` },
      }).catch(() => undefined);
    }
    return;
  }

  try {
    await withTimeout(
      deleteDoc(doc(db, 'users', uid, 'generations', generationId)),
      SDK_CONNECT_TIMEOUT_MS
    );
  } catch (error) {
    if (isOfflineOrTransportError(error)) {
      preferRestTransport = true;
      const idToken = await getActiveIdToken();
      if (idToken && firebaseConfig.projectId) {
        const url = buildFirestoreDocumentUrl(
          firebaseConfig.projectId,
          firestoreDatabaseId,
          `users/${uid}/generations/${encodeURIComponent(generationId)}`
        );
        await fetch(url, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${idToken}` },
        }).catch(() => undefined);
      }
      return;
    }
    console.warn('[ONBOUND Firestore] Vault deletion applied locally:', error);
  }
}
