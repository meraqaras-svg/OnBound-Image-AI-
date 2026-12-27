import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import type {
  AspectRatio,
  ChatImageAttachment,
  ChatMessage,
  ChatMode,
  ChatSessionArchive,
  GeneratedArtwork,
  GenerationProgress,
  ImageEngineMode,
  PendingVisualGeneration,
  PersonaIntensity,
  QualityTier,
  StdStyleSubMode,
  ToastNotice,
  UserQuotaProfile,
  WorkspaceMode,
} from './types/studio';
import {
  AGE_GATE_STORAGE_KEY,
  DAILY_LIMITS,
  PRIVACY_BLUR_STORAGE_KEY,
  addArtworkToGallery,
  canGenerateImage,
  canManageUsers,
  createEmptyDailyUsage,
  getChatAccessState,
  getTodayDateKey,
  parseAgeGateStorage,
  parseAutostartRole,
  parsePrivacyBlurStorage,
  removeArtworkFromGallery,
  serializeAgeGateStorage,
  serializePrivacyBlurStorage,
  shouldBypassGatesForTest,
  validatePrompt,
} from './utils/studioLogic';
import { getEngineDisplayLabel } from './utils/promptQuality';
import {
  compressImageBlobToAttachment,
  compressImageUrlToAttachment,
} from './utils/imageAttachment';
import { downloadArtworkImage, shareArtworkImage } from './utils/imageExport';
import { SUPERADMIN_PROMOTION_WARNING } from './utils/celebrityGuard';
import {
  consumePendingRedirectResult,
  signOutFirebase,
  subscribeFirebaseAuth,
  type AuthActionError,
} from './lib/firebase';
import {
  consumeChatMessageUsage,
  consumeImageGenerationUsage,
  deleteGenerationFromVault,
  ensureUserQuotaProfile,
  loadVaultGenerations,
  readDeletedArtworkIds,
  recordDeletedArtworkId,
  saveGenerationToVault,
} from './services/firestoreService';
import { enhanceVisualPrompt } from './services/promptEnhancer';
import {
  INITIAL_STUDIO_GALLERY,
  SERVER_BUSY_TIMEOUT_MESSAGE,
  generateDualEngineImage,
  isGenerationCancelledError,
} from './services/imageService';
import { INITIAL_DIALOGUE_MESSAGES, streamRawDialogue } from './services/chatService';
import { AgeGateOverlay } from './components/AgeGateOverlay';
import { AmbientAuthScreen } from './components/AmbientAuthScreen';
import { TopBar } from './components/TopBar';
import { SidebarDrawer } from './components/SidebarDrawer';
import { VisualStudio } from './components/VisualStudio';
import { RawDialogue } from './components/RawDialogue';
import { UnifiedCommandBar } from './components/UnifiedCommandBar';
import { VaultDrawer } from './components/VaultDrawer';
import { ImageInspectionModal } from './components/ImageInspectionModal';
import { AdminPowerModal } from './components/AdminPowerModal';
import { ToastStack } from './components/ToastStack';
import { TelemetryBar } from './components/TelemetryBar';

const VIEW_SPRING = { type: 'spring' as const, stiffness: 380, damping: 32 };

function isAutostartPreview(): boolean {
  if (typeof window === 'undefined') return false;
  return shouldBypassGatesForTest(window.location.search);
}

function shouldSeedSampleSession(): boolean {
  if (typeof window === 'undefined') return false;
  return new URLSearchParams(window.location.search).get('seedSession') === '1';
}

function readInitialAgeGate(): boolean {
  if (typeof window === 'undefined') return false;
  if (isAutostartPreview()) return true;
  try {
    return parseAgeGateStorage(window.localStorage.getItem(AGE_GATE_STORAGE_KEY));
  } catch {
    return false;
  }
}

function readInitialPrivacyBlur(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return parsePrivacyBlurStorage(window.localStorage.getItem(PRIVACY_BLUR_STORAGE_KEY));
  } catch {
    return false;
  }
}

function createAutostartProfile(): UserQuotaProfile {
  const now = Date.now();
  const role =
    typeof window !== 'undefined' ? parseAutostartRole(window.location.search) : 'low';
  const tier = role === 'superadmin' || role === 'admin' ? 'unlimited' : role;
  const isAdmin = role === 'admin' || role === 'superadmin';
  const isSuperAdmin = role === 'superadmin';
  const displayName =
    role === 'superadmin'
      ? 'Super Admin'
      : role === 'admin'
        ? 'Regular Admin'
        : role === 'mid'
          ? 'Mid Operator'
          : 'Operator';

  return {
    uid: `autostart-${role}`,
    email: `${role}@unbound.ai`,
    displayName,
    avatarInitials:
      role === 'superadmin' ? 'SA' : role === 'admin' ? 'AD' : role === 'mid' ? 'MO' : 'OP',
    provider: 'google',
    tier,
    isAdmin,
    isSuperAdmin,
    dailyUsage: createEmptyDailyUsage(getTodayDateKey(now)),
    createdAtMs: now,
    firestoreSynced: false,
  };
}

