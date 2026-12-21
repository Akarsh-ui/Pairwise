import { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Plus,
  Calendar,
  Clock,
  Link2,
  Copy,
  Check,
  Play,
  ArrowUpRight,
  Trash2,
  LogOut,
  ShieldCheck,
  X,
  Menu,
  UserPlus,
  Ban,
} from 'lucide-react';
import { PairwiseLogo } from '../components/Logo';
import { Avatar, AVATAR_PALETTE } from '../components/Avatar';
import { AnimatedCounter } from '../components/AnimatedCounter';
import { MiniCalendar } from '../components/MiniCalendar';
import { ScheduleSessionModal } from '../components/ScheduleSessionModal';
import { useAuth } from '../context/AuthContext';
import { useSocket } from '../context/SocketContext';
import {
  formatConductedDate,
  formatDateTime,
  formatTimeUntil,
  getStatusLabel,
  getStatusTextClass,
  isSameDay,
} from '../lib/format';
import { AVATAR_COLORS, AVATAR_STYLES, validateName } from '../lib/validation';
import type {
  AvatarColor,
  AvatarStyle,
  DashboardPayload,
  SessionStatus,
  SessionSummary,
  StudentDirectoryEntry,
} from '../lib/types';

type DashboardTab = 'overview' | 'people' | 'meetings' | 'profile' | 'settings';

interface DashboardPageProps {
  onOpenSession: (publicId: string) => void;
  onNotify: (kind: 'success' | 'error' | 'info', text: string) => void;
}

function upsertSession(
  list: SessionSummary[],
  incoming: SessionSummary,
): SessionSummary[] {
  const idx = list.findIndex((s) => s.publicId === incoming.publicId);
  if (idx === -1) return [incoming, ...list];
  const next = [...list];
  next[idx] = { ...next[idx], ...incoming };
  return next;
}

function recomputeDashboard(
  prev: DashboardPayload | null,
  sessions: SessionSummary[],
): DashboardPayload | null {
  if (!prev) return prev;
  const upcoming = sessions
    .filter(
      (s) =>
        s.status === 'live' ||
        s.status === 'waiting' ||
        s.status === 'scheduled',
    )
    .sort(
      (a, b) =>
        new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime(),
    );
  const completed = sessions
    .filter((s) => s.status === 'ended' || s.status === 'expired')
    .sort(
      (a, b) =>
        new Date(b.endedAt || b.scheduledAt).getTime() -
        new Date(a.endedAt || a.scheduledAt).getTime(),
    );
  const cancelled = sessions
    .filter((s) => s.status === 'cancelled')
    .sort(
      (a, b) =>
        new Date(b.endedAt || b.scheduledAt).getTime() -
        new Date(a.endedAt || a.scheduledAt).getTime(),
    );
  const liveCount = upcoming.filter((s) => s.status === 'live').length;
  const pendingCount = upcoming.filter(
    (s) => s.status === 'waiting' || s.status === 'scheduled',
  ).length;
  const endedCount = completed.filter((s) => s.status === 'ended').length;
  const totalCompletedMinutes = completed
    .filter((s) => s.status === 'ended')
    .reduce((sum, s) => sum + (s.durationMinutes || 0), 0);
  return {
    ...prev,
    upcomingSessions: upcoming,
    completedSessions: completed,
    cancelledSessions: cancelled,
    metrics: {
      ...prev.metrics,
      upcomingCount: upcoming.length,
      liveCount,
      completedCount: endedCount,
      cancelledCount: cancelled.length,
      pendingCount,
      totalCompletedMinutes,
    },
  };
}

