import React, { useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { AlertTriangle, Crown, Search, Shield, X } from 'lucide-react';
import type { AdminUserRecord, MembershipTier, UserQuotaProfile } from '../types/studio';
import {
  listAllUsersForSuperAdmin,
  updateUserPermissionsAsSuperAdmin,
} from '../services/firestoreService';
import { SUPERADMIN_PROMOTION_WARNING } from '../utils/celebrityGuard';

interface AdminPowerModalProps {
  actor: UserQuotaProfile;
  onClose: () => void;
  onSelfUpdated?: (updates: {
    tier?: MembershipTier;
    isAdmin?: boolean;
    isSuperAdmin?: boolean;
  }) => void;
  onNotice: (tone: 'info' | 'error', title: string, message: string) => void;
}

const SPRING = { type: 'spring' as const, stiffness: 380, damping: 32 };
const TIER_OPTIONS: Array<{ id: MembershipTier; label: string }> = [
  { id: 'low', label: 'LOW' },
  { id: 'mid', label: 'MID' },
  { id: 'unlimited', label: 'UNLIMITED' },
];

export const AdminPowerModal: React.FC<AdminPowerModalProps> = ({
  actor,
  onClose,
  onSelfUpdated,
  onNotice,
}) => {
  const [users, setUsers] = useState<AdminUserRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [queryText, setQueryText] = useState('');
  const [savingUid, setSavingUid] = useState<string | null>(null);
  const [pendingSuperAdminTarget, setPendingSuperAdminTarget] = useState<AdminUserRecord | null>(
    null
  );
  const [willpowerBannerUser, setWillpowerBannerUser] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    void listAllUsersForSuperAdmin(actor)
      .then((list) => {
        if (active) setUsers(list);
      })
      .catch((err) => {
        if (active) {
          onNotice(
            'error',
            'Access Denied',
            err instanceof Error ? err.message : 'Unable to load users.'
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [actor, onNotice]);

  const filteredUsers = useMemo(() => {
    const q = queryText.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) =>
        u.displayName.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.tier.toLowerCase().includes(q)
    );
  }, [users, queryText]);

  const handleUpdateTier = async (target: AdminUserRecord, nextTier: MembershipTier) => {
    if (target.tier === nextTier) return;
    setSavingUid(target.uid);
    const prev = users;
    setUsers((list) => list.map((u) => (u.uid === target.uid ? { ...u, tier: nextTier } : u)));
    try {
      await updateUserPermissionsAsSuperAdmin(actor, target.uid, { tier: nextTier });
      if (target.uid === actor.uid) {
        onSelfUpdated?.({ tier: nextTier });
      }
      onNotice(
        'info',
        'Tier Updated',
        `${target.displayName} is now on ${nextTier.toUpperCase()} tier.`
      );
    } catch {
      setUsers(prev);
      onNotice('error', 'Update Failed', 'Could not persist tier change to Firestore.');
    } finally {
      setSavingUid(null);
    }
  };

  const handleToggleAdmin = async (target: AdminUserRecord) => {
    if (target.isSuperAdmin) return;
    const nextAdmin = !target.isAdmin;
    setSavingUid(target.uid);
    const prev = users;
    setUsers((list) =>
      list.map((u) => (u.uid === target.uid ? { ...u, isAdmin: nextAdmin } : u))
    );
    try {
      await updateUserPermissionsAsSuperAdmin(actor, target.uid, { isAdmin: nextAdmin });
      if (target.uid === actor.uid) {
        onSelfUpdated?.({ isAdmin: nextAdmin });
      }
      onNotice(
        'info',
        'Role Updated',
        `${target.displayName} ${nextAdmin ? 'granted' : 'revoked'} Admin unlimited access.`
      );
    } catch {
      setUsers(prev);
      onNotice('error', 'Update Failed', 'Could not update Admin status.');
    } finally {
      setSavingUid(null);
    }
  };

  const handleConfirmPromoteSuperAdmin = async (target: AdminUserRecord) => {
    setSavingUid(target.uid);
    const prev = users;
    setUsers((list) =>
      list.map((u) =>
        u.uid === target.uid ? { ...u, isSuperAdmin: true, isAdmin: true, tier: 'unlimited' } : u
      )
    );
    try {
      await updateUserPermissionsAsSuperAdmin(actor, target.uid, {
        isSuperAdmin: true,
        isAdmin: true,
        tier: 'unlimited',
      });
      if (target.uid === actor.uid) {
        onSelfUpdated?.({ isSuperAdmin: true, isAdmin: true, tier: 'unlimited' });
      }
      setPendingSuperAdminTarget(null);
      setWillpowerBannerUser(target.displayName);
      onNotice(
        'info',
        SUPERADMIN_PROMOTION_WARNING,
        `${target.displayName} promoted to Superadmin. ${SUPERADMIN_PROMOTION_WARNING}.`
      );
    } catch {
      setUsers(prev);
      onNotice('error', 'Promotion Failed', 'Could not promote user to Superadmin.');
    } finally {
      setSavingUid(null);
    }
  };

  if (!actor.isSuperAdmin) {
    return null;
  }

  return (
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-label="Admin Power user management"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.18 }}
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/78 backdrop-blur-2xl p-4 sm:p-6"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 10 }}
        transition={SPRING}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[86vh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl border border-white/[0.09] bg-[#0B0C10]/96 shadow-[0_32px_100px_rgba(0,0,0,0.9)]"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-4 border-b border-white/[0.07] px-6 py-5">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-full bg-[#E5484D]/14 border border-[#E5484D]/30 text-[#E5484D]">
              <Crown className="w-4 h-4" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-[16px] font-semibold tracking-[-0.02em] text-[#F4F4F6]">
                Admin Power
              </h2>
              <p className="text-xs text-[#8A8F98] tabular-nums">
                {users.length} accounts · Manage membership tiers and admin access
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Admin Power panel"
            className="flex h-9 w-9 items-center justify-center rounded-full bg-white/[0.04] hover:bg-white/[0.1] border border-white/[0.08] text-[#8A8F98] hover:text-[#F4F4F6] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Search Input */}
        <div className="border-b border-white/[0.06] px-6 py-3.5 space-y-3">
          <div className="relative flex items-center">
            <Search
              className="pointer-events-none absolute left-3.5 w-4 h-4 text-[#8A8F98]"
              aria-hidden="true"
            />
            <input
              type="search"
              value={queryText}
              onChange={(e) => setQueryText(e.target.value)}
              placeholder="Search users by name, email, or tier..."
              aria-label="Search users"
              className="w-full rounded-2xl border border-white/[0.08] bg-white/[0.03] pl-10 pr-4 py-2.5 text-[13.5px] text-[#F4F4F6] placeholder:text-[#8A8F98]/60 focus:border-white/[0.2] focus:outline-none transition-colors"
            />
          </div>

          {/* Superadmin Promotion Confirmation & Willpower Warning */}
          {pendingSuperAdminTarget ? (
            <div
              data-testid="superadmin-willpower-warning"
              className="rounded-2xl border border-[#E5484D]/45 bg-[#E5484D]/[0.1] p-4 space-y-3"
            >
              <div className="flex items-start gap-3">
                <AlertTriangle className="w-4 h-4 text-[#E5484D] shrink-0 mt-0.5" aria-hidden="true" />
                <div className="space-y-1 min-w-0">
                  <p className="text-[13.5px] font-semibold text-[#F4F4F6]">
                    {SUPERADMIN_PROMOTION_WARNING}
                  </p>
                  <p className="text-xs leading-relaxed text-[#F4F4F6]/80">
                    You are about to promote{' '}
                    <span className="font-medium text-[#F4F4F6]">
                      {pendingSuperAdminTarget.displayName}
                    </span>{' '}
                    to Superadmin with full user-management and celebrity safe-mode exemption
                    privileges.
                  </p>
                </div>
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPendingSuperAdminTarget(null)}
                  className="rounded-full border border-white/[0.12] bg-white/[0.05] hover:bg-white/[0.1] px-3.5 py-1.5 text-xs font-medium text-[#F4F4F6] transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  data-testid="confirm-promote-superadmin-btn"
                  disabled={savingUid === pendingSuperAdminTarget.uid}
                  onClick={() => void handleConfirmPromoteSuperAdmin(pendingSuperAdminTarget)}
                  className="rounded-full bg-[#E5484D] hover:bg-[#FF3B30] px-4 py-1.5 text-xs font-semibold text-[#F4F4F6] transition-colors cursor-pointer disabled:opacity-50"
                >
                  Confirm Superadmin
                </button>
              </div>
            </div>
          ) : willpowerBannerUser ? (
            <div
              data-testid="superadmin-willpower-warning"
              className="flex items-center justify-between gap-3 rounded-2xl border border-[#E5484D]/40 bg-[#E5484D]/[0.09] px-4 py-3"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <Crown className="w-4 h-4 text-[#E5484D] shrink-0" aria-hidden="true" />
                <p className="text-xs text-[#F4F4F6]">
                  <span className="font-semibold text-[#E5484D]">
                    {SUPERADMIN_PROMOTION_WARNING}
                  </span>{' '}
                  — {willpowerBannerUser} now holds Superadmin authority.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setWillpowerBannerUser(null)}
                aria-label="Dismiss Superadmin warning"
                className="text-[#8A8F98] hover:text-[#F4F4F6] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          ) : null}
        </div>

        {/* User Rows */}
        <div className="flex-1 overflow-y-auto px-6 py-2">
          {loading ? (
            <div className="space-y-3 py-4">
              {[0, 1, 2].map((idx) => (
                <div
                  key={idx}
                  className="h-16 rounded-2xl bg-white/[0.03] border border-white/[0.05] animate-pulse"
                />
              ))}
            </div>
          ) : filteredUsers.length === 0 ? (
            <div className="py-16 text-center space-y-1.5">
              <p className="text-sm font-medium text-[#F4F4F6]">No matching users</p>
              <p className="text-xs text-[#8A8F98]">Try a different name or email query.</p>
            </div>
          ) : (
            <div className="divide-y divide-white/[0.06]">
              {filteredUsers.map((user) => {
                const isSaving = savingUid === user.uid;
                const u = user.dailyUsage;
                return (
                  <div
                    key={user.uid}
                    data-testid={`admin-user-row-${user.uid}`}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-4"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2">
                        <p className="text-[14px] font-medium text-[#F4F4F6] truncate">
                          {user.displayName}
                        </p>
                        {user.isSuperAdmin ? (
                          <span className="font-mono text-[10px] tracking-[0.06em] text-[#E5484D]">
                            SUPER ADMIN
                          </span>
                        ) : user.isAdmin ? (
                          <span className="font-mono text-[10px] tracking-[0.06em] text-[#F4F4F6]/70">
                            ADMIN
                          </span>
                        ) : null}
                      </div>
                      <p className="text-xs text-[#8A8F98] truncate">{user.email}</p>
                      <p className="font-mono text-[11px] text-[#8A8F98]/80 tabular-nums">
                        Today: H:{u.highImg} · M:{u.midImg} · L:{u.lowImg} · RAW:{u.rawImg} · Chat:
                        {u.chatMsgs}
                      </p>
                    </div>

                    {/* Interactive Tier Selector + Admin Toggle */}
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <div
                        role="group"
                        aria-label={`Tier for ${user.displayName}`}
                        className="flex items-center rounded-full bg-white/[0.04] border border-white/[0.07] p-0.5"
                      >
                        {TIER_OPTIONS.map((opt) => {
                          const active = user.tier === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              disabled={isSaving}
                              aria-pressed={active}
                              onClick={() => void handleUpdateTier(user, opt.id)}
                              className={`rounded-full px-2.5 py-1 font-mono text-[10.5px] tracking-[0.04em] whitespace-nowrap transition-colors cursor-pointer disabled:opacity-50 ${
                                active
                                  ? opt.id === 'unlimited'
                                    ? 'bg-[#E5484D]/20 text-[#E5484D]'
                                    : 'bg-white/[0.14] text-[#F4F4F6]'
                                  : 'text-[#8A8F98] hover:text-[#F4F4F6]'
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>

                      <button
                        type="button"
                        disabled={isSaving || user.isSuperAdmin}
                        aria-pressed={user.isAdmin || user.isSuperAdmin}
                        onClick={() => void handleToggleAdmin(user)}
                        aria-label={`Toggle Admin role for ${user.displayName}`}
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1.5 font-mono text-[10.5px] whitespace-nowrap border transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                          user.isAdmin || user.isSuperAdmin
                            ? 'border-[#E5484D]/35 bg-[#E5484D]/12 text-[#E5484D]'
                            : 'border-white/[0.08] bg-white/[0.03] text-[#8A8F98] hover:text-[#F4F4F6]'
                        }`}
                      >
                        <Shield className="w-3 h-3" aria-hidden="true" />
                        <span>{user.isSuperAdmin ? 'Owner' : user.isAdmin ? 'Admin' : 'Member'}</span>
                      </button>

                      {!user.isSuperAdmin ? (
                        <button
                          type="button"
                          data-testid={`promote-superadmin-btn-${user.uid}`}
                          disabled={isSaving}
                          onClick={() => setPendingSuperAdminTarget(user)}
                          title="Promote to Superadmin"
                          aria-label={`Promote ${user.displayName} to Superadmin`}
                          className="inline-flex items-center gap-1 rounded-full border border-white/[0.09] hover:border-[#E5484D]/45 bg-white/[0.03] hover:bg-[#E5484D]/12 px-2.5 py-1.5 font-mono text-[10.5px] text-[#8A8F98] hover:text-[#E5484D] whitespace-nowrap transition-colors cursor-pointer disabled:opacity-45"
                        >
                          <Crown className="w-3 h-3" aria-hidden="true" />
                          <span>Super</span>
                        </button>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </motion.div>
    </motion.div>
  );
};
