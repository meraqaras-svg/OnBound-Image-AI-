export type WorkspaceMode = 'visual' | 'dialogue';

export type AspectRatio = '1:1' | '16:9' | '9:16';

export type ImageEngineMode = 'standard_hf' | 'anime' | 'ghost';

export type StdStyleSubMode =
  | 'general'
  | 'typography'
  | 'landscape'
  | 'neon_lights'
  | 'cinematic_noir'
  | 'dark_editorial'
  | '3d_render'
  | 'retro_analog';

export type MembershipTier = 'low' | 'mid' | 'unlimited';

export type QualityTier = 'low' | 'mid' | 'high';

export type PersonaIntensity = 'direct' | 'street' | 'unfiltered';

export type ChatMode = 'normal' | 'raw';

export type CreditPool = 'unfiltered' | 'standard' | 'chat';

export interface DailyUsage {
  date: string; // YYYY-MM-DD
  highImg: number;
  midImg: number;
  lowImg: number;
  rawImg: number;
  chatMsgs: number;
}

export interface UserQuotaProfile {
  uid: string;
  email: string;
  displayName: string;
  avatarInitials: string;
  provider: 'google' | 'password';
  tier: MembershipTier;
  isAdmin: boolean;
  isSuperAdmin: boolean;
  dailyUsage: DailyUsage;
  createdAtMs: number;
  firestoreSynced: boolean;
}

export interface AdminUserRecord {
  uid: string;
  email: string;
  displayName: string;
  tier: MembershipTier;
  isAdmin: boolean;
  isSuperAdmin: boolean;
  dailyUsage: DailyUsage;
}

export interface GeneratedArtwork {
  id: string;
  prompt: string;
  enhancedPrompt?: string;
  imageUrl: string;
  aspectRatio: AspectRatio;
  width: number;
  height: number;
  engine: ImageEngineMode;
  styleSubMode?: StdStyleSubMode;
  isGhost?: boolean;
  qualityTier: QualityTier;
  model: string;
  safetyOff: boolean;
  seed: number;
  latencyMs: number;
  createdAt: string;
  source: 'nvidia' | 'runware' | 'modelslab' | 'cloudflare' | 'pollinations' | 'fal' | 'hf' | 'preview';
}

export interface GenerationProgress {
  stage: string;
  percent: number;
  stepLabel: string;
  elapsedSec?: number;
  maxSec?: number;
}

export interface PendingVisualGeneration {
  id: string;
  prompt: string;
  aspectRatio: AspectRatio;
  engine: ImageEngineMode;
  styleSubMode?: StdStyleSubMode;
  qualityTier: QualityTier;
  startedAtMs: number;
}

export interface ChatImageAttachment {
  dataUrl: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  base64: string;
  width: number;
  height: number;
  name?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  imageAttachment?: ChatImageAttachment;
  persona: PersonaIntensity;
  createdAt: string;
  tokensPerSec?: number;
  latencyMs?: number;
  model?: string;
  isStreaming?: boolean;
}

export interface ChatSessionArchive {
  id: string;
  title: string;
  messages: ChatMessage[];
  updatedAt: string;
}

export type AuthFormMode = 'signin' | 'signup';

export interface ToastNotice {
  id: string;
  tone: 'error' | 'warning' | 'info';
  title: string;
  message: string;
}
