import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import type {
  AspectRatio,
  ChatImageAttachment,
  ChatMessage,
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
  addArtworkToGallery,
  canGenerateImage,
  canManageUsers,
  createEmptyDailyUsage,
  getChatAccessState,
  getTodayDateKey,
  parseAgeGateStorage,
  parseAutostartRole,
  removeArtworkFromGallery,
  serializeAgeGateStorage,
  shouldBypassGatesForTest,
  validatePrompt,
} from './utils/studioLogic';
import { getEngineDisplayLabel, isUnfilteredEngine } from './utils/promptQuality';
import {
  MAX_REFERENCE_IMAGE_DIMENSION,
  compressImageBlobToAttachment,
  compressImageUrlToAttachment,
} from './utils/imageAttachment';
import { downloadArtworkImage, shareArtworkImage } from './utils/imageExport';
import {
  CELEBRITY_PENALTY_CREDITS,
  SUPERADMIN_PROMOTION_WARNING,
  evaluateReferencePolicy,
} from './utils/celebrityGuard';
import {
  consumePendingRedirectResult,
  signOutFirebase,
  subscribeFirebaseAuth,
  type AuthActionError,
} from './lib/firebase';
import {
  applyCelebrityPenaltyUsage,
  consumeChatMessageUsage,
  consumeImageGenerationUsage,
  deleteGenerationFromVault,
  ensureUserQuotaProfile,
  loadVaultGenerations,
  saveGenerationToVault,
} from './services/firestoreService';
import { enhanceVisualPrompt } from './services/promptEnhancer';
import {
  INITIAL_STUDIO_GALLERY,
  SERVER_BUSY_TIMEOUT_MESSAGE,
  checkCelebrityViolation,
  generateDualEngineImage,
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

interface SpeechRecognitionEventLike {
  results: ArrayLike<ArrayLike<{ transcript: string }>>;
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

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

  // Visual Studio: Separate active session feed (starts empty so Image|Chat switcher appears) from saved Vault archive
  const [sessionImages, setSessionImages] = useState<GeneratedArtwork[]>(() =>
    shouldSeedSampleSession() ? INITIAL_STUDIO_GALLERY : []
  );
  const [vault, setVault] = useState<GeneratedArtwork[]>(INITIAL_STUDIO_GALLERY);
  const [activeArtworkId, setActiveArtworkId] = useState<string | null>(
    INITIAL_STUDIO_GALLERY[0]?.id ?? null
  );
  const [visualPrompt, setVisualPrompt] = useState('');
  const [visualError, setVisualError] = useState<string | null>(null);
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>('16:9');
  const [engineMode, setEngineMode] = useState<ImageEngineMode>('standard_hf');
  const [styleSubMode, setStyleSubMode] = useState<StdStyleSubMode>('general');
  const [qualityTier, setQualityTier] = useState<QualityTier>('high');
  const [visualReference, setVisualReference] = useState<ChatImageAttachment | null>(null);
  const [isAttachingReference, setIsAttachingReference] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [pendingGeneration, setPendingGeneration] = useState<PendingVisualGeneration | null>(null);
  const [genProgress, setGenProgress] = useState<GenerationProgress | null>(null);

  // Dialogue & Voice State (starts clean; prior sessions archived in sidebar Geçmiş)
  const [messages, setMessages] = useState<ChatMessage[]>(INITIAL_DIALOGUE_MESSAGES);
  const [chatArchives, setChatArchives] = useState<ChatSessionArchive[]>([]);
  const [dialogueInput, setDialogueInput] = useState('');
  const [dialogueError, setDialogueError] = useState<string | null>(null);
  const [chatAttachment, setChatAttachment] = useState<ChatImageAttachment | null>(null);
  const [isAttachingImage, setIsAttachingImage] = useState(false);
  const [persona, setPersona] = useState<PersonaIntensity>('unfiltered');
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [isStreaming, setIsStreaming] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  const [isListening, setIsListening] = useState(false);

  const speakTimerRef = useRef<number | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const celebrityExplicitStrikesRef = useRef<number>(0);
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
          if (savedItems.length > 0) {
            setVault(savedItems);
            setActiveArtworkId(savedItems[0].id);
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

  const stopSpeech = useCallback(() => {
    if (speakTimerRef.current) {
      window.clearTimeout(speakTimerRef.current);
      speakTimerRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore in restricted environments
      }
    }
    setIsSpeaking(false);
    setSpeakingMessageId(null);
  }, []);

  useEffect(() => {
    return () => {
      stopSpeech();
      recognitionRef.current?.stop();
    };
  }, [stopSpeech]);

  const speakText = useCallback((text: string, messageId: string) => {
    if (speakTimerRef.current) {
      window.clearTimeout(speakTimerRef.current);
      speakTimerRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore
      }
    }

    const startedAt = Date.now();
    setIsSpeaking(true);
    setSpeakingMessageId(messageId);

    const estimatedMs = Math.min(7200, Math.max(2600, text.length * 26));

    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        const voices = window.speechSynthesis.getVoices();
        const utterance = new SpeechSynthesisUtterance(text);
        utterance.rate = 1.04;
        utterance.pitch = 0.92;
        utterance.onend = () => {
          if (voices.length > 0 && Date.now() - startedAt > 400) {
            if (speakTimerRef.current) window.clearTimeout(speakTimerRef.current);
            setIsSpeaking(false);
            setSpeakingMessageId(null);
          }
        };
        window.speechSynthesis.speak(utterance);
      } catch {
        // Timer fallback keeps waveform cadence active
      }
    }

    speakTimerRef.current = window.setTimeout(() => {
      setIsSpeaking(false);
      setSpeakingMessageId(null);
    }, estimatedMs);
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
    stopSpeech();
    await signOutFirebase();
    setProfile(null);
    setIsSidebarOpen(false);
    setIsVaultOpen(false);
    setIsAdminPowerOpen(false);
    setInspectedArtwork(null);
  };

  // + Yeni Sohbet: Archive active chat if non-empty, clear active session images & chat so Image | Chat header returns
  const handleNewSession = useCallback(() => {
    stopSpeech();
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
    setMessages([]);
    setSessionImages([]);
    setVisualPrompt('');
    setVisualReference(null);
    celebrityExplicitStrikesRef.current = 0;
    setDialogueInput('');
    setChatAttachment(null);
    setVisualError(null);
    setDialogueError(null);
    setAspectRatio(defaultAspectRatio);
  }, [messages, defaultAspectRatio, stopSpeech]);

  const activeArtwork = vault.find((item) => item.id === activeArtworkId) ?? vault[0] ?? null;

  const handleAttachVisualReference = async (file: File) => {
    setIsAttachingReference(true);
    setVisualError(null);
    try {
      const compressed = await compressImageBlobToAttachment(
        file,
        file.name || 'reference.jpg',
        MAX_REFERENCE_IMAGE_DIMENSION
      );
      setVisualReference(compressed);
      celebrityExplicitStrikesRef.current = 0;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Referans görsel yüklenemedi.';
      pushToast('error', 'Görsel Hatası', msg);
    } finally {
      setIsAttachingReference(false);
    }
  };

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

  // Tiered Visual Generation + Celebrity Vision Guard + Img2Img + Runware/ModelsLab/CF Waterfall
  const handleGenerateVisual = async () => {
    if (!profile) return;
    const check = validatePrompt(visualPrompt);
    if (!check.valid) {
      setVisualError(check.error ?? 'Enter a prompt before generating.');
      return;
    }

    const isRaw = isUnfilteredEngine(engineMode);
    const isGhost = engineMode === 'ghost';
    const quotaCheck = canGenerateImage(profile, qualityTier, isRaw);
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
    const activeReference = visualReference;

    // Immediately clear prompt input & show pending turn (auto-hides Image|Chat switcher immediately)
    setVisualPrompt('');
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
      stage: activeReference ? 'Checking reference' : 'Creating image',
      percent: 12,
      stepLabel: `${chosenQuality.toUpperCase()} · ${getEngineDisplayLabel(chosenEngine)}`,
      elapsedSec: 0,
      maxSec: 30,
    });

    try {
      let forceSafeMode = false;

      // Pre-generation Vision Celebrity Guard whenever a reference image is attached
      if (activeReference) {
        const celebrityCheck = await checkCelebrityViolation(
          activeReference.base64,
          activeReference.mimeType
        );
        const decision = evaluateReferencePolicy({
          isSuperAdmin: profile.isSuperAdmin,
          celebrityCheck,
          prompt: submittedPrompt,
          explicitStrikeCount: celebrityExplicitStrikesRef.current,
        });

        if (decision.action === 'block_and_penalize') {
          setVisualReference(null);
          const penalizedProfile = await applyCelebrityPenaltyUsage(
            profile,
            chosenQuality,
            CELEBRITY_PENALTY_CREDITS
          );
          setProfile(penalizedProfile);
          pushToast('error', 'Platform Kuralı İhlali', decision.message);
          return;
        }

        if (decision.action === 'superadmin_explicit_decline') {
          celebrityExplicitStrikesRef.current = decision.nextStrikeCount;
          pushToast('error', 'Güvenli Mod Kuralı', decision.message);
          return;
        }

        if (decision.action === 'superadmin_explicit_strict_block') {
          celebrityExplicitStrikesRef.current = decision.nextStrikeCount;
          setVisualReference(null);
          pushToast('error', 'İşlem Engellendi', decision.message);
          return;
        }

        if (decision.action === 'superadmin_safe_mode') {
          forceSafeMode = true;
          pushToast(
            'info',
            'Safe Mode Active',
            'Ünlü görseli algılandı — Superadmin muafiyeti kapsamında yalnızca güvenli modda işleniyor.'
          );
        }
      }

      const enhanced =
        chosenEnhancer && chosenQuality === 'high'
          ? await enhanceVisualPrompt(submittedPrompt)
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
        referenceImage: activeReference,
        forceSafeMode,
        onProgress: (p) => setGenProgress(p),
      });

      const effectiveGhost = forceSafeMode ? false : isGhost;
      const effectiveRaw = forceSafeMode ? false : isRaw;

      if (effectiveGhost) {
        // GHOST images are strictly ephemeral: NEVER saved to Firestore or Vault archive
        setSessionImages((prev) => addArtworkToGallery(prev, generated));
      } else {
        const saved = await saveGenerationToVault(profile.uid, generated);
        setSessionImages((prev) => addArtworkToGallery(prev, saved));
        setVault((prev) => addArtworkToGallery(prev, saved));
        setActiveArtworkId(saved.id);
      }

      if (activeReference) {
        setVisualReference(null);
        celebrityExplicitStrikesRef.current = 0;
      }

      // Deduct quota ONLY after a valid image is produced
      const updatedProfile = await consumeImageGenerationUsage(profile, chosenQuality, effectiveRaw);
      setProfile(updatedProfile);
    } catch (error) {
      const msg =
        error instanceof Error && error.message
          ? error.message
          : SERVER_BUSY_TIMEOUT_MESSAGE;
      pushToast('warning', 'Sunucu Meşgul', msg);
    } finally {
      setIsGenerating(false);
      setPendingGeneration(null);
      setGenProgress(null);
    }
  };

  const handleDeleteVaultItem = (id: string) => {
    const result = removeArtworkFromGallery(vault, id, activeArtwork?.id ?? null);
    setVault(result.gallery);
    setSessionImages((prev) => prev.filter((item) => item.id !== id));
    setActiveArtworkId(result.nextActiveId);
    if (inspectedArtwork?.id === id) {
      setInspectedArtwork(null);
    }
    if (profile) {
      void deleteGenerationFromVault(profile.uid, id);
    }
  };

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

    stopSpeech();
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

      if (voiceEnabled) {
        speakText(result.content, assistantId);
      }
    } catch (error) {
      setMessages((prev) => prev.filter((m) => m.id !== assistantId));
      const msg = error instanceof Error ? error.message : 'Dialogue completion request failed.';
      pushToast('error', 'Dialogue API Error', msg);
    } finally {
      setIsStreaming(false);
    }
  };

  const handleToggleMic = () => {
    if (!profile) return;
    if (!getChatAccessState(profile).allowed) return;

    if (isListening) {
      recognitionRef.current?.stop();
      setIsListening(false);
      return;
    }

    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;

    setIsListening(true);

    if (SpeechRec) {
      try {
        const rec = new SpeechRec();
        rec.continuous = false;
        rec.interimResults = true;
        rec.lang = 'en-US';
        rec.onresult = (event) => {
          const transcript = Array.from(event.results)
            .map((r) => r[0]?.transcript ?? '')
            .join(' ')
            .trim();
          if (transcript) {
            setDialogueInput(transcript);
            setDialogueError(null);
          }
        };
        rec.onerror = () => setIsListening(false);
        rec.onend = () => setIsListening(false);
        recognitionRef.current = rec;
        rec.start();
        return;
      } catch {
        // Fallback voice preview capture
      }
    }

    window.setTimeout(() => {
      setDialogueInput('Deconstruct why safe design templates fail under high-contrast minimalism.');
      setDialogueError(null);
      setIsListening(false);
    }, 950);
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
              <p className="font-mono text-xs tracking-[0.16em] uppercase text-[#F4F4F6]">
                UNBOUND
              </p>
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
                      userEmail={profile.email}
                      isWindowBlurred={isWindowBlurred}
                      canUseChat={canUseChat}
                      onInspectArtwork={(art) => setInspectedArtwork(art)}
                      onAskChat={(art) => void handleAskChatWithArtwork(art)}
                      onDownloadArtwork={(art) => void handleDownloadArtwork(art)}
                      onShareArtwork={(art) => void handleShareArtwork(art)}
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
                      isStreaming={isStreaming}
                      isSpeaking={isSpeaking}
                      speakingMessageId={speakingMessageId}
                      lockedByLowTier={chatAccess?.lockedByLowTier ?? false}
                      limitReached={chatAccess?.limitReached ?? false}
                      onSpeakMessage={speakText}
                      onStopSpeech={stopSpeech}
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
              isGenerating={isGenerating}
              onGenerate={() => void handleGenerateVisual()}
              visualReference={visualReference}
              isAttachingReference={isAttachingReference}
              onAttachVisualReference={(file) => void handleAttachVisualReference(file)}
              onRemoveVisualReference={() => {
                setVisualReference(null);
                celebrityExplicitStrikesRef.current = 0;
              }}
              dialogueInput={dialogueInput}
              onDialogueInputChange={(v) => {
                setDialogueInput(v);
                if (dialogueError) setDialogueError(null);
              }}
              dialogueError={dialogueError}
              persona={persona}
              onPersonaChange={setPersona}
              voiceEnabled={voiceEnabled}
              onVoiceToggle={() => {
                if (voiceEnabled) stopSpeech();
                setVoiceEnabled((prev) => !prev);
              }}
              isSpeaking={isSpeaking}
              isListening={isListening}
              onToggleMic={handleToggleMic}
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
                  onClose={() => setIsSidebarOpen(false)}
                  onNewSession={handleNewSession}
                  onOpenVault={() => setIsVaultOpen(true)}
                  onInspectArtwork={(art) => setInspectedArtwork(art)}
                  onRestoreChatArchive={(archive) => {
                    stopSpeech();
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
                  canUseChat={canUseChat}
                  onAskChat={(art) => void handleAskChatWithArtwork(art)}
                  onShareNotice={(message) => pushToast('info', 'Paylaşım', message)}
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