export default function App() {
  const autostart = isAutostartPreview();

  const [gateAccepted, setGateAccepted] = useState<boolean>(readInitialAgeGate);
  const [authReady, setAuthReady] = useState<boolean>(autostart);
  const [profile, setProfile] = useState<UserQuotaProfile | null>(
    autostart ? createAutostartProfile() : null
  );
  const [redirectAuthError, setRedirectAuthError] = useState<AuthActionError | null>(null);

  const [activeMode, setActiveMode] = useState<WorkspaceMode>('visual');
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isVaultOpen, setIsVaultOpen] = useState(false);
  const [isAdminPowerOpen, setIsAdminPowerOpen] = useState(false);
  const [inspectedArtwork, setInspectedArtwork] = useState<GeneratedArtwork | null>(null);
  const [toasts, setToasts] = useState<ToastNotice[]>([]);

  // Workspace Settings
  const [defaultAspectRatio, setDefaultAspectRatio] = useState<AspectRatio>('16:9');
  const [promptEnhancerEnabled, setPromptEnhancerEnabled] = useState(true);
  const [isWindowBlurred, setIsWindowBlurred] = useState(false);
  const [privacyBlur, setPrivacyBlur] = useState<boolean>(readInitialPrivacyBlur);
  const [peekedArtworkIds, setPeekedArtworkIds] = useState<Record<string, boolean>>({});

  // Visual Studio: Separate active session feed (starts empty so Image|Chat switcher appears) from saved Vault archive
  const initialUid = autostart ? createAutostartProfile().uid : '';
  const initialDeletedSet = new Set(readDeletedArtworkIds(initialUid));
  const initialVisibleSeed = INITIAL_STUDIO_GALLERY.filter((item) => !initialDeletedSet.has(item.id));

  const [sessionImages, setSessionImages] = useState<GeneratedArtwork[]>(() =>
    shouldSeedSampleSession() ? initialVisibleSeed : []
  );
  const [vault, setVault] = useState<GeneratedArtwork[]>(initialVisibleSeed);
  const [activeArtworkId, setActiveArtworkId] = useState<string | null>(
    initialVisibleSeed[0]?.id ?? null
  );
  const [visualPrompt, setVisualPrompt] = useState('');
  const [visualError, setVisualError] = useState<string | null>(null);
  const [visualReference, setVisualReference] = useState<ChatImageAttachment | null>(null);
  const [isAttachingReference, setIsAttachingReference] = useState(false);
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>('16:9');
  const [engineMode, setEngineMode] = useState<ImageEngineMode>('standard_hf');
  const [styleSubMode, setStyleSubMode] = useState<StdStyleSubMode>('general');
  const [qualityTier, setQualityTier] = useState<QualityTier>('high');
  const [isGenerating, setIsGenerating] = useState(false);
  const [pendingGeneration, setPendingGeneration] = useState<PendingVisualGeneration | null>(null);
  const [genProgress, setGenProgress] = useState<GenerationProgress | null>(null);
  const generationAbortRef = useRef<AbortController | null>(null);

  // Dialogue State (defaults to Normal mode; strictly text-and-image based; prior sessions archived in sidebar Geçmiş)
  const [chatMode, setChatMode] = useState<ChatMode>('normal');
  const [messages, setMessages] = useState<ChatMessage[]>(INITIAL_DIALOGUE_MESSAGES);
  const [chatArchives, setChatArchives] = useState<ChatSessionArchive[]>([]);
  const [dialogueInput, setDialogueInput] = useState('');
  const [dialogueError, setDialogueError] = useState<string | null>(null);
  const [chatAttachment, setChatAttachment] = useState<ChatImageAttachment | null>(null);
  const [isAttachingImage, setIsAttachingImage] = useState(false);
  const [persona, setPersona] = useState<PersonaIntensity>('unfiltered');
  const [isStreaming, setIsStreaming] = useState(false);

  const lastSuperAdminStateRef = useRef<boolean>(Boolean(profile?.isSuperAdmin));

  const pushToast = useCallback((tone: ToastNotice['tone'], title: string, message: string) => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [{ id, tone, title, message }, ...prev].slice(0, 4));
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 5400);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // Present cautionary warning whenever an account is promoted to Superadmin
  useEffect(() => {
    const isNowSuperAdmin = Boolean(profile?.isSuperAdmin);
    if (isNowSuperAdmin && !lastSuperAdminStateRef.current) {
      pushToast(
        'warning',
        'Superadmin Access Granted',
        SUPERADMIN_PROMOTION_WARNING
      );
    }
    lastSuperAdminStateRef.current = isNowSuperAdmin;
  }, [profile?.isSuperAdmin, pushToast]);

  // GHOST Anti-Peek Window Blur / Tab Visibility Listener
  useEffect(() => {
    const handleBlur = () => setIsWindowBlurred(true);
    const handleFocus = () => setIsWindowBlurred(false);
    const handleVisibility = () => setIsWindowBlurred(document.hidden);

    window.addEventListener('blur', handleBlur);
    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('blur', handleBlur);
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  // Firebase Auth listener + resilient Firestore profile & vault hydration
  useEffect(() => {
    if (autostart) return;

    let active = true;

    void consumePendingRedirectResult().then((res) => {
      if (active && res.error) {
        setRedirectAuthError(res.error);
      }
    });

    const unsubscribe = subscribeFirebaseAuth((fbUser) => {
      if (!active) return;

      if (!fbUser) {
        setProfile(null);
        setAuthReady(true);
        return;
      }

      void (async () => {
        try {
          const { profile: hydrated, warning } = await ensureUserQuotaProfile(fbUser);
          if (!active) return;
          setProfile(hydrated);
          setAuthReady(true);

          if (warning) {
            pushToast('warning', warning.title, warning.message);
          }

          const savedItems = await loadVaultGenerations(fbUser.uid);
          if (!active) return;
          const deletedSet = new Set(readDeletedArtworkIds(fbUser.uid));
          const filteredSaved = savedItems.filter((item) => !deletedSet.has(item.id));
          if (filteredSaved.length > 0) {
            setVault(filteredSaved);
            setActiveArtworkId(filteredSaved[0].id);
          } else {
            const filteredSeed = INITIAL_STUDIO_GALLERY.filter((item) => !deletedSet.has(item.id));
            setVault(filteredSeed);
            setActiveArtworkId(filteredSeed[0]?.id ?? null);
          }
        } catch (err) {
          console.warn('[UNBOUND] Profile hydration fallback:', err);
          if (active) {
            setAuthReady(true);
          }
        }
      })();
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [autostart, pushToast]);

  // Cancel any stray browser speech synthesis on unmount
  useEffect(() => {
    return () => {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // Ignore in restricted environments
        }
      }
    };
  }, []);

  const handleTogglePrivacyBlur = useCallback(() => {
    setPrivacyBlur((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(PRIVACY_BLUR_STORAGE_KEY, serializePrivacyBlurStorage(next));
      } catch {
        // Ignore storage restriction
      }
      if (next) {
        setPeekedArtworkIds({});
      }
      return next;
    });
  }, []);

  const handleTogglePeekArtwork = useCallback((artworkId: string) => {
    setPeekedArtworkIds((prev) => ({
      ...prev,
      [artworkId]: !prev[artworkId],
    }));
  }, []);

  const handleConfirmAgeGate = () => {
    try {
      window.localStorage.setItem(AGE_GATE_STORAGE_KEY, serializeAgeGateStorage(true));
    } catch {
      // Ignore storage restriction
    }
    setGateAccepted(true);
  };

  const handleSignOut = async () => {
    await signOutFirebase();
    setProfile(null);
    setIsSidebarOpen(false);
    setIsVaultOpen(false);
    setIsAdminPowerOpen(false);
    setInspectedArtwork(null);
  };

  // + Yeni Sohbet: Archive active chat if non-empty, reset to Normal mode, clear active session images & chat
  const handleNewSession = useCallback(() => {
    if (messages.length > 0) {
      const firstUser = messages.find((m) => m.role === 'user')?.content || 'Önceki Sohbet';
      const title = firstUser.length > 42 ? `${firstUser.slice(0, 42)}…` : firstUser;
      const archive: ChatSessionArchive = {
        id: `chat-${Date.now()}`,
        title,
        messages,
        updatedAt: new Date().toISOString(),
      };
      setChatArchives((prev) => [archive, ...prev].slice(0, 12));
    }
    setChatMode('normal');
    setMessages([]);
    setSessionImages([]);
    setVisualPrompt('');
    setVisualReference(null);
    setDialogueInput('');
    setChatAttachment(null);
    setVisualError(null);
    setDialogueError(null);
    setAspectRatio(defaultAspectRatio);
  }, [messages, defaultAspectRatio]);

  const activeArtwork = vault.find((item) => item.id === activeArtworkId) ?? vault[0] ?? null;

  const handleDownloadArtwork = async (artwork: GeneratedArtwork) => {
    if (artwork.isGhost || artwork.engine === 'ghost') return;
    await downloadArtworkImage(artwork);
  };

  const handleShareArtwork = async (artwork: GeneratedArtwork) => {
    if (artwork.isGhost || artwork.engine === 'ghost') return;
    const result = await shareArtworkImage(artwork);
    if (result.message) {
      pushToast('info', 'Paylaşım', result.message);
    }
  };

  const handleAttachVisualReference = async (file: File) => {
    setIsAttachingReference(true);
    setVisualError(null);
    try {
      const compressed = await compressImageBlobToAttachment(file, file.name || 'reference.jpg');
      setVisualReference(compressed);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Referans görsel yüklenemedi.';
      console.error('[ONBOUND Visual] Referans görsel hazırlama hatası:', err);
      setVisualError(msg);
      pushToast('error', 'Referans Görsel Hatası', msg);
    } finally {
      setIsAttachingReference(false);
    }
  };

  const handleCancelGeneration = useCallback(() => {
    generationAbortRef.current?.abort();
  }, []);

  // Direct Text-to-Image / Image-to-Image Generation via Google Colab (FLUX.1-dev)
  const handleGenerateVisual = async () => {
    if (!profile) return;
    const check = validatePrompt(visualPrompt);
    if (!check.valid) {
      setVisualError(check.error ?? 'Enter a prompt before generating.');
      return;
    }

    const isGhost = engineMode === 'ghost';
    const quotaCheck = canGenerateImage(profile, qualityTier);
    if (!quotaCheck.allowed) {
      pushToast(
        'error',
        'Günlük Limit Doldu',
        quotaCheck.reason ?? 'Günlük görsel üretim limitine ulaştın.'
      );
      return;
    }

    const submittedPrompt = check.normalized;
    const chosenRatio = aspectRatio;
    const chosenEngine = engineMode;
    const chosenStyle = engineMode === 'standard_hf' ? styleSubMode : undefined;
    const chosenQuality = qualityTier;
    const chosenEnhancer = promptEnhancerEnabled;
    const chosenReference = visualReference;

    const abortController = new AbortController();
    generationAbortRef.current = abortController;

    // Immediately clear prompt input & show pending turn (auto-hides Image|Chat switcher immediately)
    setVisualPrompt('');
    setVisualReference(null);
    setVisualError(null);
    setIsGenerating(true);

    const pendingId = `pending-${Date.now()}`;
    setPendingGeneration({
      id: pendingId,
      prompt: submittedPrompt,
      aspectRatio: chosenRatio,
      engine: chosenEngine,
      styleSubMode: chosenStyle,
      qualityTier: chosenQuality,
      startedAtMs: Date.now(),
    });
    setGenProgress({
      stage: 'Colab GPU üzerinde üretiliyor...',
      percent: 12,
      stepLabel: `${chosenQuality.toUpperCase()} · ${getEngineDisplayLabel(chosenEngine)}`,
      elapsedSec: 0,
    });

    try {
      const enhanced =
        chosenEnhancer && chosenQuality === 'high'
          ? await enhanceVisualPrompt(submittedPrompt, chosenEngine)
          : { finalPrompt: submittedPrompt, wasEnhanced: chosenEnhancer };
      const promptToSend = enhanced.finalPrompt || submittedPrompt;

      const generated = await generateDualEngineImage({
        prompt: promptToSend,
        originalPrompt: submittedPrompt,
        wasEnhanced: enhanced.wasEnhanced,
        aspectRatio: chosenRatio,
        engine: chosenEngine,
        styleSubMode: chosenStyle,
        enhanceQuality: chosenEnhancer,
        qualityTier: chosenQuality,
        userTier: profile.tier,
        referenceImage: chosenReference,
        signal: abortController.signal,
        onProgress: (p) => setGenProgress(p),
      });

      // Immediately render the generated image in UI before Firestore / quota side effects
      setSessionImages((prev) => addArtworkToGallery(prev, generated));
      if (!isGhost) {
        setVault((prev) => addArtworkToGallery(prev, generated));
        setActiveArtworkId(generated.id);

        try {
          const saved = await saveGenerationToVault(profile.uid, generated);
          if (saved.id !== generated.id) {
            const mergedArtwork = { ...saved, imageUrl: generated.imageUrl };
            setSessionImages((prev) =>
              prev.map((item) => (item.id === generated.id ? mergedArtwork : item))
            );
            setVault((prev) =>
              prev.map((item) => (item.id === generated.id ? mergedArtwork : item))
            );
            setActiveArtworkId((prev) => (prev === generated.id ? saved.id : prev));
          }
        } catch (vaultErr) {
          console.error('[ONBOUND Firestore] Vault kaydetme hatası:', vaultErr);
        }
      }

      // Deduct quota ONLY after a valid image is produced
      try {
        const updatedProfile = await consumeImageGenerationUsage(profile, chosenQuality);
        setProfile(updatedProfile);
      } catch (quotaErr) {
        console.error('[ONBOUND Quota] Kota güncelleme hatası:', quotaErr);
      }
    } catch (error) {
      if (isGenerationCancelledError(error)) {
        setVisualPrompt(submittedPrompt);
        if (chosenReference) {
          setVisualReference(chosenReference);
        }
        pushToast('info', 'Üretim İptal Edildi', 'Görsel üretim isteği iptal edildi.');
      } else {
        const msg =
          error instanceof Error && error.message
            ? error.message
            : SERVER_BUSY_TIMEOUT_MESSAGE;
        console.error('[ONBOUND Visual] Görsel üretimi başarısız oldu:', error);
        setVisualError(msg);
        pushToast('error', 'Görsel Üretim Hatası', msg);
      }
    } finally {
      generationAbortRef.current = null;
      setIsGenerating(false);
      setPendingGeneration(null);
      setGenProgress(null);
    }
  };

  const handleDeleteVaultItem = useCallback(
    (id: string) => {
      const result = removeArtworkFromGallery(vault, id, activeArtwork?.id ?? null);
      setVault(result.gallery);
      setSessionImages((prev) => prev.filter((item) => item.id !== id));
      setActiveArtworkId(result.nextActiveId);
      if (inspectedArtwork?.id === id) {
        setInspectedArtwork(null);
      }
      if (profile) {
        recordDeletedArtworkId(profile.uid, id);
        void deleteGenerationFromVault(profile.uid, id);
      }
      pushToast('info', 'Görsel Silindi', 'Görsel galeriden kaldırıldı.');
    },
    [vault, activeArtwork?.id, inspectedArtwork?.id, profile, pushToast]
  );

  const handleAttachChatFile = async (file: File) => {
    if (!profile) return;
    const access = getChatAccessState(profile);
    if (access.lockedByLowTier) {
      pushToast('error', 'Chat Kilitli', access.reason ?? 'Aboneliğini adminden rica ederek yükselt');
      return;
    }

    setIsAttachingImage(true);
    setDialogueError(null);
    try {
      const compressed = await compressImageBlobToAttachment(file, file.name || 'image.jpg');
      setChatAttachment(compressed);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Görsel yüklenemedi.';
      pushToast('error', 'Görsel Hatası', msg);
    } finally {
      setIsAttachingImage(false);
    }
  };

  const handleAskChatWithArtwork = async (artwork: GeneratedArtwork) => {
    if (!profile) return;
    const access = getChatAccessState(profile);
    if (access.lockedByLowTier) {
      pushToast('error', 'Chat Kilitli', access.reason ?? 'Aboneliğini adminden rica ederek yükselt');
      return;
    }

    setInspectedArtwork(null);
    setActiveMode('dialogue');
    setIsAttachingImage(true);
    setDialogueError(null);

    try {
      const label = `${getEngineDisplayLabel(artwork.engine).toLowerCase()}-${artwork.seed}.jpg`;
      const compressed = await compressImageUrlToAttachment(artwork.imageUrl, label);
      setChatAttachment(compressed);
      if (!dialogueInput.trim()) {
        setDialogueInput('Analyze this image and break down its visual style, lighting, and prompt details.');
      }
    } catch {
      pushToast('warning', 'Görsel Ön-Yüklenemedi', 'Görsel Chat ekranına aktarılamadı; doğrudan dosya yükleyebilirsiniz.');
    } finally {
      setIsAttachingImage(false);
    }
  };

  // Tiered Dialogue Submission + 5/day Mid Limit + Low Tier Lock + Multimodal Vision
  const handleSendDialogue = async (overrideText?: string) => {
    if (!profile) return;

    const currentChatAccess = getChatAccessState(profile);
    if (!currentChatAccess.allowed) {
      pushToast(
        'error',
        currentChatAccess.lockedByLowTier ? 'Chat Kilitli' : 'Günlük Limit Doldu',
        currentChatAccess.reason ?? 'Aboneliğini adminden rica ederek yükselt'
      );
      return;
    }

    const activeAttachment = overrideText ? null : chatAttachment;
    const raw = (overrideText ?? dialogueInput).trim();

    if (!raw && !activeAttachment) {
      setDialogueError('Enter a message or attach an image first.');
      return;
    }

    let normalizedPrompt = raw;
    if (raw) {
      const check = validatePrompt(raw);
      if (!check.valid && !activeAttachment) {
        setDialogueError(check.error ?? 'Enter a message first.');
        return;
      }
      normalizedPrompt = check.normalized || raw;
    } else if (activeAttachment) {
      normalizedPrompt = 'Analyze this image in detail.';
    }

    setDialogueError(null);
    setDialogueInput('');
    if (activeAttachment) {
      setChatAttachment(null);
    }

    const userMsg: ChatMessage = {
      id: `usr-${Date.now()}`,
      role: 'user',
      content: normalizedPrompt,
      imageAttachment: activeAttachment ?? undefined,
      persona,
      createdAt: new Date().toISOString(),
    };

    const assistantId = `ast-${Date.now() + 1}`;
    const placeholder: ChatMessage = {
      id: assistantId,
      role: 'assistant',
      content: '',
      persona,
      createdAt: new Date().toISOString(),
      isStreaming: true,
    };

    const priorHistory = messages;
    setMessages((prev) => [...prev, userMsg, placeholder]);
    setIsStreaming(true);

    try {
      const result = await streamRawDialogue({
        prompt: normalizedPrompt,
        history: priorHistory,
        persona,
        chatMode,
        image: activeAttachment,
        onToken: (partial) => {
          setMessages((prev) =>
            prev.map((m) => (m.id === assistantId ? { ...m, content: partial } : m))
          );
        },
      });

      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantId
            ? {
                ...m,
                content: result.content,
                model: result.model,
                latencyMs: result.latencyMs,
                tokensPerSec: result.tokensPerSec,
                isStreaming: false,
              }
            : m
        )
      );

      const updatedProfile = await consumeChatMessageUsage(profile);
      setProfile(updatedProfile);
    } catch (error) {
      setMessages((prev) => prev.filter((m) => m.id !== assistantId));
      const msg = error instanceof Error ? error.message : 'Dialogue completion request failed.';
      pushToast('error', 'Dialogue API Error', msg);
    } finally {
      setIsStreaming(false);
    }
  };

  const chatAccess = profile ? getChatAccessState(profile) : null;
  const canUseChat = Boolean(chatAccess && !chatAccess.lockedByLowTier);
  const chatRemainingLabel =
    chatAccess && !chatAccess.lockedByLowTier
      ? chatAccess.remaining !== null
        ? `${chatAccess.remaining} / ${DAILY_LIMITS.midChatMsgs}`
        : '∞'
      : null;

  // Ephemeral Image | Chat Switcher: visible ONLY when workspace session is completely empty
  const showModeSwitcher =
    messages.length === 0 && sessionImages.length === 0 && !pendingGeneration;

  return (
    <MotionConfig reducedMotion="user">
      <div className="relative h-screen w-full bg-[#060608] text-[#F4F4F6] overflow-hidden">
        <div className="obsidian-grain" aria-hidden="true" />

        {/* Subtle Calm Radial Ambient Lighting */}
        <div
          aria-hidden="true"
          className="animate-ambient-breathe pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_54%_40%_at_50%_6%,rgba(255,255,255,0.045),transparent_68%),radial-gradient(ellipse_48%_34%_at_50%_100%,rgba(229,72,77,0.068),transparent_72%)]"
        />

        {/* Stage 1: 18+ Gate -> Stage 2: Mandatory Ambient Auth -> Stage 3: Studio */}
        {!authReady ? (
          <div className="flex h-screen items-center justify-center px-6">
            <div className="w-full max-w-xs space-y-4 text-center">
              <div className="flex justify-center">
                <img src="/logo.svg" alt="OnBound" className="h-7 w-auto object-contain select-none" />
              </div>
              <TelemetryBar label="INITIALIZING SESSION" compact />
            </div>
          </div>
        ) : !profile ? (
          <div
            className={`h-screen overflow-y-auto ${
              !gateAccepted ? 'blur-md pointer-events-none select-none' : ''
            }`}
          >
            <AmbientAuthScreen externalError={redirectAuthError} />
          </div>
        ) : (
          <div
            className={`relative z-10 flex h-screen flex-col overflow-hidden transition-[filter] duration-300 ${
              gateAccepted ? 'filter-none' : 'blur-md pointer-events-none select-none'
            }`}
            aria-hidden={!gateAccepted}
          >
            {/* Minimal Top Header (Left Sidebar Toggle + Ephemeral Image|Chat Switcher) */}
            <TopBar
              activeMode={activeMode}
              onModeChange={setActiveMode}
              showModeSwitcher={showModeSwitcher}
              onOpenSidebar={() => setIsSidebarOpen(true)}
            />

            {/* Bounded Main Mode Viewport (Never bleeds over bottom command bar) */}
            <main className="min-h-0 flex-1 flex flex-col w-full overflow-hidden">
              <AnimatePresence mode="wait" initial={false}>
                {activeMode === 'visual' ? (
                  <motion.section
                    key="unbound-visual"
                    aria-label="Visual Studio"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0, transition: VIEW_SPRING }}
                    exit={{ opacity: 0, y: -4, transition: { duration: 0.11 } }}
                    className="min-h-0 flex-1 flex flex-col overflow-hidden"
                  >
                    <VisualStudio
                      feedItems={sessionImages}
                      pendingGeneration={pendingGeneration}
                      progress={genProgress}
                      visualError={visualError}
                      onDismissError={() => setVisualError(null)}
                      onCancelGeneration={handleCancelGeneration}
                      userEmail={profile.email}
                      isWindowBlurred={isWindowBlurred}
                      privacyBlur={privacyBlur}
                      peekedArtworkIds={peekedArtworkIds}
                      onTogglePeekArtwork={handleTogglePeekArtwork}
                      canUseChat={canUseChat}
                      onInspectArtwork={(art) => setInspectedArtwork(art)}
                      onAskChat={(art) => void handleAskChatWithArtwork(art)}
                      onDownloadArtwork={(art) => void handleDownloadArtwork(art)}
                      onShareArtwork={(art) => void handleShareArtwork(art)}
                      onDeleteArtwork={(art) => handleDeleteVaultItem(art.id)}
                    />
                  </motion.section>
                ) : (
                  <motion.section
                    key="unbound-dialogue"
                    aria-label="Raw Dialogue"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0, transition: VIEW_SPRING }}
                    exit={{ opacity: 0, y: -4, transition: { duration: 0.11 } }}
                    className="min-h-0 flex-1 flex flex-col overflow-hidden"
                  >
                    <RawDialogue
                      messages={messages}
                      persona={persona}
                      chatMode={chatMode}
                      onChatModeChange={setChatMode}
                      isStreaming={isStreaming}
                      lockedByLowTier={chatAccess?.lockedByLowTier ?? false}
                      limitReached={chatAccess?.limitReached ?? false}
                      onClearThread={handleNewSession}
                      onSelectStarter={(starter) => void handleSendDialogue(starter)}
                    />
                  </motion.section>
                )}
              </AnimatePresence>
            </main>

            {/* Docked Bottom Command Bar (Zero overlap with bounded stage) */}
            <UnifiedCommandBar
              mode={activeMode}
              visualPrompt={visualPrompt}
              onVisualPromptChange={(v) => {
                setVisualPrompt(v);
                if (visualError) setVisualError(null);
              }}
              visualError={visualError}
              aspectRatio={aspectRatio}
              onAspectRatioChange={setAspectRatio}
              engineMode={engineMode}
              onEngineModeChange={setEngineMode}
              styleSubMode={styleSubMode}
              onStyleSubModeChange={setStyleSubMode}
              qualityTier={qualityTier}
              onQualityTierChange={setQualityTier}
              privacyBlur={privacyBlur}
              onTogglePrivacyBlur={handleTogglePrivacyBlur}
              isGenerating={isGenerating}
              onGenerate={() => void handleGenerateVisual()}
              visualReference={visualReference}
              isAttachingReference={isAttachingReference}
              onAttachVisualReference={(file) => void handleAttachVisualReference(file)}
              onRemoveVisualReference={() => setVisualReference(null)}
              chatMode={chatMode}
              dialogueInput={dialogueInput}
              onDialogueInputChange={(v) => {
                setDialogueInput(v);
                if (dialogueError) setDialogueError(null);
              }}
              dialogueError={dialogueError}
              persona={persona}
              onPersonaChange={setPersona}
              isStreaming={isStreaming}
              onSendMessage={() => void handleSendDialogue()}
              chatLocked={!(chatAccess?.allowed ?? true)}
              chatRemainingLabel={chatRemainingLabel}
              chatAttachment={chatAttachment}
              isAttachingImage={isAttachingImage}
              onAttachChatFile={(file) => void handleAttachChatFile(file)}
              onRemoveChatAttachment={() => setChatAttachment(null)}
            />

            {/* Collapsible Obsidian Left Sidebar */}
            <AnimatePresence>
              {isSidebarOpen ? (
                <SidebarDrawer
                  profile={profile}
                  vaultItems={vault}
                  chatArchives={chatArchives}
                  defaultAspectRatio={defaultAspectRatio}
                  promptEnhancerEnabled={promptEnhancerEnabled}
                  ghostModeActive={engineMode === 'ghost'}
                  privacyBlur={privacyBlur}
                  peekedArtworkIds={peekedArtworkIds}
                  onClose={() => setIsSidebarOpen(false)}
                  onNewSession={handleNewSession}
                  onOpenVault={() => setIsVaultOpen(true)}
                  onInspectArtwork={(art) => setInspectedArtwork(art)}
                  onRestoreChatArchive={(archive) => {
                    setMessages(archive.messages);
                    setActiveMode('dialogue');
                  }}
                  onDefaultAspectRatioChange={(ratio) => {
                    setDefaultAspectRatio(ratio);
                    setAspectRatio(ratio);
                  }}
                  onTogglePromptEnhancer={() => setPromptEnhancerEnabled((prev) => !prev)}
                  onToggleGhostMode={() =>
                    setEngineMode((prev) => (prev === 'ghost' ? 'standard_hf' : 'ghost'))
                  }
                  onOpenAdminPower={() => {
                    if (canManageUsers(profile)) {
                      setIsAdminPowerOpen(true);
                    }
                  }}
                  onSignOut={() => void handleSignOut()}
                />
              ) : null}
            </AnimatePresence>

            {/* Full Blurred Private Vault Drawer */}
            <AnimatePresence>
              {isVaultOpen ? (
                <VaultDrawer
                  items={vault}
                  activeId={activeArtwork?.id ?? null}
                  privacyBlur={privacyBlur}
                  peekedArtworkIds={peekedArtworkIds}
                  onTogglePeekArtwork={handleTogglePeekArtwork}
                  onSelect={(item) => {
                    setActiveArtworkId(item.id);
                    setInspectedArtwork(item);
                  }}
                  onDelete={handleDeleteVaultItem}
                  onClose={() => setIsVaultOpen(false)}
                />
              ) : null}
            </AnimatePresence>

            {/* Full-Resolution Image Inspection Modal (Viewport-Locked, Zero Clipping) */}
            <AnimatePresence>
              {inspectedArtwork ? (
                <ImageInspectionModal
                  artwork={inspectedArtwork}
                  userEmail={profile.email}
                  isWindowBlurred={isWindowBlurred}
                  privacyBlur={privacyBlur}
                  isPeeked={Boolean(peekedArtworkIds[inspectedArtwork.id])}
                  onTogglePeek={() => handleTogglePeekArtwork(inspectedArtwork.id)}
                  canUseChat={canUseChat}
                  onAskChat={(art) => void handleAskChatWithArtwork(art)}
                  onShareNotice={(message) => pushToast('info', 'Paylaşım', message)}
                  onDelete={(art) => handleDeleteVaultItem(art.id)}
                  onClose={() => setInspectedArtwork(null)}
                />
              ) : null}
            </AnimatePresence>

            {/* Super-Admin Only User Management Modal */}
            <AnimatePresence>
              {isAdminPowerOpen && canManageUsers(profile) ? (
                <AdminPowerModal
                  actor={profile}
                  onClose={() => setIsAdminPowerOpen(false)}
                  onSelfUpdated={(updates) => {
                    setProfile((prev) =>
                      prev
                        ? {
                            ...prev,
                            tier: updates.tier ?? prev.tier,
                            isAdmin: updates.isAdmin !== undefined ? updates.isAdmin : prev.isAdmin,
                            isSuperAdmin:
                              updates.isSuperAdmin !== undefined
                                ? updates.isSuperAdmin
                                : prev.isSuperAdmin,
                          }
                        : prev
                    );
                  }}
                  onNotice={(tone, title, msg) => pushToast(tone, title, msg)}
                />
              ) : null}
            </AnimatePresence>
          </div>
        )}

        {/* Stage 1 — 18+ Responsibility Gate */}
        <AnimatePresence>
          {!gateAccepted ? <AgeGateOverlay onConfirm={handleConfirmAgeGate} /> : null}
        </AnimatePresence>

        {/* Telemetry & API Error Toast Stack */}
        <ToastStack toasts={toasts} onDismiss={dismissToast} />
      </div>
    </MotionConfig>
  );
}
