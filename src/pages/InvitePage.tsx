import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { Calendar, Clock, AlertCircle, ArrowRight, CheckCircle2 } from 'lucide-react';
import { PairwiseLogo } from '../components/Logo';
import { Avatar } from '../components/Avatar';
import { useAuth } from '../context/AuthContext';
import { useSocket } from '../context/SocketContext';
import { formatDateTime, getStatusLabel } from '../lib/format';
import type { InvitationPreview, SessionStatus } from '../lib/types';

interface InvitePageProps {
  token: string;
  onEnterSession: (publicId: string) => void;
  onRequireAuth: () => void;
  onBackDashboard: () => void;
}

export function InvitePage({
  token,
  onEnterSession,
  onRequireAuth,
  onBackDashboard,
}: InvitePageProps) {
  const { user, loading: authLoading, apiFetch } = useAuth();
  const { socket } = useSocket();
  const [preview, setPreview] = useState<InvitationPreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [joining, setJoining] = useState(false);
  const [acceptedPublicId, setAcceptedPublicId] = useState<string | null>(null);
  const [liveStatus, setLiveStatus] = useState<SessionStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (authLoading || !user) return;
    let active = true;
    setLoading(true);
    setError(null);
    apiFetch<InvitationPreview>(`/api/invitations/${encodeURIComponent(token)}`)
      .then((res) => {
        if (!active) return;
        setPreview(res);
        if (res.session) {
          setLiveStatus(res.session.status);
        }
      })
      .catch((err) => {
        if (active) {
          setError(
            err instanceof Error
              ? err.message
              : 'Could not validate invitation link.',
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [token, user, authLoading, apiFetch]);

  // Listen live for the mentor starting the meeting while on the invite page
  useEffect(() => {
    const targetPublicId = acceptedPublicId ?? preview?.session?.publicId;
    if (!socket || !user || !targetPublicId) return;

    const handleStarted = (payload: {
      publicId: string;
      status?: SessionStatus;
    }) => {
      if (payload.publicId === targetPublicId) {
        setLiveStatus('live');
      }
    };
    const handleUpdated = (payload: {
      publicId: string;
      status?: SessionStatus;
    }) => {
      if (payload.publicId === targetPublicId && payload.status) {
        setLiveStatus(payload.status);
      }
    };
    const handleEnded = (payload: { publicId: string }) => {
      if (payload.publicId === targetPublicId) {
        setLiveStatus('ended');
      }
    };
    const handleCancelled = (payload: { publicId: string }) => {
      if (payload.publicId === targetPublicId) {
        setLiveStatus('cancelled');
      }
    };

    socket.on('session:started', handleStarted);
    socket.on('session:updated', handleUpdated);
    socket.on('session:status-updated', handleUpdated);
    socket.on('session:ended', handleEnded);
    socket.on('session:cancelled', handleCancelled);

    return () => {
      socket.off('session:started', handleStarted);
      socket.off('session:updated', handleUpdated);
      socket.off('session:status-updated', handleUpdated);
      socket.off('session:ended', handleEnded);
      socket.off('session:cancelled', handleCancelled);
    };
  }, [socket, user, acceptedPublicId, preview?.session?.publicId]);

  async function handleJoinOrAccept() {
    if (acceptedPublicId && liveStatus === 'live') {
      onEnterSession(acceptedPublicId);
      return;
    }
    setJoining(true);
    setError(null);
    try {
      const res = await apiFetch<{
        publicId: string;
        status: SessionStatus;
        canEnter: boolean;
        message?: string;
      }>(`/api/invitations/${encodeURIComponent(token)}/join`, {
        method: 'POST',
      });
      setAcceptedPublicId(res.publicId);
      setLiveStatus(res.status);
      if (res.canEnter || user?.role === 'mentor') {
        onEnterSession(res.publicId);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to accept invitation.');
    } finally {
      setJoining(false);
    }
  }

  const isMentor = user?.role === 'mentor';
  const effectiveStatus = liveStatus ?? preview?.session?.status ?? 'scheduled';
  const canJoinNow = isMentor || effectiveStatus === 'live';

  return (
    <div className="min-h-screen bg-[#FAFAF7] flex flex-col">
      <header className="h-16 px-6 md:px-10 border-b border-[#17181D]/10 bg-white flex items-center justify-between">
        <PairwiseLogo size="sm" />
        {user && (
          <button
            type="button"
            onClick={onBackDashboard}
            className="text-sm font-semibold text-[#3765F5] hover:underline cursor-pointer"
          >
            Back to dashboard
          </button>
        )}
      </header>

      <main className="flex-1 flex items-center justify-center px-6 py-12">
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.28 }}
          className="w-full max-w-lg bg-white border border-[#17181D]/12 rounded-2xl p-8 shadow-[0_14px_38px_rgba(23,24,29,0.08)]"
        >
          {authLoading ? (
            <p className="text-sm text-[#5F6372]">Checking account...</p>
          ) : !user ? (
            <div>
              <p className="text-xs font-semibold text-[#3765F5] mb-2">
                Protected invitation
              </p>
              <h1 className="font-display text-3xl font-bold text-[#17181D]">
                Sign in to open this meeting
              </h1>
              <p className="mt-3 text-sm text-[#5F6372] leading-relaxed">
                Sign in with your account so only invited participants can join
                this private mentoring room.
              </p>
              <motion.button
                whileTap={{ scale: 0.98 }}
                type="button"
                onClick={onRequireAuth}
                className="mt-6 inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold bg-[#FF7139] text-white rounded-xl hover:bg-[#E2541C] cursor-pointer"
              >
                Sign in or create account
                <ArrowRight className="h-4 w-4" />
              </motion.button>
            </div>
          ) : loading ? (
            <p className="text-sm text-[#5F6372]">Checking invitation link...</p>
          ) : !preview?.valid ||
            !preview.session ||
            effectiveStatus === 'ended' ||
            effectiveStatus === 'cancelled' ? (
            <div>
              <div className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-[#FFF1F0] text-[#DC3D3A] mb-4">
                <AlertCircle className="h-5 w-5" />
              </div>
              <h1 className="font-display text-2xl font-bold text-[#17181D]">
                {preview?.reason === 'cancelled' ||
                effectiveStatus === 'cancelled'
                  ? 'This meeting was cancelled'
                  : preview?.reason === 'ended' || effectiveStatus === 'ended'
                    ? 'This meeting has ended'
                    : preview?.reason === 'expired'
                      ? 'Invitation link expired'
                      : preview?.reason === 'unauthorized'
                        ? 'Invitation reserved'
                        : 'Invalid invitation link'}
              </h1>
              <p className="mt-2 text-sm text-[#5F6372] leading-relaxed">
                {preview?.reason === 'cancelled' ||
                effectiveStatus === 'cancelled'
                  ? 'Your mentor cancelled this meeting and cleared its invitation link.'
                  : preview?.reason === 'ended' || effectiveStatus === 'ended'
                    ? 'Messages, shared code, and invitation links were cleared when the meeting ended.'
                    : preview?.reason === 'expired'
                      ? 'Ask your mentor to share a fresh invitation link.'
                      : preview?.reason === 'unauthorized'
                        ? 'This link is assigned to a different student account.'
                        : 'Please double-check the link shared by your mentor.'}
              </p>
              <button
                type="button"
                onClick={onBackDashboard}
                className="mt-6 px-5 py-2.5 text-sm font-semibold bg-[#17181D] text-white rounded-xl hover:bg-[#3765F5] transition-colors cursor-pointer"
              >
                Return to Dashboard
              </button>
            </div>
          ) : (
            <div>
              <p className="text-xs font-semibold text-[#3765F5] mb-2">
                Invited session · {getStatusLabel(effectiveStatus)}
              </p>
              <h1 className="font-display text-3xl font-bold text-[#17181D] leading-tight">
                {preview.session.title}
              </h1>
              {preview.session.description && (
                <p className="mt-3 text-sm text-[#4F5362] leading-relaxed">
                  {preview.session.description}
                </p>
              )}

              <div className="mt-6 py-4 border-y border-[#17181D]/10 space-y-3">
                <div className="flex items-center gap-3">
                  <Avatar
                    name={preview.session.mentorName}
                    color={preview.session.mentorAvatarColor}
                    style={preview.session.mentorAvatarStyle}
                    size="md"
                  />
                  <div>
                    <p className="text-sm font-semibold text-[#17181D]">
                      {preview.session.mentorName}
                    </p>
                    <p className="text-xs text-[#5F6372]">Mentor</p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-x-5 gap-y-2 text-xs text-[#4F5362]">
                  <span className="inline-flex items-center gap-1.5 tabular-nums">
                    <Calendar className="h-3.5 w-3.5 text-[#3765F5]" />
                    {formatDateTime(preview.session.scheduledAt)}
                  </span>
                  <span className="inline-flex items-center gap-1.5 tabular-nums">
                    <Clock className="h-3.5 w-3.5 text-[#FF7139]" />
                    {preview.session.durationMinutes} min
                  </span>
                </div>
              </div>

              {acceptedPublicId && !canJoinNow && (
                <div className="mt-5 p-3.5 rounded-xl bg-[#F4F1FF] border border-[#C7B8FF] flex items-start gap-2.5 text-xs text-[#17181D]">
                  <CheckCircle2 className="h-4 w-4 text-[#3765F5] shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold">You&apos;re confirmed for this session.</p>
                    <p className="text-[#4F5362] mt-0.5">
                      Waiting for your mentor to start the session. This button will
                      turn active automatically as soon as it starts.
                    </p>
                  </div>
                </div>
              )}

              {!isMentor && effectiveStatus === 'live' && (
                <div className="mt-5 p-3.5 rounded-xl bg-[#EBF9C8] border border-[#B9E84B] text-xs font-semibold text-[#17181D]">
                  Your mentor has started the meeting. You can join now.
                </div>
              )}

              {error && (
                <p className="mt-4 text-xs text-[#B42321] bg-[#FFF1F0] border border-[#DC3D3A]/25 rounded-xl px-3 py-2">
                  {error}
                </p>
              )}

              <div className="mt-6 space-y-2.5">
                {acceptedPublicId && !canJoinNow ? (
                  <button
                    type="button"
                    disabled
                    className="w-full py-3 px-4 text-sm font-semibold bg-[#E8E6DE] text-[#7A7E8C] rounded-xl cursor-not-allowed"
                  >
                    Join Meeting
                  </button>
                ) : (
                  <motion.button
                    whileTap={{ scale: 0.99 }}
                    type="button"
                    disabled={joining}
                    onClick={handleJoinOrAccept}
                    className={`w-full py-3 px-4 text-sm font-semibold rounded-xl disabled:opacity-60 transition cursor-pointer ${
                      canJoinNow && effectiveStatus === 'live'
                        ? 'bg-[#B9E84B] text-[#17181D] hover:bg-[#a9da39] pairwise-join-ready'
                        : 'bg-[#17181D] text-white hover:bg-[#3765F5]'
                    }`}
                  >
                    {joining
                      ? 'Saving your spot...'
                      : canJoinNow
                        ? 'Join Meeting'
                        : 'Accept Invitation'}
                  </motion.button>
                )}

                {!acceptedPublicId && !canJoinNow && (
                  <p className="text-center text-xs text-[#5F6372]">
                    Waiting for your mentor to start the session.
                  </p>
                )}
              </div>
            </div>
          )}
        </motion.div>
      </main>
    </div>
  );
}
