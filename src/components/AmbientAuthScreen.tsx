import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { Mail, Lock, AlertTriangle, ExternalLink, ShieldAlert } from 'lucide-react';
import type { AuthFormMode } from '../types/studio';
import {
  isFirebaseConfigured,
  signInWithEmailResilient,
  signInWithGoogleResilient,
  signUpWithEmailResilient,
  type AuthActionError,
} from '../lib/firebase';
import { validateAuthCredentials } from '../utils/studioLogic';
import { TelemetryBar } from './TelemetryBar';

interface AmbientAuthScreenProps {
  externalError?: AuthActionError | null;
}

const SPRING = { type: 'spring' as const, stiffness: 380, damping: 32 };

export const AmbientAuthScreen: React.FC<AmbientAuthScreenProps> = ({ externalError }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [formMode, setFormMode] = useState<AuthFormMode>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [emailError, setEmailError] = useState<string | undefined>();
  const [passwordError, setPasswordError] = useState<string | undefined>();
  const [authError, setAuthError] = useState<AuthActionError | null>(externalError ?? null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const firebaseConfigured = isFirebaseConfigured();

  useEffect(() => {
    if (externalError) {
      setAuthError(externalError);
    }
  }, [externalError]);

  // Subtle, ultra-slow breathing obsidian light-mesh + faint particle drift
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let rafId = 0;
    let width = window.innerWidth;
    let height = window.innerHeight;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);

    const particles = Array.from({ length: 34 }, (_, idx) => ({
      x: ((idx * 173.3) % 100) / 100,
      y: ((idx * 91.7) % 100) / 100,
      vx: (((idx % 7) - 3) * 0.000018),
      vy: -0.000015 - (idx % 5) * 0.000008,
      r: 0.9 + (idx % 3) * 0.55,
      alpha: 0.1 + (idx % 4) * 0.045,
      crimson: idx % 9 === 0,
    }));

    const drawFrame = (timeMs: number) => {
      ctx.fillStyle = '#050507';
      ctx.fillRect(0, 0, width, height);

      const t = timeMs * 0.00018;
      // Breathing primary obsidian-crimson mesh lobe
      const cx1 = width * (0.5 + Math.sin(t) * 0.12);
      const cy1 = height * (0.42 + Math.cos(t * 0.75) * 0.08);
      const rad1 = Math.max(width, height) * (0.42 + Math.sin(t * 0.6) * 0.04);
      const grad1 = ctx.createRadialGradient(cx1, cy1, 0, cx1, cy1, rad1);
      grad1.addColorStop(0, 'rgba(229, 72, 77, 0.095)');
      grad1.addColorStop(0.45, 'rgba(28, 18, 26, 0.12)');
      grad1.addColorStop(1, 'rgba(5, 5, 7, 0)');
      ctx.fillStyle = grad1;
      ctx.fillRect(0, 0, width, height);

      // Counter-breathing cool carbon-slate lobe
      const cx2 = width * (0.28 + Math.cos(t * 0.65) * 0.1);
      const cy2 = height * (0.72 + Math.sin(t * 0.55) * 0.07);
      const rad2 = Math.max(width, height) * 0.46;
      const grad2 = ctx.createRadialGradient(cx2, cy2, 0, cx2, cy2, rad2);
      grad2.addColorStop(0, 'rgba(138, 143, 152, 0.065)');
      grad2.addColorStop(0.55, 'rgba(13, 14, 18, 0.08)');
      grad2.addColorStop(1, 'rgba(5, 5, 7, 0)');
      ctx.fillStyle = grad2;
      ctx.fillRect(0, 0, width, height);

      // Faint particle drift
      for (const p of particles) {
        if (!prefersReduced) {
          p.x = (p.x + p.vx + 1) % 1;
          p.y = (p.y + p.vy + 1) % 1;
        }
        ctx.beginPath();
        ctx.arc(p.x * width, p.y * height, p.r, 0, Math.PI * 2);
        ctx.fillStyle = p.crimson
          ? `rgba(229, 72, 77, ${p.alpha * 1.35})`
          : `rgba(244, 244, 246, ${p.alpha})`;
        ctx.fill();
      }

      if (!prefersReduced) {
        rafId = window.requestAnimationFrame(drawFrame);
      }
    };

    drawFrame(0);
    return () => {
      window.removeEventListener('resize', resize);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, []);

  const handleGoogleSignIn = async () => {
    setAuthError(null);
    setIsSubmitting(true);
    const result = await signInWithGoogleResilient();
    if (result.error) {
      setAuthError(result.error);
      setIsSubmitting(false);
    } else if (!result.redirected) {
      setIsSubmitting(false);
    }
  };

  const handleEmailSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setAuthError(null);

    const check = validateAuthCredentials(email, password, formMode);
    setEmailError(check.emailError);
    setPasswordError(check.passwordError);
    if (!check.valid) return;

    setIsSubmitting(true);
    const result =
      formMode === 'signin'
        ? await signInWithEmailResilient(email, password)
        : await signUpWithEmailResilient(email, password);

    if (result.error) {
      setAuthError(result.error);
    }
    setIsSubmitting(false);
  };

  return (
    <div className="relative flex min-h-screen w-full items-center justify-center overflow-hidden bg-[#050507] px-4 py-10">
      {/* Breathing obsidian light-mesh + faint particle drift canvas */}
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 h-full w-full"
      />

      {/* Centered Glassmorphic ONBOUND Auth Card */}
      <motion.main
        initial={{ opacity: 0, y: 14, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={SPRING}
        className="relative z-10 w-full max-w-[420px] rounded-2xl bg-[#0D0E12]/80 backdrop-blur-2xl border border-white/[0.07] p-7 sm:p-8 shadow-[0_32px_90px_rgba(0,0,0,0.85)]"
      >
        <div className="space-y-6">
          {/* Brand Lockup */}
          <div className="space-y-2.5 text-center">
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-[#050507] border border-white/[0.08]">
              <svg
                width="22"
                height="22"
                viewBox="0 0 24 24"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
                aria-hidden="true"
              >
                <circle cx="12" cy="12" r="8.25" stroke="#F4F4F6" strokeWidth="2.6" />
                <rect x="10.75" y="1.75" width="2.5" height="9" fill="#E5484D" />
              </svg>
            </div>
            <h1 className="text-2xl font-bold tracking-[0.14em] text-[#F4F4F6]">ONBOUND</h1>
            <p className="font-mono text-xs text-[#8A8F98]">Beyond the limit. Zero guardrails.</p>
          </div>

          {/* Firebase Missing Config Notice */}
          {!firebaseConfigured ? (
            <div
              role="status"
              className="rounded-xl border border-[#E5484D]/35 bg-[#E5484D]/[0.08] p-3.5 text-xs leading-relaxed text-[#F4F4F6]/90 space-y-1"
            >
              <p className="font-mono text-[10.5px] uppercase tracking-[0.08em] text-[#E5484D] flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>FIREBASE KEYS REQUIRED</span>
              </p>
              <p className="text-[#B9BFC9]">
                Add <code className="font-mono text-[#F4F4F6]">VITE_FIREBASE_*</code> secrets in
                your environment to authenticate with Google or Email/Password.
              </p>
            </div>
          ) : null}

          {/* Google Sign-In Primary Trigger */}
          <motion.button
            type="button"
            disabled={isSubmitting}
            whileHover={!isSubmitting ? { scale: 1.01 } : undefined}
            whileTap={!isSubmitting ? { scale: 0.98 } : undefined}
            transition={SPRING}
            onClick={() => void handleGoogleSignIn()}
            className="flex w-full items-center justify-center gap-2.5 rounded-xl bg-[#F4F4F6] hover:bg-white disabled:opacity-60 px-4 py-3 text-xs font-semibold text-[#050507] transition-colors cursor-pointer"
          >
            <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="#4285F4"
                d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47a5.53 5.53 0 0 1-2.4 3.63v3h3.88c2.27-2.09 3.54-5.17 3.54-8.87Z"
              />
              <path
                fill="#34A853"
                d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.09A12 12 0 0 0 12 24Z"
              />
              <path
                fill="#FBBC05"
                d="M5.28 14.29A7.2 7.2 0 0 1 4.91 12c0-.79.14-1.56.37-2.29V6.62H1.29a12 12 0 0 0 0 10.76l3.99-3.09Z"
              />
              <path
                fill="#EA4335"
                d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.29 6.62l3.99 3.09c.95-2.85 3.6-4.96 6.72-4.96Z"
              />
            </svg>
            <span>Continue with Google</span>
          </motion.button>

          {/* Divider */}
          <div className="flex items-center gap-3 font-mono text-[10px] tracking-[0.08em] text-[#8A8F98]">
            <span className="h-px flex-1 bg-white/[0.07]" />
            <span>OR EMAIL CREDENTIALS</span>
            <span className="h-px flex-1 bg-white/[0.07]" />
          </div>

          {/* Sign In / Sign Up Tabs */}
          <div
            role="tablist"
            aria-label="Authentication mode"
            className="grid grid-cols-2 gap-1 rounded-xl bg-[#050507] p-1 border border-white/[0.07]"
          >
            <button
              type="button"
              role="tab"
              aria-selected={formMode === 'signin'}
              onClick={() => {
                setFormMode('signin');
                setEmailError(undefined);
                setPasswordError(undefined);
                setAuthError(null);
              }}
              className={`rounded-lg py-2 text-xs font-medium transition-colors cursor-pointer ${
                formMode === 'signin'
                  ? 'bg-[#181A22] text-[#F4F4F6]'
                  : 'text-[#8A8F98] hover:text-[#F4F4F6]'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={formMode === 'signup'}
              onClick={() => {
                setFormMode('signup');
                setEmailError(undefined);
                setPasswordError(undefined);
                setAuthError(null);
              }}
              className={`rounded-lg py-2 text-xs font-medium transition-colors cursor-pointer ${
                formMode === 'signup'
                  ? 'bg-[#181A22] text-[#F4F4F6]'
                  : 'text-[#8A8F98] hover:text-[#F4F4F6]'
              }`}
            >
              Sign Up
            </button>
          </div>

          {/* Email/Password Form */}
          <form onSubmit={handleEmailSubmit} noValidate className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="onbound-email"
                className="block font-mono text-[10.5px] uppercase tracking-[0.08em] text-[#8A8F98]"
              >
                Email
              </label>
              <div className="relative">
                <Mail
                  className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#8A8F98]"
                  aria-hidden="true"
                />
                <input
                  id="onbound-email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    if (emailError) setEmailError(undefined);
                  }}
                  placeholder="operator@domain.com"
                  className="w-full rounded-xl bg-[#050507] border border-white/[0.08] focus:border-[#E5484D] pl-10 pr-4 py-2.5 text-sm text-[#F4F4F6] placeholder:text-[#8A8F98]/50 focus:outline-none transition-colors"
                />
              </div>
              {emailError ? (
                <p role="alert" className="text-xs text-[#E5484D]">
                  {emailError}
                </p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="onbound-password"
                className="block font-mono text-[10.5px] uppercase tracking-[0.08em] text-[#8A8F98]"
              >
                Password
              </label>
              <div className="relative">
                <Lock
                  className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#8A8F98]"
                  aria-hidden="true"
                />
                <input
                  id="onbound-password"
                  type="password"
                  autoComplete={formMode === 'signin' ? 'current-password' : 'new-password'}
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (passwordError) setPasswordError(undefined);
                  }}
                  placeholder={formMode === 'signup' ? 'Minimum 8 characters' : 'Enter password'}
                  className="w-full rounded-xl bg-[#050507] border border-white/[0.08] focus:border-[#E5484D] pl-10 pr-4 py-2.5 text-sm text-[#F4F4F6] placeholder:text-[#8A8F98]/50 focus:outline-none transition-colors"
                />
              </div>
              {passwordError ? (
                <p role="alert" className="text-xs text-[#E5484D]">
                  {passwordError}
                </p>
              ) : null}
            </div>

            {/* Human-Readable Turkish/English Firebase Error Box */}
            {authError ? (
              <div
                role="alert"
                className="rounded-xl border border-[#E5484D]/40 bg-[#E5484D]/[0.1] p-3.5 space-y-2 text-xs"
              >
                <p className="font-semibold text-[#F4F4F6]">{authError.title}</p>
                <p className="leading-relaxed text-[#F4F4F6]/85">{authError.message}</p>
                {authError.suggestNewTab && typeof window !== 'undefined' ? (
                  <a
                    href={window.location.href}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 font-mono text-[11px] text-[#E5484D] hover:underline pt-0.5"
                  >
                    <span>Yeni sekmede aç / Open in new tab</span>
                    <ExternalLink className="w-3 h-3" aria-hidden="true" />
                  </a>
                ) : null}
              </div>
            ) : null}

            {isSubmitting ? (
              <div className="pt-1">
                <TelemetryBar label="AUTHENTICATING OPERATOR" compact />
              </div>
            ) : (
              <motion.button
                type="submit"
                whileHover={{ scale: 1.01 }}
                whileTap={{ scale: 0.98 }}
                transition={SPRING}
                className="w-full rounded-xl bg-[#E5484D] hover:bg-[#FF3B30] px-4 py-3 font-mono text-xs font-semibold uppercase tracking-[0.1em] text-[#F4F4F6] shadow-[0_0_24px_rgba(229,72,77,0.28)] transition-colors cursor-pointer"
              >
                {formMode === 'signin' ? 'Sign In to ONBOUND' : 'Create Account'}
              </motion.button>
            )}
          </form>

          {/* Concise High-Contrast Platform Rules & Fair-Use Policy Box */}
          <div
            data-testid="auth-platform-rules-box"
            className="rounded-xl border border-[#E5484D]/30 bg-[#E5484D]/[0.06] p-3.5 space-y-1"
          >
            <p className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.08em] text-[#E5484D]">
              <ShieldAlert className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Platform Rules &amp; Fair-Use Policy</span>
            </p>
            <p className="text-[11.5px] leading-relaxed text-[#F4F4F6]/88">
              <span className="font-semibold text-[#F4F4F6]">Platform Kuralları:</span> Ünlülerin,
              siyasetçilerin veya gerçek kişilerin fotoğraflarını izinsiz yüklemek ve düzenlemek
              yasaktır. Sistem tarafından ünlü görseli tespit edildiğinde hesabınızdan otomatik
              olarak <strong className="font-semibold text-[#E5484D]">2 görsel kredisi</strong>{' '}
              silinir.
            </p>
          </div>
        </div>
      </motion.main>
    </div>
  );
};