export function DashboardPage({ onOpenSession, onNotify }: DashboardPageProps) {
  const { user, logout, apiFetch, refreshUser } = useAuth();
  const { socket, reconnectCount } = useSocket();
  const isMentor = user?.role === 'mentor';

  const [tab, setTab] = useState<DashboardTab>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [dashboard, setDashboard] = useState<DashboardPayload | null>(null);
  const [allSessions, setAllSessions] = useState<SessionSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [showSchedule, setShowSchedule] = useState(false);

  const [meetingCategory, setMeetingCategory] = useState<
    'all' | 'upcoming' | 'live' | 'completed' | 'cancelled'
  >('all');
  const [selectedDate, setSelectedDate] = useState<Date | null>(null);
  const [selectedDetail, setSelectedDetail] = useState<SessionSummary | null>(
    null,
  );
  const [assignTarget, setAssignTarget] = useState<SessionSummary | null>(null);
  const [assignStudentId, setAssignStudentId] = useState<string>('');
  const [assigning, setAssigning] = useState(false);
  const [cancelTarget, setCancelTarget] = useState<SessionSummary | null>(null);
  const [cancelling, setCancelling] = useState(false);

  const [freshInvite, setFreshInvite] = useState<{
    publicId: string;
    url: string;
  } | null>(null);
  const [copiedInvite, setCopiedInvite] = useState(false);

  const [newStudentEmail, setNewStudentEmail] = useState('');
  const [newStudentNotes, setNewStudentNotes] = useState('');
  const [addingStudent, setAddingStudent] = useState(false);

  const [profileName, setProfileName] = useState(user?.name ?? '');
  const [headline, setHeadline] = useState(user?.profile?.headline ?? '');
  const [bio, setBio] = useState(user?.profile?.bio ?? '');
  const [expertise, setExpertise] = useState(user?.profile?.expertise ?? '');
  const [timezone, setTimezone] = useState(user?.profile?.timezone ?? 'UTC');
  const [githubUrl, setGithubUrl] = useState(user?.profile?.githubUrl ?? '');
  const [avatarColor, setAvatarColor] = useState<AvatarColor>(
    user?.avatarColor ?? (isMentor ? 'cobalt' : 'tangerine'),
  );
  const [avatarStyle, setAvatarStyle] = useState<AvatarStyle>(
    user?.avatarStyle ?? 'geometric',
  );
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);

  const loadData = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const [dashRes, sessRes] = await Promise.all([
          apiFetch<DashboardPayload>('/api/dashboard'),
          apiFetch<{ sessions: SessionSummary[] }>('/api/sessions'),
        ]);
        setDashboard(dashRes);
        setAllSessions(sessRes.sessions);
      } catch (err) {
        if (!silent) {
          onNotify(
            'error',
            err instanceof Error ? err.message : 'Could not load workspace.',
          );
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [apiFetch, onNotify],
  );

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  useEffect(() => {
    apiFetch<{ user: NonNullable<typeof user> }>('/api/auth/me')
      .then((res) => {
        setProfileName(res.user.name);
        setHeadline(res.user.profile?.headline ?? '');
        setBio(res.user.profile?.bio ?? '');
        setExpertise(res.user.profile?.expertise ?? '');
        setTimezone(res.user.profile?.timezone ?? 'UTC');
        setGithubUrl(res.user.profile?.githubUrl ?? '');
        setAvatarColor(res.user.avatarColor);
        setAvatarStyle(res.user.avatarStyle);
      })
      .catch(() => undefined);
  }, [apiFetch]);

  // Real-time dashboard updates via the shared SocketProvider connection
  useEffect(() => {
    if (!socket || !user) return;

    const patchSession = (
      publicId: string,
      patch: Partial<SessionSummary>,
    ) => {
      setAllSessions((prev) => {
        const next = prev.map((s) =>
          s.publicId === publicId ? { ...s, ...patch } : s,
        );
        setDashboard((dash) => recomputeDashboard(dash, next));
        return next;
      });
      setSelectedDetail((curr) =>
        curr && curr.publicId === publicId ? { ...curr, ...patch } : curr,
      );
    };

    const handleScheduled = (payload: { session: SessionSummary }) => {
      if (!payload?.session) return;
      let isNew = false;
      setAllSessions((prev) => {
        isNew = !prev.some((s) => s.publicId === payload.session.publicId);
        const next = upsertSession(prev, payload.session);
        setDashboard((dash) => recomputeDashboard(dash, next));
        return next;
      });
      if (isNew) {
        onNotify(
          'info',
          `New meeting scheduled: ${payload.session.title}`,
        );
      }
    };

    const handleStarted = (payload: {
      publicId: string;
      startedAt?: string | null;
      session?: SessionSummary;
    }) => {
      if (!payload?.publicId) return;
      if (payload.session) {
        setAllSessions((prev) => {
          const next = upsertSession(prev, payload.session!);
          setDashboard((dash) => recomputeDashboard(dash, next));
          return next;
        });
      } else {
        patchSession(payload.publicId, {
          status: 'live',
          ...(payload.startedAt !== undefined
            ? { startedAt: payload.startedAt }
            : {}),
        });
      }
      if (!isMentor) {
        onNotify(
          'success',
          'Your mentor has started the meeting. You can join now.',
        );
      }
    };

    const handleJoined = (payload: {
      publicId: string;
      student?: SessionSummary['student'];
      status?: SessionStatus;
      session?: SessionSummary;
    }) => {
      if (!payload?.publicId) return;
      if (payload.session) {
        setAllSessions((prev) => {
          const next = upsertSession(prev, payload.session!);
          setDashboard((dash) => recomputeDashboard(dash, next));
          return next;
        });
      } else {
        patchSession(payload.publicId, {
          ...(payload.student ? { student: payload.student } : {}),
          ...(payload.status ? { status: payload.status } : {}),
        });
      }
      if (isMentor && payload.student) {
        onNotify(
          'info',
          `${payload.student.name} accepted your invitation.`,
        );
      }
    };

    const handleEnded = (payload: {
      publicId: string;
      endedAt?: string | null;
    }) => {
      if (!payload?.publicId) return;
      patchSession(payload.publicId, {
        status: 'ended',
        description: '',
        hasInviteLink: false,
        endedAt: payload.endedAt ?? new Date().toISOString(),
      });
    };

    const handleCancelled = (payload: {
      publicId: string;
      endedAt?: string | null;
      session?: SessionSummary;
    }) => {
      if (!payload?.publicId) return;
      if (payload.session) {
        setAllSessions((prev) => {
          const next = upsertSession(prev, payload.session!);
          setDashboard((dash) => recomputeDashboard(dash, next));
          return next;
        });
        setSelectedDetail((curr) =>
          curr && curr.publicId === payload.publicId
            ? payload.session!
            : curr,
        );
      } else {
        patchSession(payload.publicId, {
          status: 'cancelled',
          description: '',
          hasInviteLink: false,
          endedAt: payload.endedAt ?? new Date().toISOString(),
        });
      }
      if (!isMentor) {
        onNotify('info', 'A scheduled meeting was cancelled by your mentor.');
      }
    };

    const handleUnassigned = (payload: { publicId: string }) => {
      if (!payload?.publicId) return;
      setAllSessions((prev) => {
        const next = prev.filter((s) => s.publicId !== payload.publicId);
        setDashboard((dash) => recomputeDashboard(dash, next));
        return next;
      });
      setSelectedDetail((curr) =>
        curr && curr.publicId === payload.publicId ? null : curr,
      );
    };

    const handleUpdateEvent = (payload: {
      publicId: string;
      status?: SessionStatus;
      sharedCodingEnabled?: boolean;
      startedAt?: string | null;
      endedAt?: string | null;
      student?: SessionSummary['student'];
      session?: SessionSummary;
    }) => {
      if (!payload?.publicId) return;
      if (payload.session) {
        setAllSessions((prev) => {
          const next = upsertSession(prev, payload.session!);
          setDashboard((dash) => recomputeDashboard(dash, next));
          return next;
        });
        setSelectedDetail((curr) =>
          curr && curr.publicId === payload.publicId ? payload.session! : curr,
        );
        return;
      }
      patchSession(payload.publicId, {
        ...(payload.status ? { status: payload.status } : {}),
        ...(payload.sharedCodingEnabled !== undefined
          ? { sharedCodingEnabled: payload.sharedCodingEnabled }
          : {}),
        ...(payload.startedAt !== undefined
          ? { startedAt: payload.startedAt }
          : {}),
        ...(payload.endedAt !== undefined
          ? { endedAt: payload.endedAt }
          : {}),
        ...(payload.student !== undefined ? { student: payload.student } : {}),
        ...(payload.status === 'ended' || payload.status === 'cancelled'
          ? { description: '', hasInviteLink: false }
          : {}),
      });
    };

    socket.on('session:scheduled', handleScheduled);
    socket.on('session:started', handleStarted);
    socket.on('session:joined', handleJoined);
    socket.on('session:ended', handleEnded);
    socket.on('session:cancelled', handleCancelled);
    socket.on('session:unassigned', handleUnassigned);
    socket.on('session:updated', handleUpdateEvent);
    socket.on('session:status-updated', handleUpdateEvent);

    return () => {
      socket.off('session:scheduled', handleScheduled);
      socket.off('session:started', handleStarted);
      socket.off('session:joined', handleJoined);
      socket.off('session:ended', handleEnded);
      socket.off('session:cancelled', handleCancelled);
      socket.off('session:unassigned', handleUnassigned);
      socket.off('session:updated', handleUpdateEvent);
      socket.off('session:status-updated', handleUpdateEvent);
    };
  }, [socket, user?.id, isMentor, onNotify]);

  // Re-fetch authoritative dashboard state whenever the shared socket reconnects
  useEffect(() => {
    if (reconnectCount === 0) return;
    void loadData(true);
  }, [reconnectCount, loadData]);

  // Recover missed updates when a user switches back to this tab or wakes their laptop
  useEffect(() => {
    const handleFocus = () => {
      if (document.visibilityState === 'visible') {
        void loadData(true);
      }
    };
    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleFocus);
    return () => {
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleFocus);
    };
  }, [loadData]);

  async function handleStartSession(publicId: string) {
    try {
      await apiFetch(`/api/sessions/${publicId}/start`, { method: 'POST' });
      onNotify('success', 'Meeting started. Your student can join now.');
      onOpenSession(publicId);
    } catch (err) {
      onNotify(
        'error',
        err instanceof Error ? err.message : 'Unable to start meeting.',
      );
    }
  }

  async function handleEndFromDetail(publicId: string) {
    try {
      await apiFetch(`/api/sessions/${publicId}/end`, { method: 'POST' });
      onNotify(
        'info',
        'Meeting ended. Messages and shared code were cleared.',
      );
      setSelectedDetail(null);
      void loadData(true);
    } catch (err) {
      onNotify(
        'error',
        err instanceof Error ? err.message : 'Could not end meeting.',
      );
    }
  }

  async function handleRegenerateInvite(publicId: string) {
    try {
      const res = await apiFetch<{ inviteUrl: string }>(
        `/api/sessions/${publicId}/invite`,
        { method: 'POST' },
      );
      setFreshInvite({ publicId, url: res.inviteUrl });
      setCopiedInvite(false);
      onNotify('success', 'Fresh invitation link created.');
    } catch (err) {
      onNotify(
        'error',
        err instanceof Error ? err.message : 'Could not create invite link.',
      );
    }
  }

  function openAssignModal(session: SessionSummary) {
    setAssignTarget(session);
    setAssignStudentId(session.student ? String(session.student.id) : '');
  }

  async function handleAssignSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!assignTarget) return;
    setAssigning(true);
    try {
      const res = await apiFetch<{ session: SessionSummary }>(
        `/api/sessions/${assignTarget.publicId}/assign`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            studentId: assignStudentId ? Number(assignStudentId) : null,
          }),
        },
      );
      setAllSessions((prev) => {
        const next = upsertSession(prev, res.session);
        setDashboard((dash) => recomputeDashboard(dash, next));
        return next;
      });
      if (selectedDetail?.publicId === res.session.publicId) {
        setSelectedDetail(res.session);
      }
      onNotify(
        'success',
        res.session.student
          ? `Assigned to ${res.session.student.name}. It now appears on their dashboard.`
          : 'Student unassigned from this meeting.',
      );
      setAssignTarget(null);
      void loadData(true);
    } catch (err) {
      onNotify(
        'error',
        err instanceof Error ? err.message : 'Could not assign student.',
      );
    } finally {
      setAssigning(false);
    }
  }

  async function handleConfirmCancel() {
    if (!cancelTarget) return;
    setCancelling(true);
    try {
      const res = await apiFetch<{ session: SessionSummary }>(
        `/api/sessions/${cancelTarget.publicId}/cancel`,
        { method: 'POST' },
      );
      if (res.session) {
        setAllSessions((prev) => {
          const next = upsertSession(prev, res.session);
          setDashboard((dash) => recomputeDashboard(dash, next));
          return next;
        });
      }
      if (selectedDetail?.publicId === cancelTarget.publicId) {
        setSelectedDetail(null);
      }
      setCancelTarget(null);
      onNotify(
        'info',
        'Meeting cancelled. Temporary chat, code, and invite links were cleared.',
      );
      void loadData(true);
    } catch (err) {
      onNotify(
        'error',
        err instanceof Error ? err.message : 'Could not cancel meeting.',
      );
    } finally {
      setCancelling(false);
    }
  }

  async function handleAddStudent(e: React.FormEvent) {
    e.preventDefault();
    if (!newStudentEmail.trim()) return;
    setAddingStudent(true);
    try {
      await apiFetch('/api/students', {
        method: 'POST',
        body: JSON.stringify({
          email: newStudentEmail.trim(),
          notes: newStudentNotes.trim(),
        }),
      });
      setNewStudentEmail('');
      setNewStudentNotes('');
      onNotify('success', 'Student added to your list.');
      void loadData(true);
    } catch (err) {
      onNotify(
        'error',
        err instanceof Error ? err.message : 'Could not add student.',
      );
    } finally {
      setAddingStudent(false);
    }
  }

  async function handleRemoveStudent(studentId: number) {
    try {
      await apiFetch(`/api/students/${studentId}`, { method: 'DELETE' });
      onNotify('info', 'Student removed from your list.');
      void loadData(true);
    } catch (err) {
      onNotify(
        'error',
        err instanceof Error ? err.message : 'Could not remove student.',
      );
    }
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    const err = validateName(profileName);
    if (err) {
      setProfileError(err);
      return;
    }
    setProfileError(null);
    setSavingProfile(true);
    try {
      await apiFetch('/api/profile', {
        method: 'PUT',
        body: JSON.stringify({
          name: profileName.trim(),
          headline: headline.trim(),
          bio: bio.trim(),
          expertise: expertise.trim(),
          timezone: timezone.trim(),
          githubUrl: githubUrl.trim(),
          avatarColor,
          avatarStyle,
        }),
      });
      await refreshUser();
      onNotify('success', 'Profile saved.');
    } catch (e2) {
      setProfileError(
        e2 instanceof Error ? e2.message : 'Could not update profile.',
      );
    } finally {
      setSavingProfile(false);
    }
  }

  const navItems: Array<{ id: DashboardTab; label: string }> = [
    { id: 'overview', label: 'Overview' },
    { id: 'people', label: isMentor ? 'Students' : 'My Mentor' },
    { id: 'meetings', label: 'Meetings' },
    { id: 'profile', label: 'Profile' },
    { id: 'settings', label: 'Settings' },
  ];

  const directoryStudents: StudentDirectoryEntry[] =
    dashboard?.directoryStudents ??
    (dashboard?.students ?? []).map((st) => ({
      id: st.id,
      name: st.name,
      email: st.email,
      avatarColor: st.avatarColor,
      avatarStyle: st.avatarStyle,
      linked: true,
    }));

  const categorySessions = allSessions
    .filter((s) => {
      if (selectedDate && !isSameDay(new Date(s.scheduledAt), selectedDate)) {
        return false;
      }
      if (meetingCategory === 'all') return true;
      if (meetingCategory === 'live') return s.status === 'live';
      if (meetingCategory === 'completed') {
        return s.status === 'ended' || s.status === 'expired';
      }
      if (meetingCategory === 'cancelled') return s.status === 'cancelled';
      return s.status === 'scheduled' || s.status === 'waiting';
    })
    .sort((a, b) => {
      if (meetingCategory === 'completed' || meetingCategory === 'cancelled') {
        return (
          new Date(b.endedAt || b.scheduledAt).getTime() -
          new Date(a.endedAt || a.scheduledAt).getTime()
        );
      }
      return (
        new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime()
      );
    });

  return (
    <div className="min-h-screen bg-[#FAFAF7] text-[#17181D] flex flex-col">
      {/* Compact Top Navigation */}
      <header className="sticky top-0 z-30 bg-[#FAFAF7]/92 backdrop-blur-md border-b border-[#17181D]/10">
        <div className="max-w-[1240px] mx-auto px-5 md:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-6">
            <button
              type="button"
              onClick={() => setTab('overview')}
              className="cursor-pointer whitespace-nowrap shrink-0"
            >
              <PairwiseLogo size="sm" />
            </button>

            <nav
              className="hidden md:flex items-center gap-1"
              aria-label="Workspace navigation"
            >
              {navItems.map((item) => {
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTab(item.id)}
                    className={`relative px-3.5 py-2 text-sm font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? 'text-[#17181D]'
                        : 'text-[#5F6372] hover:text-[#17181D]'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="pairwise-nav-underline"
                        transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                        className="absolute inset-x-3 -bottom-[11px] h-[2.5px] rounded-full bg-[#FF7139]"
                      />
                    )}
                    {item.label}
                  </button>
                );
              })}
            </nav>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {isMentor && (
              <motion.button
                whileHover={{ y: -1 }}
                whileTap={{ scale: 0.98 }}
                type="button"
                onClick={() => setShowSchedule(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm font-semibold bg-[#FF7139] text-white rounded-xl hover:bg-[#E2541C] transition-colors whitespace-nowrap cursor-pointer"
              >
                <Plus className="h-4 w-4" />
                <span className="hidden sm:inline">Schedule</span>
              </motion.button>
            )}

            <button
              type="button"
              onClick={() => setTab('profile')}
              className="flex items-center gap-2 pl-1 pr-2 py-1 rounded-xl hover:bg-[#F2F0E8] transition-colors cursor-pointer"
              aria-label="Open profile"
            >
              <Avatar
                name={user?.name ?? 'User'}
                color={user?.avatarColor ?? 'cobalt'}
                style={user?.avatarStyle ?? 'geometric'}
                size="sm"
              />
              <span className="hidden sm:inline text-xs font-semibold text-[#17181D] max-w-[110px] truncate">
                {user?.name?.split(' ')[0]}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="md:hidden p-2 rounded-lg text-[#17181D] hover:bg-[#F2F0E8] cursor-pointer"
              aria-label="Toggle navigation menu"
            >
              {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          </div>
        </div>

        <AnimatePresence>
          {mobileMenuOpen && (
            <motion.nav
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              className="md:hidden border-t border-[#17181D]/10 bg-white overflow-hidden"
            >
              <div className="px-5 py-3 flex flex-col gap-1">
                {navItems.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setTab(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full text-left px-3 py-2.5 text-sm font-semibold rounded-lg cursor-pointer ${
                      tab === item.id
                        ? 'bg-[#FFD447]/40 text-[#17181D]'
                        : 'text-[#5F6372]'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </motion.nav>
          )}
        </AnimatePresence>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-[1240px] w-full mx-auto px-5 md:px-8 py-8 md:py-10">
        {loading ? (
          <div className="space-y-6">
            <div className="h-10 w-72 bg-[#17181D]/6 rounded-xl animate-pulse" />
            <div className="h-28 w-full bg-white rounded-2xl border border-[#17181D]/8 animate-pulse" />
            <div className="h-64 w-full bg-white rounded-2xl border border-[#17181D]/8 animate-pulse" />
          </div>
        ) : (
          <AnimatePresence mode="wait">
            <motion.div
              key={tab}
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            >
              {tab === 'overview' ? (
                <OverviewView
                  isMentor={isMentor}
                  userName={user?.name ?? ''}
                  dashboard={dashboard}
                  allSessions={allSessions}
                  onSchedule={() => setShowSchedule(true)}
                  onOpenMeetings={() => setTab('meetings')}
                  onOpenSession={onOpenSession}
                  onStartSession={handleStartSession}
                  onEndSession={handleEndFromDetail}
                  onRegenerateInvite={handleRegenerateInvite}
                  onAssignStudent={openAssignModal}
                  onCancelRequest={setCancelTarget}
                  onViewDetail={setSelectedDetail}
                />
              ) : tab === 'people' ? (
                isMentor ? (
                  <StudentsView
                    students={dashboard?.students ?? []}
                    newEmail={newStudentEmail}
                    newNotes={newStudentNotes}
                    adding={addingStudent}
                    onChangeEmail={setNewStudentEmail}
                    onChangeNotes={setNewStudentNotes}
                    onAdd={handleAddStudent}
                    onRemove={handleRemoveStudent}
                    onSchedule={() => setShowSchedule(true)}
                  />
                ) : (
                  <StudentMentorView mentors={dashboard?.mentors ?? []} />
                )
              ) : tab === 'meetings' ? (
                <MeetingsView
                  isMentor={isMentor}
                  allSessions={allSessions}
                  visibleSessions={categorySessions}
                  category={meetingCategory}
                  selectedDate={selectedDate}
                  onCategoryChange={setMeetingCategory}
                  onSelectDate={setSelectedDate}
                  onSchedule={() => setShowSchedule(true)}
                  onOpenSession={onOpenSession}
                  onStartSession={handleStartSession}
                  onRegenerateInvite={handleRegenerateInvite}
                  onAssignStudent={openAssignModal}
                  onCancelRequest={setCancelTarget}
                  onViewDetail={setSelectedDetail}
                />
              ) : tab === 'profile' ? (
                <ProfileView
                  role={user?.role ?? 'student'}
                  email={user?.email ?? ''}
                  name={profileName}
                  headline={headline}
                  bio={bio}
                  expertise={expertise}
                  timezone={timezone}
                  githubUrl={githubUrl}
                  avatarColor={avatarColor}
                  avatarStyle={avatarStyle}
                  saving={savingProfile}
                  error={profileError}
                  onName={(v) => {
                    setProfileName(v);
                    setProfileError(null);
                  }}
                  onHeadline={setHeadline}
                  onBio={setBio}
                  onExpertise={setExpertise}
                  onTimezone={setTimezone}
                  onGithubUrl={setGithubUrl}
                  onColor={setAvatarColor}
                  onStyle={setAvatarStyle}
                  onSave={handleSaveProfile}
                />
              ) : (
                <SettingsView
                  email={user?.email ?? ''}
                  role={user?.role ?? 'student'}
                  onLogout={() => void logout()}
                />
              )}
            </motion.div>
          </AnimatePresence>
        )}
      </main>

      {/* Schedule Modal */}
      <AnimatePresence>
        {showSchedule && isMentor && (
          <ScheduleSessionModal
            students={directoryStudents}
            onClose={() => setShowSchedule(false)}
            onCreated={(session) => {
              setAllSessions((prev) => {
                const next = upsertSession(prev, session);
                setDashboard((dash) => recomputeDashboard(dash, next));
                return next;
              });
              void loadData(true);
            }}
          />
        )}
      </AnimatePresence>

      {/* Fresh Invite Link Modal */}
      <AnimatePresence>
        {freshInvite && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-[#17181D]/50 backdrop-blur-[2px] px-4"
            onClick={() => setFreshInvite(null)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md bg-white border border-[#17181D]/12 rounded-2xl p-6 space-y-4 shadow-xl"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-display text-lg font-bold text-[#17181D]">
                  New Invitation Link
                </h3>
                <button
                  type="button"
                  onClick={() => setFreshInvite(null)}
                  className="text-[#7A7E8C] hover:text-[#17181D] cursor-pointer"
                  aria-label="Close"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <p className="text-xs text-[#5F6372] leading-relaxed">
                Earlier links for this meeting no longer work. Share this fresh
                link with your student.
              </p>
              <div className="p-2.5 bg-[#F2F0E8] border border-[#17181D]/12 rounded-xl flex items-center gap-2">
                <Link2 className="h-4 w-4 text-[#3765F5] shrink-0" />
                <input
                  type="text"
                  readOnly
                  value={freshInvite.url}
                  className="flex-1 text-xs font-mono bg-transparent text-[#17181D] focus:outline-none truncate"
                />
                <button
                  type="button"
                  onClick={async () => {
                    await navigator.clipboard
                      .writeText(freshInvite.url)
                      .catch(() => undefined);
                    setCopiedInvite(true);
                  }}
                  className={`inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg cursor-pointer transition-colors ${
                    copiedInvite
                      ? 'bg-[#B9E84B] text-[#17181D]'
                      : 'bg-[#FF7139] text-white hover:bg-[#E2541C]'
                  }`}
                >
                  {copiedInvite ? (
                    <Check className="h-3.5 w-3.5" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  {copiedInvite ? 'Copied' : 'Copy'}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Session Detail Dialog */}
      <AnimatePresence>
        {selectedDetail && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-[#17181D]/50 backdrop-blur-[2px] px-4"
            onClick={() => setSelectedDetail(null)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md bg-white border border-[#17181D]/12 rounded-2xl p-6 space-y-4 shadow-xl"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className={`text-xs ${getStatusTextClass(selectedDetail.status)}`}>
                    {getStatusLabel(selectedDetail.status)}
                  </p>
                  <h3 className="font-display text-xl font-bold text-[#17181D] mt-1">
                    {selectedDetail.title}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedDetail(null)}
                  className="text-[#7A7E8C] hover:text-[#17181D] cursor-pointer"
                  aria-label="Close"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="py-3 border-y border-[#17181D]/10 space-y-2.5 text-xs text-[#4F5362]">
                <p>
                  Date:{' '}
                  <span className="font-semibold text-[#17181D] tabular-nums">
                    {formatConductedDate(
                      selectedDetail.endedAt || selectedDetail.scheduledAt,
                    )}
                  </span>
                </p>
                <p>
                  Duration:{' '}
                  <span className="font-semibold text-[#17181D] tabular-nums">
                    {selectedDetail.durationMinutes} minutes
                  </span>
                </p>
                <p>
                  Mentor:{' '}
                  <span className="font-semibold text-[#17181D]">
                    {selectedDetail.mentor.name}
                  </span>
                </p>
                <p>
                  Student:{' '}
                  <span className="font-semibold text-[#17181D]">
                    {selectedDetail.student?.name ?? 'Open invitation'}
                  </span>
                </p>
              </div>

              {selectedDetail.status === 'ended' ||
              selectedDetail.status === 'cancelled' ? (
                <div className="flex items-start gap-2.5 p-3 rounded-xl bg-[#F2F0E8] text-xs text-[#4F5362]">
                  <ShieldCheck className="h-4 w-4 text-[#3765F5] shrink-0 mt-0.5" />
                  <span>
                    {selectedDetail.status === 'cancelled'
                      ? 'This meeting was cancelled. Temporary chat, code, and invitation links were cleared.'
                      : 'Messages, shared code, and invitation links were cleared when this meeting ended.'}
                  </span>
                </div>
              ) : (
                <div className="space-y-3 pt-1">
                  {!isMentor && selectedDetail.status !== 'live' && (
                    <p className="text-xs text-[#5F6372]">
                      Waiting for your mentor to start the session.
                    </p>
                  )}
                  {!isMentor && selectedDetail.status === 'live' && (
                    <p className="text-xs font-semibold text-[#17181D] bg-[#EBF9C8] border border-[#B9E84B] rounded-lg px-3 py-2">
                      Your mentor has started the meeting. You can join now.
                    </p>
                  )}
                  <div className="flex flex-wrap justify-end gap-2">
                    {isMentor && (
                      <button
                        type="button"
                        onClick={() => openAssignModal(selectedDetail)}
                        className="px-3 py-2 text-xs font-semibold text-[#17181D] bg-[#F2F0E8] rounded-xl hover:bg-[#FFD447]/60 cursor-pointer"
                      >
                        {selectedDetail.student ? 'Change Student' : 'Assign Student'}
                      </button>
                    )}
                    {isMentor && (
                      <button
                        type="button"
                        onClick={() => handleRegenerateInvite(selectedDetail.publicId)}
                        className="px-3.5 py-2 text-xs font-semibold text-[#3765F5] bg-[#EBF0FF] rounded-xl cursor-pointer"
                      >
                        New Invite Link
                      </button>
                    )}
                    {isMentor &&
                      (selectedDetail.status === 'scheduled' ||
                        selectedDetail.status === 'waiting') && (
                        <button
                          type="button"
                          onClick={() => setCancelTarget(selectedDetail)}
                          className="px-3.5 py-2 text-xs font-semibold text-[#DC3D3A] border border-[#DC3D3A]/30 rounded-xl hover:bg-[#FFF1F0] cursor-pointer"
                        >
                          Cancel
                        </button>
                      )}
                    {isMentor && selectedDetail.status === 'live' && (
                      <button
                        type="button"
                        onClick={() => handleEndFromDetail(selectedDetail.publicId)}
                        className="px-3.5 py-2 text-xs font-semibold text-[#DC3D3A] border border-[#DC3D3A]/30 rounded-xl hover:bg-[#FFF1F0] cursor-pointer"
                      >
                        End Session
                      </button>
                    )}
                    {!isMentor && selectedDetail.status !== 'live' ? (
                      <button
                        type="button"
                        disabled
                        className="px-4 py-2 text-xs font-semibold bg-[#E8E6DE] text-[#7A7E8C] rounded-xl cursor-not-allowed"
                      >
                        Join Meeting
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          const id = selectedDetail.publicId;
                          setSelectedDetail(null);
                          if (
                            isMentor &&
                            (selectedDetail.status === 'scheduled' ||
                              selectedDetail.status === 'waiting')
                          ) {
                            void handleStartSession(id);
                          } else {
                            onOpenSession(id);
                          }
                        }}
                        className={`px-4 py-2 text-xs font-semibold rounded-xl cursor-pointer ${
                          !isMentor && selectedDetail.status === 'live'
                            ? 'bg-[#B9E84B] text-[#17181D] hover:bg-[#a9da39] pairwise-join-ready'
                            : 'bg-[#17181D] text-white hover:bg-[#3765F5]'
                        }`}
                      >
                        {isMentor &&
                        (selectedDetail.status === 'scheduled' ||
                          selectedDetail.status === 'waiting')
                          ? 'Start Meeting'
                          : 'Join Meeting'}
                      </button>
                    )}
                  </div>
                </div>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Assign Student Modal */}
      <AnimatePresence>
        {assignTarget && isMentor && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-[#17181D]/55 backdrop-blur-[2px] px-4"
            onClick={() => setAssignTarget(null)}
          >
            <motion.form
              initial={{ opacity: 0, scale: 0.96, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96 }}
              onClick={(e) => e.stopPropagation()}
              onSubmit={handleAssignSubmit}
              className="w-full max-w-md bg-white border border-[#17181D]/12 rounded-2xl p-6 space-y-4 shadow-xl"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="font-display text-lg font-bold text-[#17181D]">
                    Assign Student
                  </h3>
                  <p className="text-xs text-[#5F6372] mt-0.5 truncate">
                    {assignTarget.title}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setAssignTarget(null)}
                  className="text-[#7A7E8C] hover:text-[#17181D] cursor-pointer"
                  aria-label="Close"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#17181D] mb-1.5">
                  Select registered student
                </label>
                <select
                  value={assignStudentId}
                  onChange={(e) => setAssignStudentId(e.target.value)}
                  className="w-full px-3 py-2.5 text-sm border border-[#17181D]/15 rounded-xl bg-white focus:outline-none focus:border-[#3765F5]"
                >
                  <option value="">Unassigned (open invite link only)</option>
                  {directoryStudents.map((st) => (
                    <option key={st.id} value={String(st.id)}>
                      {st.name} ({st.email})
                    </option>
                  ))}
                </select>
                <p className="mt-2 text-[11px] text-[#5F6372] leading-relaxed">
                  The assigned student will see this meeting on their dashboard
                  immediately and can join once you start it.
                </p>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAssignTarget(null)}
                  className="px-4 py-2 text-xs font-semibold text-[#5F6372] hover:text-[#17181D] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={assigning}
                  className="px-4 py-2 text-xs font-semibold bg-[#FF7139] text-white rounded-xl hover:bg-[#E2541C] disabled:opacity-60 cursor-pointer"
                >
                  {assigning ? 'Saving...' : 'Save Assignment'}
                </button>
              </div>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Cancel Session Confirmation Modal */}
      <AnimatePresence>
        {cancelTarget && isMentor && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-[#17181D]/55 backdrop-blur-[2px] px-4"
            onClick={() => setCancelTarget(null)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-sm bg-white border border-[#17181D]/12 rounded-2xl p-6 space-y-4 shadow-xl"
            >
              <div>
                <h3 className="font-display text-lg font-bold text-[#17181D]">
                  Cancel this meeting?
                </h3>
                <p className="text-xs text-[#5F6372] mt-1.5 leading-relaxed">
                  <span className="font-semibold text-[#17181D]">
                    {cancelTarget.title}
                  </span>{' '}
                  will be marked cancelled for both participants and its
                  invitation link will stop working.
                </p>
              </div>
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setCancelTarget(null)}
                  className="px-4 py-2 text-xs font-semibold text-[#5F6372] hover:text-[#17181D] cursor-pointer"
                >
                  Keep meeting
                </button>
                <button
                  type="button"
                  disabled={cancelling}
                  onClick={handleConfirmCancel}
                  className="px-4 py-2 text-xs font-semibold bg-[#DC3D3A] text-white rounded-xl hover:bg-[#B42321] disabled:opacity-60 cursor-pointer"
                >
                  {cancelling ? 'Cancelling...' : 'Cancel Meeting'}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function OverviewView({
  isMentor,
  userName,
  dashboard,
  allSessions,
  onSchedule,
  onOpenMeetings,
  onOpenSession,
  onStartSession,
  onEndSession,
  onRegenerateInvite,
  onAssignStudent,
  onCancelRequest,
  onViewDetail,
}: {
  isMentor: boolean;
  userName: string;
  dashboard: DashboardPayload | null;
  allSessions: SessionSummary[];
  onSchedule: () => void;
  onOpenMeetings: () => void;
  onOpenSession: (id: string) => void;
  onStartSession: (id: string) => void;
  onEndSession: (id: string) => void;
  onRegenerateInvite: (id: string) => void;
  onAssignStudent: (s: SessionSummary) => void;
  onCancelRequest: (s: SessionSummary) => void;
  onViewDetail: (s: SessionSummary) => void;
}) {
  const firstName = userName.split(' ')[0] || 'there';
  const metrics = dashboard?.metrics;

  // Source of truth: always show ALL sessions (no upcoming[0], no .slice(0, 6))
  const source = allSessions.length > 0
    ? allSessions
    : [
        ...(dashboard?.upcomingSessions ?? []),
        ...(dashboard?.completedSessions ?? []),
        ...(dashboard?.cancelledSessions ?? []),
      ];

  const liveSessions = source
    .filter((s) => s.status === 'live')
    .sort(
      (a, b) =>
        new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime(),
    );

  const upcomingSessions = source
    .filter((s) => s.status === 'scheduled' || s.status === 'waiting')
    .sort(
      (a, b) =>
        new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime(),
    );

  const studentUpcomingSessions = [...liveSessions, ...upcomingSessions].sort(
    (a, b) => {
      if (a.status === 'live' && b.status !== 'live') return -1;
      if (b.status === 'live' && a.status !== 'live') return 1;
      return (
        new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime()
      );
    },
  );

  const completedSessions = source
    .filter((s) => s.status === 'ended' || s.status === 'expired')
    .sort(
      (a, b) =>
        new Date(b.endedAt || b.scheduledAt).getTime() -
        new Date(a.endedAt || a.scheduledAt).getTime(),
    );

  const cancelledSessions = source
    .filter((s) => s.status === 'cancelled')
    .sort(
      (a, b) =>
        new Date(b.endedAt || b.scheduledAt).getTime() -
        new Date(a.endedAt || a.scheduledAt).getTime(),
    );

  return (
    <div className="space-y-8">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl md:text-4xl font-bold tracking-[-0.02em] text-[#17181D]">
            Ready when you are, {firstName}.
          </h1>
          <p className="mt-1.5 text-sm text-[#5F6372]">
            {isMentor
              ? 'All your live, upcoming, completed, and cancelled meetings in one place.'
              : 'Every meeting assigned to you appears here automatically and updates in real time.'}
          </p>
        </div>
        {isMentor && (
          <motion.button
            whileHover={{ y: -1 }}
            whileTap={{ scale: 0.98 }}
            type="button"
            onClick={onSchedule}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold bg-[#17181D] text-white rounded-xl hover:bg-[#3765F5] transition-colors whitespace-nowrap self-start md:self-auto cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            Schedule a Session
          </motion.button>
        )}
      </div>

      {/* Vibrant Metric Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <StatTile
          label="Upcoming"
          value={metrics?.upcomingCount ?? studentUpcomingSessions.length}
          tint="bg-[#EBF0FF]"
          accent="text-[#3765F5]"
        />
        <StatTile
          label="Live now"
          value={metrics?.liveCount ?? liveSessions.length}
          tint="bg-[#EBF9C8]"
          accent="text-[#17181D]"
        />
        <StatTile
          label="Completed"
          value={
            metrics?.completedCount ??
            completedSessions.filter((s) => s.status === 'ended').length
          }
          tint="bg-[#F0ECFF]"
          accent="text-[#17181D]"
        />
        <StatTile
          label={isMentor ? 'Students' : 'Minutes mentored'}
          value={
            isMentor
              ? metrics?.totalStudents ?? 0
              : metrics?.totalCompletedMinutes ?? 0
          }
          tint="bg-[#FFF4CC]"
          accent="text-[#17181D]"
        />
      </div>

      {/* Full Meetings Layout (NO single-meeting truncation) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-7 items-start">
        <div className="lg:col-span-7 space-y-7">
          {isMentor ? (
            <>
              {/* ALL Live Meetings */}
              {liveSessions.length > 0 && (
                <section className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="font-display text-lg font-bold text-[#17181D] inline-flex items-center gap-2">
                      <span className="h-2.5 w-2.5 rounded-full bg-[#B9E84B] ring-4 ring-[#B9E84B]/35 animate-pulse" />
                      Live Meetings ({liveSessions.length})
                    </h2>
                  </div>
                  <div className="space-y-3">
                    {liveSessions.map((s) => (
                      <div
                        key={s.publicId}
                        className="rounded-2xl p-5 border border-[#B9E84B] bg-[#F8FDE8] space-y-4"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <button
                            type="button"
                            onClick={() => onViewDetail(s)}
                            className="text-left min-w-0 cursor-pointer"
                          >
                            <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-[#17181D]">
                              <span className="h-2 w-2 rounded-full bg-[#689A00]" />
                              LIVE
                            </span>
                            <h3 className="mt-1 font-display text-xl font-bold text-[#17181D] truncate">
                              {s.title}
                            </h3>
                            <p className="text-xs text-[#4F5362] mt-0.5 tabular-nums">
                              {s.student ? s.student.name : 'Unassigned'} ·{' '}
                              {formatDateTime(s.scheduledAt)} · {s.durationMinutes} min
                            </p>
                          </button>
                          <div className="flex flex-wrap items-center justify-end gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => onOpenSession(s.publicId)}
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-[#B9E84B] text-[#17181D] rounded-xl hover:bg-[#a9da39] cursor-pointer whitespace-nowrap pairwise-join-ready"
                            >
                              Join Live
                              <ArrowUpRight className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onEndSession(s.publicId)}
                              className="px-3 py-2 text-xs font-semibold text-[#DC3D3A] bg-white border border-[#DC3D3A]/30 rounded-xl hover:bg-[#FFF1F0] cursor-pointer whitespace-nowrap"
                            >
                              End Session
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* ALL Upcoming Meetings */}
              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-lg font-bold text-[#17181D]">
                    Upcoming Meetings ({upcomingSessions.length})
                  </h2>
                  <button
                    type="button"
                    onClick={onOpenMeetings}
                    className="text-xs font-semibold text-[#3765F5] hover:underline cursor-pointer"
                  >
                    Manage all
                  </button>
                </div>

                {upcomingSessions.length === 0 ? (
                  <div className="bg-white border border-[#17181D]/10 rounded-2xl p-9 text-center">
                    <div className="mx-auto h-11 w-11 rounded-xl bg-[#FFD447]/45 text-[#17181D] inline-flex items-center justify-center mb-3">
                      <Calendar className="h-5 w-5" />
                    </div>
                    <p className="font-display font-bold text-base text-[#17181D]">
                      No upcoming meetings scheduled.
                    </p>
                    <p className="mt-1.5 text-xs text-[#5F6372] max-w-xs mx-auto leading-relaxed">
                      Schedule a meeting and assign a student so it appears on
                      both dashboards immediately.
                    </p>
                    <button
                      type="button"
                      onClick={onSchedule}
                      className="mt-5 px-4 py-2 text-xs font-semibold bg-[#FF7139] text-white rounded-xl hover:bg-[#E2541C] cursor-pointer"
                    >
                      Schedule your first session
                    </button>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {upcomingSessions.map((s) => (
                      <motion.div
                        key={s.publicId}
                        layout
                        className="rounded-2xl p-5 border border-[#17181D]/12 bg-white space-y-4 hover:border-[#17181D]/25 transition-colors"
                      >
                        <div className="flex items-start justify-between gap-4">
                          <button
                            type="button"
                            onClick={() => onViewDetail(s)}
                            className="text-left min-w-0 flex-1 cursor-pointer"
                          >
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              <span className={getStatusTextClass(s.status)}>
                                {getStatusLabel(s.status)}
                              </span>
                              <span className="text-[#8E92A0]">·</span>
                              <span className="text-[#5F6372] tabular-nums">
                                {formatTimeUntil(s.scheduledAt)}
                              </span>
                            </div>
                            <h3 className="mt-1 font-display text-xl font-bold text-[#17181D] truncate">
                              {s.title}
                            </h3>
                          </button>
                          <span className="text-xs font-mono tabular-nums text-[#5F6372] shrink-0">
                            {s.durationMinutes} min
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[#17181D]/10">
                          <div className="flex items-center gap-3 min-w-0">
                            <Avatar
                              name={s.student?.name ?? 'Open Invite'}
                              color={s.student?.avatarColor ?? 'lavender'}
                              style={s.student?.avatarStyle ?? 'silhouette'}
                              size="sm"
                            />
                            <div className="min-w-0">
                              {s.student ? (
                                <p className="text-xs font-semibold text-[#17181D] truncate">
                                  {s.student.name}
                                </p>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => onAssignStudent(s)}
                                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#8A5A00] bg-[#FFF4CC] border border-[#FFD447] px-2 py-0.5 rounded-md hover:bg-[#FFD447]/60 cursor-pointer"
                                >
                                  <UserPlus className="h-3 w-3" />
                                  Unassigned — Assign Student
                                </button>
                              )}
                              <p className="text-[11px] text-[#5F6372] tabular-nums mt-0.5">
                                {formatDateTime(s.scheduledAt)} IST
                              </p>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => onAssignStudent(s)}
                              className="px-2.5 py-1.5 text-xs font-semibold text-[#17181D] bg-[#F2F0E8] rounded-lg hover:bg-[#FFD447]/60 transition-colors cursor-pointer whitespace-nowrap"
                            >
                              {s.student ? 'Assign' : 'Assign'}
                            </button>
                            <button
                              type="button"
                              onClick={() => onRegenerateInvite(s.publicId)}
                              className="px-2.5 py-1.5 text-xs font-semibold text-[#3765F5] bg-[#EBF0FF] rounded-lg hover:bg-[#C7B8FF]/55 transition-colors cursor-pointer whitespace-nowrap"
                            >
                              Invite
                            </button>
                            <button
                              type="button"
                              onClick={() => onCancelRequest(s)}
                              className="px-2.5 py-1.5 text-xs font-semibold text-[#DC3D3A] bg-[#FFF1F0] rounded-lg hover:bg-[#ffd9d6] transition-colors cursor-pointer whitespace-nowrap"
                            >
                              Cancel
                            </button>
                            <motion.button
                              whileTap={{ scale: 0.97 }}
                              type="button"
                              onClick={() => onStartSession(s.publicId)}
                              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold bg-[#17181D] text-white rounded-lg hover:bg-[#3765F5] cursor-pointer whitespace-nowrap"
                            >
                              <Play className="h-3 w-3" />
                              Start
                            </motion.button>
                          </div>
                        </div>
                      </motion.div>
                    ))}
                  </div>
                )}
              </section>
            </>
          ) : (
            /* Dedicated Student View: My Upcoming Sessions (ALL assigned) */
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-lg font-bold text-[#17181D]">
                  My Upcoming Sessions ({studentUpcomingSessions.length})
                </h2>
                <button
                  type="button"
                  onClick={onOpenMeetings}
                  className="text-xs font-semibold text-[#3765F5] hover:underline cursor-pointer"
                >
                  Open meetings
                </button>
              </div>

              {studentUpcomingSessions.length === 0 ? (
                <div className="bg-white border border-[#17181D]/10 rounded-2xl p-9 text-center">
                  <div className="mx-auto h-11 w-11 rounded-xl bg-[#FFD447]/45 text-[#17181D] inline-flex items-center justify-center mb-3">
                    <Calendar className="h-5 w-5" />
                  </div>
                  <p className="font-display font-bold text-base text-[#17181D]">
                    No upcoming sessions yet.
                  </p>
                  <p className="mt-1.5 text-xs text-[#5F6372] max-w-xs mx-auto leading-relaxed">
                    When your mentor schedules a session for you, it will appear
                    right here automatically.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {studentUpcomingSessions.map((s) => {
                    const isLive = s.status === 'live';
                    return (
                      <motion.div
                        key={s.publicId}
                        layout
                        className={`rounded-2xl p-5 space-y-4 border ${
                          isLive
                            ? 'bg-[#F8FDE8] border-[#B9E84B]'
                            : 'bg-white border-[#17181D]/12'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-4">
                          <button
                            type="button"
                            onClick={() => onViewDetail(s)}
                            className="text-left min-w-0 flex-1 cursor-pointer"
                          >
                            <div className="flex items-center gap-2 text-xs">
                              {isLive ? (
                                <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-[#17181D]">
                                  <span className="h-2.5 w-2.5 rounded-full bg-[#B9E84B] ring-3 ring-[#B9E84B]/40 animate-pulse" />
                                  LIVE
                                </span>
                              ) : (
                                <>
                                  <span className={getStatusTextClass(s.status)}>
                                    {getStatusLabel(s.status)}
                                  </span>
                                  <span className="text-[#8E92A0]">·</span>
                                  <span className="text-[#5F6372] tabular-nums">
                                    {formatTimeUntil(s.scheduledAt)}
                                  </span>
                                </>
                              )}
                            </div>
                            <h3 className="mt-1 font-display text-xl font-bold text-[#17181D] truncate">
                              {s.title}
                            </h3>
                          </button>
                          <span className="text-xs font-mono tabular-nums text-[#5F6372] shrink-0">
                            {s.durationMinutes} min
                          </span>
                        </div>

                        <p
                          className={`text-xs ${
                            isLive
                              ? 'font-semibold text-[#17181D]'
                              : 'text-[#5F6372]'
                          }`}
                        >
                          {isLive
                            ? 'Your mentor has started the meeting. You can join now.'
                            : 'Waiting for your mentor to start the meeting.'}
                        </p>

                        <div className="flex flex-wrap items-center justify-between gap-4 pt-3 border-t border-[#17181D]/10">
                          <div className="flex items-center gap-3 min-w-0">
                            <Avatar
                              name={s.mentor.name}
                              color={s.mentor.avatarColor}
                              style={s.mentor.avatarStyle}
                              size="sm"
                            />
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-[#17181D] truncate">
                                {s.mentor.name}
                              </p>
                              <p className="text-[11px] text-[#5F6372] tabular-nums">
                                {formatDateTime(s.scheduledAt)} IST
                              </p>
                            </div>
                          </div>

                          {isLive ? (
                            <motion.button
                              whileTap={{ scale: 0.97 }}
                              type="button"
                              onClick={() => onOpenSession(s.publicId)}
                              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#B9E84B] text-[#17181D] rounded-xl hover:bg-[#a9da39] cursor-pointer whitespace-nowrap pairwise-join-ready"
                            >
                              Join Meeting
                              <ArrowUpRight className="h-3.5 w-3.5" />
                            </motion.button>
                          ) : (
                            <button
                              type="button"
                              disabled
                              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#E8E6DE] text-[#7A7E8C] rounded-xl cursor-not-allowed whitespace-nowrap"
                            >
                              Join Meeting
                            </button>
                          )}
                        </div>
                      </motion.div>
                    );
                  })}
                </div>
              )}
            </section>
          )}
        </div>

        {/* ALL Completed History + Cancelled */}
        <div className="lg:col-span-5 space-y-6">
          <section className="space-y-3">
            <h2 className="font-display text-lg font-bold text-[#17181D]">
              Completed History ({completedSessions.length})
            </h2>
            <div className="bg-white border border-[#17181D]/10 rounded-2xl p-5">
              {completedSessions.length === 0 ? (
                <p className="text-xs text-[#5F6372] leading-relaxed py-3">
                  Completed meeting dates appear here. Chat messages and code are
                  always cleared when a session ends.
                </p>
              ) : (
                <ul className="divide-y divide-[#17181D]/8">
                  {completedSessions.map((s) => (
                    <li key={s.publicId} className="py-3 first:pt-0 last:pb-0">
                      <button
                        type="button"
                        onClick={() => onViewDetail(s)}
                        className="w-full text-left group cursor-pointer"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-xs font-semibold text-[#17181D] group-hover:text-[#3765F5] transition-colors truncate">
                            {s.title}
                          </p>
                          <span className={`text-[11px] shrink-0 ${getStatusTextClass(s.status)}`}>
                            {getStatusLabel(s.status)}
                          </span>
                        </div>
                        <p className="text-[11px] text-[#5F6372] mt-0.5 tabular-nums">
                          {formatConductedDate(s.endedAt || s.scheduledAt)} ·{' '}
                          {isMentor ? s.student?.name ?? 'Unassigned' : s.mentor.name} ·{' '}
                          {s.durationMinutes} min
                        </p>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>

          {cancelledSessions.length > 0 && (
            <section className="space-y-3">
              <h2 className="font-display text-lg font-bold text-[#5F6372] inline-flex items-center gap-2">
                <Ban className="h-4 w-4 text-[#7A7E8C]" />
                Cancelled ({cancelledSessions.length})
              </h2>
              <div className="bg-white border border-[#17181D]/10 rounded-2xl p-5">
                <ul className="divide-y divide-[#17181D]/8">
                  {cancelledSessions.map((s) => (
                    <li key={s.publicId} className="py-3 first:pt-0 last:pb-0">
                      <button
                        type="button"
                        onClick={() => onViewDetail(s)}
                        className="w-full text-left group cursor-pointer"
                      >
                        <p className="text-xs font-semibold text-[#5F6372] group-hover:text-[#17181D] transition-colors truncate line-through decoration-[#7A7E8C]/60">
                          {s.title}
                        </p>
                        <p className="text-[11px] text-[#7A7E8C] mt-0.5 tabular-nums">
                          {formatDateTime(s.scheduledAt)} IST ·{' '}
                          {isMentor ? s.student?.name ?? 'Unassigned' : s.mentor.name} ·{' '}
                          {s.durationMinutes} min
                        </p>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

function StatTile({
  label,
  value,
  tint,
  accent,
}: {
  label: string;
  value: number;
  tint: string;
  accent: string;
}) {
  return (
    <div className={`rounded-2xl p-5 ${tint} border border-[#17181D]/8`}>
      <p className="text-xs font-semibold text-[#4F5362]">{label}</p>
      <p className={`mt-2 font-display text-3xl font-bold ${accent}`}>
        <AnimatedCounter value={value} />
      </p>
    </div>
  );
}

function MeetingsView({
  isMentor,
  allSessions,
  visibleSessions,
  category,
  selectedDate,
  onCategoryChange,
  onSelectDate,
  onSchedule,
  onOpenSession,
  onStartSession,
  onRegenerateInvite,
  onAssignStudent,
  onCancelRequest,
  onViewDetail,
}: {
  isMentor: boolean;
  allSessions: SessionSummary[];
  visibleSessions: SessionSummary[];
  category: 'all' | 'upcoming' | 'live' | 'completed' | 'cancelled';
  selectedDate: Date | null;
  onCategoryChange: (
    c: 'all' | 'upcoming' | 'live' | 'completed' | 'cancelled',
  ) => void;
  onSelectDate: (d: Date | null) => void;
  onSchedule: () => void;
  onOpenSession: (id: string) => void;
  onStartSession: (id: string) => void;
  onRegenerateInvite: (id: string) => void;
  onAssignStudent: (s: SessionSummary) => void;
  onCancelRequest: (s: SessionSummary) => void;
  onViewDetail: (s: SessionSummary) => void;
}) {
  const counts = {
    all: allSessions.length,
    upcoming: allSessions.filter(
      (s) => s.status === 'scheduled' || s.status === 'waiting',
    ).length,
    live: allSessions.filter((s) => s.status === 'live').length,
    completed: allSessions.filter(
      (s) => s.status === 'ended' || s.status === 'expired',
    ).length,
    cancelled: allSessions.filter((s) => s.status === 'cancelled').length,
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-bold text-[#17181D]">
            Meetings
          </h1>
          <p className="mt-1 text-sm text-[#5F6372]">
            {isMentor
              ? 'Schedule sessions, assign students, share invitation links, and start meetings.'
              : 'Follow your complete schedule and join once your mentor starts.'}
          </p>
        </div>

        <div className="flex flex-wrap p-1 bg-[#F2F0E8] rounded-xl self-start gap-0.5">
          {(['all', 'upcoming', 'live', 'completed', 'cancelled'] as const).map(
            (cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => onCategoryChange(cat)}
                className={`relative px-3 py-1.5 text-xs font-semibold capitalize rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                  category === cat
                    ? 'text-[#17181D]'
                    : 'text-[#5F6372] hover:text-[#17181D]'
                }`}
              >
                {category === cat && (
                  <motion.span
                    layoutId="meetings-cat-bg"
                    transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                    className="absolute inset-0 bg-white rounded-lg shadow-xs"
                  />
                )}
                <span className="relative z-10">
                  {cat}{' '}
                  <span className="text-[10px] text-[#7A7E8C] tabular-nums">
                    {counts[cat]}
                  </span>
                </span>
              </button>
            ),
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-8">
          <AnimatePresence mode="wait">
            <motion.div
              key={`${category}-${selectedDate?.toDateString() ?? 'all'}`}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.2 }}
            >
              {visibleSessions.length === 0 ? (
                <div className="bg-white border border-[#17181D]/10 rounded-2xl p-10 text-center">
                  <p className="font-display font-bold text-base text-[#17181D]">
                    No {category === 'all' ? '' : `${category} `}meetings
                    {selectedDate ? ' on this date' : ''}.
                  </p>
                  {isMentor && (category === 'all' || category === 'upcoming') && (
                    <button
                      type="button"
                      onClick={onSchedule}
                      className="mt-4 px-4 py-2 text-xs font-semibold bg-[#FF7139] text-white rounded-xl cursor-pointer"
                    >
                      Schedule a Session
                    </button>
                  )}
                </div>
              ) : (
                <div className="bg-white border border-[#17181D]/10 rounded-2xl divide-y divide-[#17181D]/8">
                  {visibleSessions.map((s) => {
                    const isLive = s.status === 'live';
                    const isClosed =
                      s.status === 'ended' ||
                      s.status === 'cancelled' ||
                      s.status === 'expired';
                    return (
                      <div
                        key={s.publicId}
                        className="group p-4 md:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[#FAFAF7] transition-colors"
                      >
                        <button
                          type="button"
                          onClick={() => onViewDetail(s)}
                          className="text-left min-w-0 flex-1 cursor-pointer"
                        >
                          <p
                            className={`text-sm font-semibold group-hover:text-[#3765F5] transition-colors truncate ${
                              s.status === 'cancelled'
                                ? 'text-[#5F6372] line-through decoration-[#7A7E8C]/60'
                                : 'text-[#17181D]'
                            }`}
                          >
                            {s.title}
                          </p>
                          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#5F6372]">
                            <span>
                              {isMentor
                                ? s.student?.name ?? 'Unassigned'
                                : s.mentor.name}
                            </span>
                            <span>·</span>
                            <span className="tabular-nums">
                              {s.status === 'ended'
                                ? formatConductedDate(s.endedAt || s.scheduledAt)
                                : `${formatDateTime(s.scheduledAt)} IST`}
                            </span>
                            <span>·</span>
                            <span className="tabular-nums inline-flex items-center gap-1">
                              <Clock className="h-3 w-3" />
                              {s.durationMinutes}m
                            </span>
                            <span>·</span>
                            <span className={getStatusTextClass(s.status)}>
                              {getStatusLabel(s.status)}
                            </span>
                          </div>
                          {!isMentor && !isClosed && (
                            <p
                              className={`mt-1 text-[11px] ${
                                isLive
                                  ? 'font-semibold text-[#17181D]'
                                  : 'text-[#7A7E8C]'
                              }`}
                            >
                              {isLive
                                ? 'Your mentor has started the meeting. You can join now.'
                                : 'Waiting for your mentor to start the meeting.'}
                            </p>
                          )}
                        </button>

                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          {isMentor && !isClosed && (
                            <button
                              type="button"
                              onClick={() => onAssignStudent(s)}
                              className={`px-2.5 py-1.5 text-xs font-semibold rounded-lg cursor-pointer whitespace-nowrap ${
                                s.student
                                  ? 'text-[#17181D] bg-[#F2F0E8] hover:bg-[#FFD447]/60'
                                  : 'text-[#8A5A00] bg-[#FFF4CC] border border-[#FFD447] hover:bg-[#FFD447]/60'
                              }`}
                            >
                              {s.student ? 'Assign' : 'Unassigned'}
                            </button>
                          )}

                          {isMentor &&
                            (s.status === 'scheduled' || s.status === 'waiting') && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => onRegenerateInvite(s.publicId)}
                                  className="px-2.5 py-1.5 text-xs font-semibold text-[#3765F5] bg-[#EBF0FF] rounded-lg hover:bg-[#C7B8FF]/55 cursor-pointer whitespace-nowrap"
                                >
                                  Invite
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onCancelRequest(s)}
                                  className="px-2.5 py-1.5 text-xs font-semibold text-[#DC3D3A] bg-[#FFF1F0] rounded-lg hover:bg-[#ffd9d6] cursor-pointer whitespace-nowrap"
                                >
                                  Cancel
                                </button>
                              </>
                            )}

                          {isClosed ? (
                            <button
                              type="button"
                              onClick={() => onViewDetail(s)}
                              className="px-3 py-1.5 text-xs font-medium text-[#5F6372] border border-[#17181D]/12 rounded-lg hover:text-[#17181D] cursor-pointer"
                            >
                              Details
                            </button>
                          ) : isMentor ? (
                            s.status === 'scheduled' || s.status === 'waiting' ? (
                              <button
                                type="button"
                                onClick={() => onStartSession(s.publicId)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#17181D] text-white rounded-lg hover:bg-[#3765F5] cursor-pointer whitespace-nowrap"
                              >
                                <Play className="h-3 w-3" />
                                Start
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => onOpenSession(s.publicId)}
                                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#B9E84B] text-[#17181D] hover:bg-[#a9da39] cursor-pointer whitespace-nowrap"
                              >
                                Join Live
                                <ArrowUpRight className="h-3.5 w-3.5" />
                              </button>
                            )
                          ) : isLive ? (
                            <button
                              type="button"
                              onClick={() => onOpenSession(s.publicId)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#B9E84B] text-[#17181D] hover:bg-[#a9da39] cursor-pointer whitespace-nowrap pairwise-join-ready"
                            >
                              Join Meeting
                              <ArrowUpRight className="h-3.5 w-3.5" />
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled
                              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#E8E6DE] text-[#7A7E8C] cursor-not-allowed whitespace-nowrap"
                            >
                              Join Meeting
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </motion.div>
          </AnimatePresence>
        </div>

        <div className="lg:col-span-4">
          <MiniCalendar
            sessions={allSessions}
            selectedDate={selectedDate}
            onSelectDate={onSelectDate}
          />
        </div>
      </div>
    </div>
  );
}

function StudentsView({
  students,
  newEmail,
  newNotes,
  adding,
  onChangeEmail,
  onChangeNotes,
  onAdd,
  onRemove,
  onSchedule,
}: {
  students: NonNullable<DashboardPayload['students']>;
  newEmail: string;
  newNotes: string;
  adding: boolean;
  onChangeEmail: (v: string) => void;
  onChangeNotes: (v: string) => void;
  onAdd: (e: React.FormEvent) => void;
  onRemove: (id: number) => void;
  onSchedule: () => void;
}) {
  return (
    <div className="space-y-7">
      <div>
        <h1 className="font-display text-3xl font-bold text-[#17181D]">
          Students
        </h1>
        <p className="mt-1 text-sm text-[#5F6372]">
          Add students by email or connect automatically when they open your
          invitation link.
        </p>
      </div>

      <form
        onSubmit={onAdd}
        className="bg-white border border-[#17181D]/10 rounded-2xl p-5 grid grid-cols-1 md:grid-cols-12 gap-3 items-end"
      >
        <div className="md:col-span-5">
          <label className="block text-xs font-semibold text-[#17181D] mb-1">
            Student email
          </label>
          <input
            type="email"
            required
            value={newEmail}
            onChange={(e) => onChangeEmail(e.target.value)}
            placeholder="student@example.com"
            className="w-full px-3.5 py-2 text-sm border border-[#17181D]/15 rounded-xl focus:outline-none focus:border-[#3765F5]"
          />
        </div>
        <div className="md:col-span-5">
          <label className="block text-xs font-semibold text-[#17181D] mb-1">
            Focus note (optional)
          </label>
          <input
            type="text"
            value={newNotes}
            onChange={(e) => onChangeNotes(e.target.value)}
            placeholder="Algorithms, web fundamentals, etc."
            className="w-full px-3.5 py-2 text-sm border border-[#17181D]/15 rounded-xl focus:outline-none focus:border-[#3765F5]"
          />
        </div>
        <div className="md:col-span-2">
          <button
            type="submit"
            disabled={adding}
            className="w-full py-2 px-4 text-sm font-semibold bg-[#17181D] text-white rounded-xl hover:bg-[#3765F5] disabled:opacity-60 cursor-pointer whitespace-nowrap"
          >
            {adding ? 'Adding...' : 'Add'}
          </button>
        </div>
      </form>

      {students.length === 0 ? (
        <div className="bg-white border border-[#17181D]/10 rounded-2xl p-10 text-center text-sm text-[#5F6372]">
          No students connected yet.
        </div>
      ) : (
        <div className="bg-white border border-[#17181D]/10 rounded-2xl divide-y divide-[#17181D]/8">
          {students.map((st) => (
            <div
              key={st.id}
              className="p-4 md:px-5 flex items-center justify-between gap-4"
            >
              <div className="flex items-center gap-3.5 min-w-0">
                <Avatar
                  name={st.name}
                  color={st.avatarColor}
                  style={st.avatarStyle}
                  size="md"
                />
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-[#17181D] truncate">
                    {st.name}
                  </p>
                  <p className="text-xs text-[#5F6372] truncate">
                    {st.email} · <span className="tabular-nums">{st.sessionCount}</span> sessions
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={onSchedule}
                  className="px-3 py-1.5 text-xs font-semibold text-[#3765F5] bg-[#EBF0FF] rounded-lg cursor-pointer"
                >
                  Schedule
                </button>
                <button
                  type="button"
                  onClick={() => onRemove(st.id)}
                  className="p-1.5 text-[#7A7E8C] hover:text-[#DC3D3A] cursor-pointer"
                  aria-label={`Remove ${st.name}`}
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function StudentMentorView({
  mentors,
}: {
  mentors: NonNullable<DashboardPayload['mentors']>;
}) {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-3xl font-bold text-[#17181D]">
          My Mentor
        </h1>
        <p className="mt-1 text-sm text-[#5F6372]">
          Mentors you are paired with on Pairwise.
        </p>
      </div>

      {mentors.length === 0 ? (
        <div className="bg-white border border-[#17181D]/10 rounded-2xl p-10 text-center">
          <p className="font-display font-bold text-base text-[#17181D]">
            No mentor paired yet.
          </p>
          <p className="mt-1 text-xs text-[#5F6372] max-w-sm mx-auto">
            Open an invitation link from your mentor to connect and view their
            profile here.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {mentors.map((m) => (
            <div
              key={m.id}
              className="bg-white border border-[#17181D]/10 rounded-2xl p-6 flex items-start gap-4"
            >
              <Avatar
                name={m.name}
                color={m.avatarColor}
                style={m.avatarStyle}
                size="lg"
              />
              <div className="min-w-0">
                <h2 className="font-display text-lg font-bold text-[#17181D]">
                  {m.name}
                </h2>
                <p className="text-xs font-semibold text-[#3765F5] mt-0.5">
                  {m.headline || 'Mentor'}
                </p>
                {m.bio && (
                  <p className="text-xs text-[#4F5362] mt-2 leading-relaxed">
                    {m.bio}
                  </p>
                )}
                {m.expertise && (
                  <p className="text-[11px] text-[#5F6372] mt-2">{m.expertise}</p>
                )}
                <p className="text-[11px] text-[#7A7E8C] mt-2 tabular-nums">
                  {m.sessionCount} session{m.sessionCount === 1 ? '' : 's'} together
                </p>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function ProfileView(props: {
  role: string;
  email: string;
  name: string;
  headline: string;
  bio: string;
  expertise: string;
  timezone: string;
  githubUrl: string;
  avatarColor: AvatarColor;
  avatarStyle: AvatarStyle;
  saving: boolean;
  error: string | null;
  onName: (v: string) => void;
  onHeadline: (v: string) => void;
  onBio: (v: string) => void;
  onExpertise: (v: string) => void;
  onTimezone: (v: string) => void;
  onGithubUrl: (v: string) => void;
  onColor: (c: AvatarColor) => void;
  onStyle: (s: AvatarStyle) => void;
  onSave: (e: React.FormEvent) => void;
}) {
  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="font-display text-3xl font-bold text-[#17181D]">
          Profile
        </h1>
        <p className="mt-1 text-sm text-[#5F6372]">
          Customize your geometric avatar and profile details.
        </p>
      </div>

      <form
        onSubmit={props.onSave}
        className="bg-white border border-[#17181D]/10 rounded-2xl p-6 md:p-8 space-y-6"
      >
        <div className="flex flex-col sm:flex-row sm:items-center gap-6 pb-6 border-b border-[#17181D]/10">
          <Avatar
            name={props.name || 'User'}
            color={props.avatarColor}
            style={props.avatarStyle}
            size="xl"
          />
          <div className="space-y-3 flex-1">
            <div>
              <p className="text-xs font-semibold text-[#17181D] mb-1.5">
                Avatar style
              </p>
              <div className="flex flex-wrap gap-2">
                {AVATAR_STYLES.map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => props.onStyle(st)}
                    className={`px-3 py-1.5 text-xs font-semibold capitalize rounded-lg border transition cursor-pointer ${
                      props.avatarStyle === st
                        ? 'border-[#17181D] bg-[#17181D] text-[#FFD447]'
                        : 'border-[#17181D]/12 text-[#5F6372] hover:border-[#17181D]/30'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <p className="text-xs font-semibold text-[#17181D] mb-1.5">
                Avatar color
              </p>
              <div className="flex flex-wrap gap-2">
                {AVATAR_COLORS.map((c) => {
                  const p = AVATAR_PALETTE[c];
                  const active = props.avatarColor === c;
                  return (
                    <button
                      key={c}
                      type="button"
                      onClick={() => props.onColor(c)}
                      title={p.label}
                      aria-label={p.label}
                      className={`h-7 w-7 rounded-lg cursor-pointer transition-transform ${
                        active ? 'ring-2 ring-offset-2 ring-[#17181D] scale-110' : 'hover:scale-105'
                      }`}
                      style={{ backgroundColor: p.bg }}
                    />
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-[#17181D] mb-1.5">
              Full name
            </label>
            <input
              type="text"
              required
              maxLength={50}
              value={props.name}
              onChange={(e) => props.onName(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm border border-[#17181D]/15 rounded-xl focus:outline-none focus:border-[#3765F5]"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#17181D] mb-1.5">
              Headline
            </label>
            <input
              type="text"
              maxLength={120}
              value={props.headline}
              onChange={(e) => props.onHeadline(e.target.value)}
              placeholder={
                props.role === 'mentor'
                  ? 'Your engineering focus'
                  : 'What you are currently learning'
              }
              className="w-full px-3.5 py-2.5 text-sm border border-[#17181D]/15 rounded-xl focus:outline-none focus:border-[#3765F5]"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-[#17181D] mb-1.5">
            Bio
          </label>
          <textarea
            rows={3}
            maxLength={1000}
            value={props.bio}
            onChange={(e) => props.onBio(e.target.value)}
            placeholder="Share a short introduction..."
            className="w-full px-3.5 py-2.5 text-sm border border-[#17181D]/15 rounded-xl focus:outline-none focus:border-[#3765F5] resize-none"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-[#17181D] mb-1.5">
              {props.role === 'mentor' ? 'Expertise' : 'Learning interests'}
            </label>
            <input
              type="text"
              maxLength={240}
              value={props.expertise}
              onChange={(e) => props.onExpertise(e.target.value)}
              placeholder="Python, C++, JavaScript, Go"
              className="w-full px-3.5 py-2.5 text-sm border border-[#17181D]/15 rounded-xl focus:outline-none focus:border-[#3765F5]"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#17181D] mb-1.5">
              Timezone
            </label>
            <input
              type="text"
              maxLength={64}
              value={props.timezone}
              onChange={(e) => props.onTimezone(e.target.value)}
              placeholder="UTC"
              className="w-full px-3.5 py-2.5 text-sm border border-[#17181D]/15 rounded-xl focus:outline-none focus:border-[#3765F5]"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-[#17181D] mb-1.5">
            GitHub URL (optional)
          </label>
          <input
            type="url"
            maxLength={200}
            value={props.githubUrl}
            onChange={(e) => props.onGithubUrl(e.target.value)}
            placeholder="https://github.com/username"
            className="w-full px-3.5 py-2.5 text-sm border border-[#17181D]/15 rounded-xl focus:outline-none focus:border-[#3765F5]"
          />
        </div>

        {props.error && (
          <p className="text-xs text-[#B42321] bg-[#FFF1F0] border border-[#DC3D3A]/25 rounded-xl px-3 py-2">
            {props.error}
          </p>
        )}

        <div className="flex items-center justify-between pt-2">
          <span className="text-xs text-[#5F6372]">
            {props.email} · <span className="capitalize">{props.role}</span>
          </span>
          <motion.button
            whileTap={{ scale: 0.98 }}
            type="submit"
            disabled={props.saving}
            className="px-5 py-2.5 text-sm font-semibold bg-[#FF7139] text-white rounded-xl hover:bg-[#E2541C] disabled:opacity-60 cursor-pointer"
          >
            {props.saving ? 'Saving...' : 'Save Profile'}
          </motion.button>
        </div>
      </form>
    </div>
  );
}

function SettingsView({
  email,
  role,
  onLogout,
}: {
  email: string;
  role: string;
  onLogout: () => void;
}) {
  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <h1 className="font-display text-3xl font-bold text-[#17181D]">
          Settings
        </h1>
        <p className="mt-1 text-sm text-[#5F6372]">
          Account access and meeting privacy.
        </p>
      </div>

      <div className="bg-white border border-[#17181D]/10 rounded-2xl divide-y divide-[#17181D]/8">
        <div className="p-5 flex items-center justify-between gap-4">
          <div>
            <p className="text-sm font-semibold text-[#17181D]">Account email</p>
            <p className="text-xs text-[#5F6372] mt-0.5">{email}</p>
          </div>
          <span className="text-xs font-semibold capitalize text-[#3765F5]">
            {role}
          </span>
        </div>

        <div className="p-5">
          <p className="text-sm font-semibold text-[#17181D]">
            Private session policy
          </p>
          <p className="text-xs text-[#5F6372] mt-1 leading-relaxed">
            Pairwise does not record video or audio, and does not keep chat
            messages or shared code after a meeting ends. Only your meeting
            title, date, participants, and duration remain in history.
          </p>
        </div>

        <div className="p-5 flex items-center justify-between gap-4">
          <div>
            <p className="text-sm font-semibold text-[#17181D]">Sign out</p>
            <p className="text-xs text-[#5F6372] mt-0.5">
              Sign out from this browser.
            </p>
          </div>
          <button
            type="button"
            onClick={onLogout}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#DC3D3A] border border-[#DC3D3A]/30 rounded-xl hover:bg-[#FFF1F0] cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign out
          </button>
        </div>
      </div>
    </div>
  );
}
