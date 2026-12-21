import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Mic,
  MicOff,
  Video,
  VideoOff,
  Code2,
  Send,
  Clock,
  LogOut,
  Play,
  Square,
  Copy,
  Check,
  Wifi,
  WifiOff,
  MessageSquare,
  Activity,
  ShieldCheck,
  ArrowLeft,
  Volume2,
  RotateCcw,
} from 'lucide-react';
import { PairwiseLogo } from '../components/Logo';
import { Avatar } from '../components/Avatar';
import {
  CollaborativeEditor,
  type SyncState,
} from '../components/CollaborativeEditor';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { useAuth } from '../context/AuthContext';
import { useSocket } from '../context/SocketContext';
import {
  formatConductedDate,
  formatDurationTimer,
  formatTimeShort,
  getStatusLabel,
} from '../lib/format';
import {
  normalizeLanguage,
  type ExecutableLanguage,
  type SupportedLanguage,
} from '../lib/languages';
import {
  PeerCallManager,
  type CallConnectionState,
  type RemoteTrackState,
} from '../lib/webrtc';
import type {
  CodeDocumentMeta,
  CodeExecutionResult,
  CodeExecutionStartedEvent,
  ParticipantPresence,
  SessionMessage,
  SessionSummary,
} from '../lib/types';

interface SessionWorkspaceProps {
  publicId: string;
  onExit: () => void;
  onNotify: (kind: 'success' | 'error' | 'info', text: string) => void;
}

type MobilePane = 'code' | 'video' | 'chat';

export function SessionWorkspace({
  publicId,
  onExit,
  onNotify,
}: SessionWorkspaceProps) {
  const { user, apiFetch } = useAuth();
  const { socket, socketState, reconnectCount } = useSocket();
  const isMentor = user?.role === 'mentor';

  const [session, setSession] = useState<SessionSummary | null>(null);
  const [documents, setDocuments] = useState<CodeDocumentMeta[]>([]);
  const [activeFilename, setActiveFilename] = useState('main.js');
  const [messages, setMessages] = useState<SessionMessage[]>([]);
  const [participants, setParticipants] = useState<ParticipantPresence[]>([]);
  const [executions, setExecutions] = useState<CodeExecutionResult[]>([]);
  const [activeRuns, setActiveRuns] = useState<CodeExecutionStartedEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [accessError, setAccessError] = useState<string | null>(null);
  const [roomJoined, setRoomJoined] = useState(false);

  const [syncState, setSyncState] = useState<SyncState>('connecting');
  const [callState, setCallState] = useState<CallConnectionState>('idle');
  const [hasAudioTrack, setHasAudioTrack] = useState(false);
  const [hasVideoTrack, setHasVideoTrack] = useState(false);
  const [audioEnabled, setAudioEnabled] = useState(false);
  const [videoEnabled, setVideoEnabled] = useState(false);
  const [localAudioReadyState, setLocalAudioReadyState] = useState<
    MediaStreamTrackState | 'none'
  >('none');
  const [localMicLevel, setLocalMicLevel] = useState(0);
  const [remoteTrackState, setRemoteTrackState] = useState<RemoteTrackState>({
    hasAudio: false,
    hasVideo: false,
    audioLive: false,
    videoLive: false,
  });
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [sharedCodingEnabled, setSharedCodingEnabled] = useState(false);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [chatTab, setChatTab] = useState<'chat' | 'activity'>('chat');
  const [mobilePane, setMobilePane] = useState<MobilePane>('code');
  const [draftMessage, setDraftMessage] = useState('');
  const [sendingMsg, setSendingMsg] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [copiedInvite, setCopiedInvite] = useState(false);

  const rtcRef = useRef<PeerCallManager | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const exitingRef = useRef(false);
  const roomJoinedRef = useRef(false);
  const audioEnabledRef = useRef(false);
  const videoEnabledRef = useRef(false);
  const sessionStatusRef = useRef<string>('scheduled');
  const sharedCodingEnabledRef = useRef(false);
  const loadedPublicIdRef = useRef<string | null>(null);
  const onExitRef = useRef(onExit);
  onExitRef.current = onExit;
  const onNotifyRef = useRef(onNotify);
  onNotifyRef.current = onNotify;
  const callStateRef = useRef<CallConnectionState>('idle');
  callStateRef.current = callState;
  const remoteMediaStateRef = useRef<{
    userId: number;
    audioEnabled: boolean;
    videoEnabled: boolean;
  } | null>(null);
  const [remoteMediaState, setRemoteMediaState] = useState<{
    audioEnabled: boolean;
    videoEnabled: boolean;
  } | null>(null);
  const mediaAcquiredForLiveRef = useRef(false);
  const micAudioCtxRef = useRef<AudioContext | null>(null);
  const micTimerRef = useRef<number | null>(null);
  const micTrackIdRef = useRef<string | null>(null);
  const activeFilenameRef = useRef(activeFilename);
  activeFilenameRef.current = activeFilename;
  const languageSeqRef = useRef(0);
  const pendingLanguageRef = useRef<
    Map<string, { language: SupportedLanguage; seq: number }>
  >(new Map());
  const latestDocUpdatedAtRef = useRef<Map<string, number>>(new Map());

  const stopMicLevelMeter = useCallback(() => {
    if (micTimerRef.current !== null) {
      window.clearInterval(micTimerRef.current);
      micTimerRef.current = null;
    }
    micTrackIdRef.current = null;
    if (micAudioCtxRef.current) {
      void micAudioCtxRef.current.close().catch(() => undefined);
      micAudioCtxRef.current = null;
    }
    setLocalMicLevel(0);
  }, []);

  const startMicLevelMeter = useCallback(
    (stream: MediaStream | null) => {
      const audioTrack = stream?.getAudioTracks().find((t) => t.readyState === 'live');
      if (!audioTrack) {
        stopMicLevelMeter();
        setLocalAudioReadyState('none');
        return;
      }
      setLocalAudioReadyState(audioTrack.readyState);
      if (micTrackIdRef.current === audioTrack.id && micAudioCtxRef.current) {
        return;
      }
      stopMicLevelMeter();
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) return;

      try {
        const ctx = new AudioCtx();
        const source = ctx.createMediaStreamSource(new MediaStream([audioTrack]));
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.65;
        source.connect(analyser);
        const buffer = new Uint8Array(analyser.frequencyBinCount);
        micAudioCtxRef.current = ctx;
        micTrackIdRef.current = audioTrack.id;

        micTimerRef.current = window.setInterval(() => {
          if (audioTrack.readyState !== 'live') {
            setLocalAudioReadyState(audioTrack.readyState);
            setLocalMicLevel(0);
            return;
          }
          if (!audioTrack.enabled || !audioEnabledRef.current) {
            setLocalMicLevel(0);
            return;
          }
          if (ctx.state === 'suspended') {
            void ctx.resume().catch(() => undefined);
          }
          analyser.getByteFrequencyData(buffer);
          let sum = 0;
          for (let i = 0; i < buffer.length; i++) {
            sum += buffer[i]!;
          }
          const avg = sum / buffer.length;
          const normalized = Math.min(1, avg / 55);
          setLocalMicLevel(normalized > 0.05 ? normalized : 0);
        }, 90);
      } catch {
        // Headless or restricted browser context — fail silently without faking levels
        setLocalMicLevel(0);
      }
    },
    [stopMicLevelMeter],
  );

  useEffect(() => {
    return () => {
      stopMicLevelMeter();
    };
  }, [stopMicLevelMeter]);

  const applySharedCodingPermission = useCallback((enabled: boolean) => {
    const next = Boolean(enabled);
    const changed = sharedCodingEnabledRef.current !== next;
    sharedCodingEnabledRef.current = next;
    setSharedCodingEnabled(next);
    return changed;
  }, []);

  const clearSessionState = useCallback(() => {
    setMessages([]);
    setDocuments([]);
    setParticipants([]);
    setExecutions([]);
    setActiveRuns([]);
    stopMicLevelMeter();
    setHasAudioTrack(false);
    setHasVideoTrack(false);
    setAudioEnabled(false);
    setVideoEnabled(false);
    setLocalAudioReadyState('none');
    setRemoteMediaState(null);
    remoteMediaStateRef.current = null;
    setRemoteTrackState({
      hasAudio: false,
      hasVideo: false,
      audioLive: false,
      videoLive: false,
    });
    setRoomJoined(false);
    roomJoinedRef.current = false;
    setAutoplayBlocked(false);
    mediaAcquiredForLiveRef.current = false;
    if (localVideoRef.current) localVideoRef.current.srcObject = null;
    if (remoteVideoRef.current) remoteVideoRef.current.srcObject = null;
    if (remoteAudioRef.current) remoteAudioRef.current.srcObject = null;
    rtcRef.current?.dispose();
    rtcRef.current = null;
  }, [stopMicLevelMeter]);

  const attachAndPlay = useCallback(
    (
      el: HTMLMediaElement | null,
      stream: MediaStream | null,
      isRemoteAudio = false,
    ) => {
      if (!el) return;
      if (isRemoteAudio) {
        el.muted = false;
        el.volume = 1;
      }
      if (el.srcObject !== stream) {
        el.srcObject = stream;
      }
      if (!stream) return;
      const playPromise = el.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch((err: unknown) => {
          if (isRemoteAudio && err instanceof DOMException && err.name === 'NotAllowedError') {
            setAutoplayBlocked(true);
          }
        });
      }
    },
    [],
  );

  const handleEnableRemoteAudio = useCallback(() => {
    const audioEl = remoteAudioRef.current;
    if (!audioEl) return;
    audioEl.muted = false;
    audioEl.volume = 1;
    audioEl
      .play()
      .then(() => setAutoplayBlocked(false))
      .catch(() => setAutoplayBlocked(true));
  }, []);

  const loadSession = useCallback(
    async (silent = false) => {
      if (!silent) {
        setLoading(true);
        setAccessError(null);
      }
      const langSeqAtStart = languageSeqRef.current;
      try {
        const data = await apiFetch<{
          session: SessionSummary;
          documents: CodeDocumentMeta[];
          messages: SessionMessage[];
        }>(`/api/sessions/${encodeURIComponent(publicId)}`);
        setSession(data.session);
        sessionStatusRef.current = data.session.status;
        applySharedCodingPermission(data.session.sharedCodingEnabled);
        if (
          data.session.status === 'ended' ||
          data.session.status === 'cancelled'
        ) {
          setDocuments([]);
          setMessages([]);
          setExecutions([]);
          setActiveRuns([]);
        } else {
          const normalizedDocs = data.documents.map((d) => ({
            ...d,
            language: normalizeLanguage(d.language),
          }));
          const langChangedDuringFetch =
            languageSeqRef.current !== langSeqAtStart;
          setDocuments((prev) => {
            const prevByFile = new Map(prev.map((doc) => [doc.filename, doc]));
            return normalizedDocs.map((d) => {
              const pending = pendingLanguageRef.current.get(d.filename);
              if (pending) {
                return { ...d, language: pending.language };
              }
              const existing = prevByFile.get(d.filename);
              if (existing && langChangedDuringFetch) {
                return { ...d, language: existing.language };
              }
              const incomingMs = d.updatedAt ? Date.parse(d.updatedAt) : 0;
              const latestKnownMs = latestDocUpdatedAtRef.current.get(d.filename) ?? 0;
              if (
                existing &&
                Number.isFinite(incomingMs) &&
                incomingMs > 0 &&
                incomingMs < latestKnownMs
              ) {
                return { ...d, language: existing.language };
              }
              if (Number.isFinite(incomingMs) && incomingMs > 0) {
                latestDocUpdatedAtRef.current.set(d.filename, incomingMs);
              }
              return d;
            });
          });
          if (normalizedDocs[0]) {
            setActiveFilename((prev) =>
              normalizedDocs.some((d) => d.filename === prev)
                ? prev
                : normalizedDocs[0]!.filename,
            );
          }
          setMessages((prev) => {
            if (!silent || prev.length === 0) return data.messages;
            const merged = [...data.messages];
            for (const m of prev) {
              if (!merged.some((x) => x.id === m.id)) {
                merged.push(m);
              }
            }
            return merged.sort(
              (a, b) =>
                new Date(a.createdAt).getTime() -
                new Date(b.createdAt).getTime(),
            );
          });
          // Load recent ephemeral execution history on join / reconnect
          void apiFetch<{ executions: CodeExecutionResult[] }>(
            `/api/sessions/${encodeURIComponent(publicId)}/executions`,
          )
            .then((execRes) => {
              if (!Array.isArray(execRes.executions)) return;
              setExecutions((prev) => {
                const byId = new Map<string, CodeExecutionResult>();
                for (const item of execRes.executions) byId.set(item.id, item);
                for (const item of prev) byId.set(item.id, item);
                return Array.from(byId.values())
                  .sort(
                    (a, b) =>
                      new Date(a.createdAt).getTime() -
                      new Date(b.createdAt).getTime(),
                  )
                  .slice(-20);
              });
            })
            .catch(() => {
              // Ignore if session just ended or endpoint unavailable temporarily
            });
        }
      } catch (err) {
        if (silent) return;
        const message =
          err instanceof Error ? err.message : 'Unable to open this session.';
        if (!isMentor && /waiting for your mentor/i.test(message)) {
          onNotifyRef.current('info', 'Waiting for your mentor to start the session.');
          onExitRef.current();
          return;
        }
        setAccessError(message);
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [apiFetch, publicId, isMentor, applySharedCodingPermission],
  );

  // Only show full-screen loading when opening a different session publicId
  useEffect(() => {
    if (loadedPublicIdRef.current === publicId) return;
    loadedPublicIdRef.current = publicId;
    languageSeqRef.current = 0;
    pendingLanguageRef.current.clear();
    latestDocUpdatedAtRef.current.clear();
    void loadSession(false);
  }, [publicId, loadSession]);

  useEffect(() => {
    if (session?.status) {
      sessionStatusRef.current = session.status;
    }
  }, [session?.status]);

  // Reflect shared socket state accurately into editor sync state when offline/reconnecting
  useEffect(() => {
    if (socketState === 'reconnecting') {
      setSyncState('reconnecting');
      setRoomJoined(false);
      roomJoinedRef.current = false;
    } else if (socketState === 'offline') {
      setSyncState('offline');
      setRoomJoined(false);
      roomJoinedRef.current = false;
    } else if (socketState === 'connecting' && !roomJoinedRef.current) {
      setSyncState('connecting');
    }
  }, [socketState]);

  useEffect(() => {
    if (!session || session.status !== 'live' || !session.startedAt) {
      if (session?.status === 'ended' && session.startedAt && session.endedAt) {
        const diff =
          (new Date(session.endedAt).getTime() -
            new Date(session.startedAt).getTime()) /
          1000;
        setElapsedSeconds(Math.max(0, Math.floor(diff)));
      }
      return;
    }
    const startMs = new Date(session.startedAt).getTime();
    const tick = () => {
      setElapsedSeconds(Math.max(0, Math.floor((Date.now() - startMs) / 1000)));
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [session?.status, session?.startedAt, session?.endedAt]);

  useEffect(() => {
    const el = chatScrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length, chatTab, mobilePane]);

  const emitMediaState = useCallback(() => {
    if (!socket?.connected || !roomJoinedRef.current) return;
    socket.emit('webrtc:media-state', {
      publicId,
      audioEnabled: audioEnabledRef.current,
      videoEnabled: videoEnabledRef.current,
    });
  }, [socket, publicId]);

  const acquireLocalMediaIfNeeded = useCallback(async () => {
    const rtc = rtcRef.current;
    if (!rtc || mediaAcquiredForLiveRef.current) return;
    mediaAcquiredForLiveRef.current = true;
    setMediaError(null);

    const result = await rtc.acquireLocalMedia(true, true);
    if (rtcRef.current !== rtc) return;

    if (result.stream) {
      attachAndPlay(localVideoRef.current, result.stream, false);
      startMicLevelMeter(result.stream);
    } else {
      stopMicLevelMeter();
    }
    setHasAudioTrack(result.hasAudio);
    setHasVideoTrack(result.hasVideo);
    setAudioEnabled(result.hasAudio);
    setVideoEnabled(result.hasVideo);
    setLocalAudioReadyState(result.hasAudio ? 'live' : 'none');
    audioEnabledRef.current = result.hasAudio;
    videoEnabledRef.current = result.hasVideo;
    if (result.warning) {
      setMediaError(result.warning);
    }
    // Only emit media state once room join has been acknowledged by server
    if (roomJoinedRef.current) {
      emitMediaState();
    }
  }, [attachAndPlay, emitMediaState, startMicLevelMeter, stopMicLevelMeter]);

  const hasLoadedActiveSession = Boolean(
    session &&
      session.status !== 'ended' &&
      session.status !== 'cancelled',
  );

  // Persistent room & signaling lifecycle — NEVER tears down on session.status changes!
  useEffect(() => {
    if (!socket || !user || !hasLoadedActiveSession) return;
    const currentUser = user;
    let cancelled = false;

    const rtc = new PeerCallManager(
      socket,
      publicId,
      currentUser.role === 'mentor',
      {
        onRemoteVideoStream: (stream) => {
          attachAndPlay(remoteVideoRef.current, stream, false);
        },
        onRemoteAudioStream: (stream) => {
          attachAndPlay(remoteAudioRef.current, stream, true);
        },
        onRemoteTrackState: (state) => {
          setRemoteTrackState(state);
        },
        onConnectionStateChange: (state) => {
          setCallState(state);
        },
        onError: (msg) => {
          setMediaError(msg);
        },
        onLocalTrackEnded: (kind) => {
          if (kind === 'audio') {
            stopMicLevelMeter();
            setHasAudioTrack(false);
            setAudioEnabled(false);
            setLocalAudioReadyState('ended');
            audioEnabledRef.current = false;
            setMediaError('Microphone disconnected. Click the mic icon to reconnect.');
          } else {
            setHasVideoTrack(false);
            setVideoEnabled(false);
            videoEnabledRef.current = false;
          }
          emitMediaState();
        },
      },
    );
    rtcRef.current = rtc;

    void apiFetch<{ iceServers: RTCIceServer[] }>('/api/config/rtc')
      .then((rtcCfg) => {
        if (!cancelled) rtc.setIceServers(rtcCfg.iceServers);
      })
      .catch(() => {
        // Default public STUN configured in PeerCallManager
      });

    const joinRoom = (isReconnect = false) => {
      if (!socket.connected || cancelled) return;
      socket.emit(
        'session:join',
        {
          publicId,
          audioEnabled: audioEnabledRef.current,
          videoEnabled: videoEnabledRef.current,
        },
        (res?: {
          ok: boolean;
          code?: string;
          status?: SessionSummary['status'];
          sharedCodingEnabled?: boolean;
          startedAt?: string | null;
          participants?: ParticipantPresence[];
          error?: string;
        }) => {
          if (cancelled) return;
          if (!res?.ok) {
            setRoomJoined(false);
            roomJoinedRef.current = false;
            if (res?.code === 'NOT_STARTED' && currentUser.role !== 'mentor') {
              onNotifyRef.current('info', 'Waiting for your mentor to start the session.');
              onExitRef.current();
            } else if (res?.code === 'ENDED' || res?.code === 'CANCELLED') {
              if (!exitingRef.current) {
                exitingRef.current = true;
                clearSessionState();
                onNotifyRef.current(
                  'info',
                  res.error || 'This meeting is no longer active.',
                );
                onExitRef.current();
              }
            } else if (res?.error) {
              setAccessError(res.error);
            }
            return;
          }

          roomJoinedRef.current = true;
          setRoomJoined(true);
          if (res.status) {
            sessionStatusRef.current = res.status;
          }
          if (typeof res.sharedCodingEnabled === 'boolean') {
            applySharedCodingPermission(res.sharedCodingEnabled);
          }
          setSession((prev) =>
            prev
              ? {
                  ...prev,
                  ...(res.status ? { status: res.status } : {}),
                  ...(typeof res.sharedCodingEnabled === 'boolean'
                    ? { sharedCodingEnabled: res.sharedCodingEnabled }
                    : {}),
                  ...(res.startedAt !== undefined
                    ? { startedAt: res.startedAt }
                    : {}),
                }
              : prev,
          );
          if (res.participants) {
            setParticipants(res.participants);
            const other = res.participants.find(
              (p) => p.userId !== currentUser.id,
            );
            rtc.setPeerPresent(Boolean(other));
            if (other) {
              const ms = {
                userId: other.userId,
                audioEnabled: Boolean(other.audioEnabled),
                videoEnabled: Boolean(other.videoEnabled),
              };
              remoteMediaStateRef.current = ms;
              setRemoteMediaState({
                audioEnabled: ms.audioEnabled,
                videoEnabled: ms.videoEnabled,
              });
            }
          }

          // Re-send local media state now that the server has confirmed room membership
          emitMediaState();

          if (isReconnect) {
            void loadSession(true);
          }

          // If session is live, ensure local media is acquired in parallel, and if mentor
          // joins AFTER student, initiate the call offer IMMEDIATELY (do not block on cam prompt!).
          if ((res.status ?? sessionStatusRef.current) === 'live') {
            void acquireLocalMediaIfNeeded();
            const otherExists = Boolean(
              res.participants?.some((p) => p.userId !== currentUser.id),
            );
            if (currentUser.role === 'mentor' && otherExists) {
              void rtc.createOffer(isReconnect);
            }
          }
        },
      );
    };

    const handleConnect = () => {
      joinRoom(false);
    };

    const handlePresence = (payload: {
      publicId: string;
      participants: ParticipantPresence[];
    }) => {
      if (payload.publicId !== publicId) return;
      setParticipants(payload.participants);
      const other = payload.participants.find(
        (p) => p.userId !== currentUser.id,
      );
      rtc.setPeerPresent(Boolean(other));
      if (other) {
        const ms = {
          userId: other.userId,
          audioEnabled: Boolean(other.audioEnabled),
          videoEnabled: Boolean(other.videoEnabled),
        };
        remoteMediaStateRef.current = ms;
        setRemoteMediaState({
          audioEnabled: ms.audioEnabled,
          videoEnabled: ms.videoEnabled,
        });
        // Cross-instance presence_reply discovery: if mentor sees student arrive and no call is active yet, start offer!
        if (
          currentUser.role === 'mentor' &&
          sessionStatusRef.current === 'live' &&
          callStateRef.current === 'idle'
        ) {
          void acquireLocalMediaIfNeeded();
          void rtc.createOffer(false);
        }
      } else {
        remoteMediaStateRef.current = null;
        setRemoteMediaState(null);
      }
    };

    const handleMediaState = (payload: {
      publicId: string;
      userId: number;
      audioEnabled: boolean;
      videoEnabled: boolean;
    }) => {
      if (payload.publicId !== publicId || payload.userId === currentUser.id) {
        return;
      }
      const next = {
        userId: payload.userId,
        audioEnabled: Boolean(payload.audioEnabled),
        videoEnabled: Boolean(payload.videoEnabled),
      };
      remoteMediaStateRef.current = next;
      setRemoteMediaState({
        audioEnabled: next.audioEnabled,
        videoEnabled: next.videoEnabled,
      });
    };

    const handleSessionJoined = (payload: {
      publicId: string;
      student?: SessionSummary['student'];
    }) => {
      if (payload.publicId !== publicId || !payload.student) return;
      const joinedStudent = payload.student;
      setSession((prev) =>
        prev ? { ...prev, student: joinedStudent } : prev,
      );
    };

    const handleSessionStarted = (payload: {
      publicId: string;
      startedAt?: string | null;
      session?: SessionSummary;
    }) => {
      if (payload.publicId !== publicId) return;
      sessionStatusRef.current = 'live';
      setSession((prev) =>
        payload.session
          ? payload.session
          : prev
            ? {
                ...prev,
                status: 'live',
                startedAt: payload.startedAt ?? prev.startedAt,
              }
            : prev,
      );
      void acquireLocalMediaIfNeeded();
    };

    const handleEditingEnabled = (payload: {
      publicId: string;
    }) => {
      if (payload.publicId !== publicId) return;
      // Update ONLY the permission state — never replace session, socket, WebRTC, or Y.Doc
      const changed = applySharedCodingPermission(true);
      if (changed && currentUser.role !== 'mentor') {
        onNotifyRef.current('success', 'Your mentor enabled collaborative editing.');
      }
    };

    const handleEditingDisabled = (payload: {
      publicId: string;
    }) => {
      if (payload.publicId !== publicId) return;
      // Update ONLY the permission state — never replace session, socket, WebRTC, or Y.Doc
      const changed = applySharedCodingPermission(false);
      if (changed && currentUser.role !== 'mentor') {
        onNotifyRef.current('info', 'Collaborative editing paused.');
      }
    };

    const exitEnded = (message?: string) => {
      if (exitingRef.current) return;
      exitingRef.current = true;
      clearSessionState();
      onNotifyRef.current(
        'info',
        message || 'This meeting has ended. Messages and code were cleared.',
      );
      onExitRef.current();
    };

    const handleSessionState = (payload: {
      publicId: string;
      status?: SessionSummary['status'];
      sharedCodingEnabled?: boolean;
      startedAt?: string | null;
      endedAt?: string | null;
      message?: string;
    }) => {
      if (payload.publicId !== publicId) return;
      if (payload.status === 'ended' || payload.status === 'cancelled') {
        exitEnded(payload.message);
        return;
      }
      if (payload.sharedCodingEnabled !== undefined) {
        applySharedCodingPermission(payload.sharedCodingEnabled);
      }
      if (payload.status) {
        sessionStatusRef.current = payload.status;
        setSession((prev) =>
          prev
            ? {
                ...prev,
                status: payload.status!,
                ...(payload.startedAt !== undefined
                  ? { startedAt: payload.startedAt }
                  : {}),
                ...(payload.endedAt !== undefined
                  ? { endedAt: payload.endedAt }
                  : {}),
              }
            : prev,
        );
      } else if (payload.startedAt !== undefined || payload.endedAt !== undefined) {
        setSession((prev) =>
          prev
            ? {
                ...prev,
                ...(payload.startedAt !== undefined
                  ? { startedAt: payload.startedAt }
                  : {}),
                ...(payload.endedAt !== undefined
                  ? { endedAt: payload.endedAt }
                  : {}),
              }
            : prev,
        );
      }
    };

    const handleSessionEnded = (payload: {
      publicId: string;
      message?: string;
    }) => {
      if (payload.publicId !== publicId) return;
      exitEnded(payload.message);
    };

    const handleChatMessage = (msg: SessionMessage) => {
      if (msg.sessionPublicId !== publicId) return;
      setMessages((prev) => {
        if (prev.some((m) => m.id === msg.id)) return prev;
        if (
          msg.clientTempId &&
          prev.some((m) => m.clientTempId === msg.clientTempId)
        ) {
          return prev.map((m) =>
            m.clientTempId === msg.clientTempId ? msg : m,
          );
        }
        return [...prev, msg];
      });
    };

    const handleExecutionStarted = (evt: CodeExecutionStartedEvent) => {
      if (evt.publicId !== publicId) return;
      setActiveRuns((prev) =>
        prev.some((r) => r.id === evt.id) ? prev : [...prev, evt],
      );
    };

    const handleExecutionResult = (result: CodeExecutionResult) => {
      if (result.publicId !== publicId) return;
      setActiveRuns((prev) => prev.filter((r) => r.id !== result.id));
      setExecutions((prev) => {
        if (prev.some((x) => x.id === result.id)) return prev;
        const next = [...prev, result];
        return next.length > 20 ? next.slice(next.length - 20) : next;
      });
    };

    const handleLanguageChange = (payload: {
      publicId: string;
      filename: string;
      language: SupportedLanguage;
      updatedAt?: string;
    }) => {
      if (payload.publicId !== publicId) return;
      const nextLang = normalizeLanguage(payload.language);
      const pending = pendingLanguageRef.current.get(payload.filename);
      if (pending && pending.language !== nextLang) {
        // Ignore stale broadcasts from an earlier change while a newer local change is in flight
        return;
      }
      if (payload.updatedAt) {
        const ms = Date.parse(payload.updatedAt);
        if (Number.isFinite(ms) && ms > 0) {
          const prevMs = latestDocUpdatedAtRef.current.get(payload.filename) ?? 0;
          if (ms < prevMs) return;
          latestDocUpdatedAtRef.current.set(payload.filename, ms);
        }
      }
      setDocuments((prev) =>
        prev.map((d) =>
          d.filename === payload.filename ? { ...d, language: nextLang } : d,
        ),
      );
      if (payload.filename === activeFilenameRef.current) {
        setSession((prev) =>
          prev ? { ...prev, activeLanguage: nextLang } : prev,
        );
      }
    };

    const handleFilesChanged = async () => {
      const langSeqAtStart = languageSeqRef.current;
      try {
        const docRes = await apiFetch<{ documents: CodeDocumentMeta[] }>(
          `/api/sessions/${encodeURIComponent(publicId)}/documents`,
        );
        const langChangedDuringFetch =
          languageSeqRef.current !== langSeqAtStart;
        setDocuments((prev) => {
          const prevByFile = new Map(prev.map((doc) => [doc.filename, doc]));
          return docRes.documents.map((d) => {
            const pending = pendingLanguageRef.current.get(d.filename);
            if (pending) {
              return { ...d, language: pending.language };
            }
            const existing = prevByFile.get(d.filename);
            if (existing && langChangedDuringFetch) {
              return { ...d, language: existing.language };
            }
            const incomingMs = d.updatedAt ? Date.parse(d.updatedAt) : 0;
            const latestKnownMs = latestDocUpdatedAtRef.current.get(d.filename) ?? 0;
            if (
              existing &&
              Number.isFinite(incomingMs) &&
              incomingMs > 0 &&
              incomingMs < latestKnownMs
            ) {
              return { ...d, language: existing.language };
            }
            if (Number.isFinite(incomingMs) && incomingMs > 0) {
              latestDocUpdatedAtRef.current.set(d.filename, incomingMs);
            }
            return { ...d, language: normalizeLanguage(d.language) };
          });
        });
      } catch {
        // Ignore transient refresh errors
      }
    };

    const handlePeerJoined = async (payload: {
      publicId: string;
      userId: number;
    }) => {
      if (payload.publicId !== publicId || payload.userId === currentUser.id) {
        return;
      }
      rtc.setPeerPresent(true);
      if (
        currentUser.role === 'mentor' &&
        sessionStatusRef.current === 'live'
      ) {
        void acquireLocalMediaIfNeeded();
        await rtc.createOffer(false);
      }
    };

    const handlePeerLeft = (payload: { publicId: string; userId?: number }) => {
      if (payload.publicId !== publicId) return;
      rtc.setPeerPresent(false);
      rtc.resetPeer();
      remoteMediaStateRef.current = null;
      setRemoteMediaState(null);
    };

    const handleOffer = async (payload: {
      publicId: string;
      sdp: RTCSessionDescriptionInit;
    }) => {
      if (payload.publicId !== publicId) return;
      // Answer immediately so remote audio/video connects even while the browser camera prompt is open!
      void acquireLocalMediaIfNeeded();
      await rtc.handleOffer(payload.sdp);
    };

    const handleAnswer = async (payload: {
      publicId: string;
      sdp: RTCSessionDescriptionInit;
    }) => {
      if (payload.publicId !== publicId) return;
      await rtc.handleAnswer(payload.sdp);
    };

    const handleIceCandidate = async (payload: {
      publicId: string;
      candidate: RTCIceCandidateInit;
    }) => {
      if (payload.publicId !== publicId) return;
      await rtc.handleIceCandidate(payload.candidate);
    };

    socket.on('connect', handleConnect);
    socket.on('presence:update', handlePresence);
    socket.on('webrtc:media-state', handleMediaState);
    socket.on('session:joined', handleSessionJoined);
    socket.on('session:started', handleSessionStarted);
    socket.on('session:editing-enabled', handleEditingEnabled);
    socket.on('session:editing-disabled', handleEditingDisabled);
    socket.on('session:state', handleSessionState);
    socket.on('session:ended', handleSessionEnded);
    socket.on('session:cancelled', handleSessionEnded);
    socket.on('chat:message', handleChatMessage);
    socket.on('code:execution-started', handleExecutionStarted);
    socket.on('code:execution-result', handleExecutionResult);
    socket.on('code:language-change', handleLanguageChange);
    socket.on('code:files-changed', handleFilesChanged);
    socket.on('webrtc:peer-joined', handlePeerJoined);
    socket.on('webrtc:peer-left', handlePeerLeft);
    socket.on('webrtc:offer', handleOffer);
    socket.on('webrtc:answer', handleAnswer);
    socket.on('webrtc:ice-candidate', handleIceCandidate);

    if (socket.connected) {
      joinRoom(false);
    }

    // Retry room join if socket is connected but ack was delayed across proxy/reconnect
    const joinRetryTimer = setInterval(() => {
      if (!cancelled && socket.connected && !roomJoinedRef.current) {
        joinRoom(true);
      }
    }, 4000);

    return () => {
      cancelled = true;
      clearInterval(joinRetryTimer);
      roomJoinedRef.current = false;
      setRoomJoined(false);
      socket.off('connect', handleConnect);
      socket.off('presence:update', handlePresence);
      socket.off('webrtc:media-state', handleMediaState);
      socket.off('session:joined', handleSessionJoined);
      socket.off('session:started', handleSessionStarted);
      socket.off('session:editing-enabled', handleEditingEnabled);
      socket.off('session:editing-disabled', handleEditingDisabled);
      socket.off('session:state', handleSessionState);
      socket.off('session:ended', handleSessionEnded);
      socket.off('session:cancelled', handleSessionEnded);
      socket.off('chat:message', handleChatMessage);
      socket.off('code:execution-started', handleExecutionStarted);
      socket.off('code:execution-result', handleExecutionResult);
      socket.off('code:language-change', handleLanguageChange);
      socket.off('code:files-changed', handleFilesChanged);
      socket.off('webrtc:peer-joined', handlePeerJoined);
      socket.off('webrtc:peer-left', handlePeerLeft);
      socket.off('webrtc:offer', handleOffer);
      socket.off('webrtc:answer', handleAnswer);
      socket.off('webrtc:ice-candidate', handleIceCandidate);
      if (socket.connected) {
        socket.emit('session:leave', { publicId });
      }
      rtc.dispose();
      rtcRef.current = null;
      mediaAcquiredForLiveRef.current = false;
    };
  }, [
    socket,
    user?.id,
    publicId,
    hasLoadedActiveSession,
    apiFetch,
    attachAndPlay,
    acquireLocalMediaIfNeeded,
    emitMediaState,
    loadSession,
    clearSessionState,
    applySharedCodingPermission,
    stopMicLevelMeter,
  ]);

  // Re-fetch authoritative workspace messages & session state after socket reconnect or returning to tab
  useEffect(() => {
    if (reconnectCount === 0 || !hasLoadedActiveSession) return;
    void loadSession(true);
  }, [reconnectCount, hasLoadedActiveSession, loadSession]);

  useEffect(() => {
    if (!hasLoadedActiveSession) return;
    const handleFocus = () => {
      if (document.visibilityState === 'visible') {
        void loadSession(true);
      }
    };
    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleFocus);
    return () => {
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleFocus);
    };
  }, [hasLoadedActiveSession, loadSession]);

  // Acquire local camera/mic when transitioning scheduled → live without recreating socket
  useEffect(() => {
    if (session?.status === 'live' && rtcRef.current) {
      void acquireLocalMediaIfNeeded();
    }
  }, [session?.status, acquireLocalMediaIfNeeded]);

  async function handleStartSession() {
    if (!isMentor) return;
    setBusyAction(true);
    try {
      const res = await apiFetch<{
        status: 'live';
        startedAt: string;
        session?: SessionSummary;
      }>(`/api/sessions/${encodeURIComponent(publicId)}/start`, {
        method: 'POST',
      });
      sessionStatusRef.current = 'live';
      setSession((prev) =>
        res.session
          ? res.session
          : prev
            ? { ...prev, status: res.status, startedAt: res.startedAt }
            : prev,
      );
      await acquireLocalMediaIfNeeded();
      onNotify('success', 'Meeting started. Your student can join now.');
    } catch (err) {
      onNotify(
        'error',
        err instanceof Error ? err.message : 'Could not start session.',
      );
    } finally {
      setBusyAction(false);
    }
  }

  async function handleToggleSharedCoding() {
    if (!isMentor || !session) return;
    const next = !sharedCodingEnabledRef.current;
    setBusyAction(true);
    try {
      const res = await apiFetch<{
        sharedCodingEnabled: boolean;
      }>(`/api/sessions/${encodeURIComponent(publicId)}/shared-coding`, {
        method: 'POST',
        body: JSON.stringify({ enabled: next }),
      });
      // Update ONLY the editing permission flag — never touch session, socket, WebRTC, or Y.Doc
      applySharedCodingPermission(res.sharedCodingEnabled);
      onNotifyRef.current(
        'success',
        res.sharedCodingEnabled
          ? 'Shared coding unlocked for both participants.'
          : 'Shared coding paused. Student editor is view-only.',
      );
    } catch (err) {
      onNotifyRef.current(
        'error',
        err instanceof Error ? err.message : 'Could not update editor access.',
      );
    } finally {
      setBusyAction(false);
    }
  }

  async function handleEndSession() {
    if (!isMentor) return;
    setBusyAction(true);
    try {
      await apiFetch<{ status: 'ended'; endedAt: string; privacyCleared: boolean }>(
        `/api/sessions/${encodeURIComponent(publicId)}/end`,
        { method: 'POST' },
      );
      exitingRef.current = true;
      clearSessionState();
      onNotify(
        'info',
        'Meeting ended. Messages and shared code were cleared.',
      );
      onExit();
    } catch (err) {
      onNotify(
        'error',
        err instanceof Error ? err.message : 'Could not end session.',
      );
      setBusyAction(false);
    }
  }

  async function handleToggleAudio() {
    const rtc = rtcRef.current;
    if (!rtc) return;

    if (!hasAudioTrack) {
      const res = await rtc.enableAudioOnDemand();
      if (!res.ok) {
        setMediaError(res.error || 'No microphone is available right now.');
        return;
      }
      if (res.stream) {
        attachAndPlay(localVideoRef.current, res.stream, false);
        startMicLevelMeter(res.stream);
      }
      setHasAudioTrack(true);
      setAudioEnabled(true);
      setLocalAudioReadyState('live');
      audioEnabledRef.current = true;
      emitMediaState();
      return;
    }

    const next = !audioEnabled;
    const applied = rtc.toggleAudio(next);
    if (!applied) {
      setHasAudioTrack(false);
      setAudioEnabled(false);
      setLocalAudioReadyState('ended');
      audioEnabledRef.current = false;
      stopMicLevelMeter();
      setMediaError('Microphone track ended. Click again to reconnect.');
      return;
    }
    setAudioEnabled(next);
    audioEnabledRef.current = next;
    if (!next) setLocalMicLevel(0);
    emitMediaState();
  }

  async function handleToggleVideo() {
    const rtc = rtcRef.current;
    if (!rtc) return;

    if (!hasVideoTrack) {
      const res = await rtc.enableVideoOnDemand();
      if (!res.ok) {
        setMediaError(res.error || 'No camera is available right now.');
        return;
      }
      if (res.stream) attachAndPlay(localVideoRef.current, res.stream, false);
      setHasVideoTrack(true);
      setVideoEnabled(true);
      videoEnabledRef.current = true;
      emitMediaState();
      return;
    }

    const next = !videoEnabled;
    const applied = rtc.toggleVideo(next);
    if (!applied) {
      setMediaError('Camera could not be toggled. Check browser permissions.');
      return;
    }
    setVideoEnabled(next);
    videoEnabledRef.current = next;
    emitMediaState();
  }

  function handleSendMessage(e: React.FormEvent) {
    e.preventDefault();
    const content = draftMessage.trim();
    if (!content) return;
    if (!socket?.connected || !roomJoinedRef.current) {
      setChatError('Still connecting to the meeting room. Try again in a moment.');
      return;
    }

    setSendingMsg(true);
    setChatError(null);
    const clientTempId = `tmp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    socket.emit(
      'chat:send',
      { publicId, content, clientTempId },
      (ack?: { ok: boolean; message?: SessionMessage; error?: string }) => {
        setSendingMsg(false);
        if (!ack?.ok) {
          setChatError(ack?.error || 'Message failed to send. Please try again.');
          return;
        }
        setDraftMessage('');
        setChatError(null);
        if (ack.message) {
          const confirmed = ack.message;
          setMessages((prev) => {
            if (prev.some((m) => m.id === confirmed.id)) return prev;
            if (
              confirmed.clientTempId &&
              prev.some((m) => m.clientTempId === confirmed.clientTempId)
            ) {
              return prev.map((m) =>
                m.clientTempId === confirmed.clientTempId ? confirmed : m,
              );
            }
            return [...prev, confirmed];
          });
        }
      },
    );
  }

  async function handleCreateFile(
    filename: string,
    language: SupportedLanguage,
  ) {
    const res = await apiFetch<{ document: CodeDocumentMeta }>(
      `/api/sessions/${encodeURIComponent(publicId)}/documents`,
      {
        method: 'POST',
        body: JSON.stringify({ filename, language }),
      },
    );
    const doc = {
      ...res.document,
      language: normalizeLanguage(res.document.language),
    };
    setDocuments((prev) =>
      prev.some((d) => d.filename === doc.filename) ? prev : [...prev, doc],
    );
    setActiveFilename(doc.filename);
  }

  function handleLanguageChange(filename: string, language: SupportedLanguage) {
    const nextLang = normalizeLanguage(language);
    const seq = ++languageSeqRef.current;
    pendingLanguageRef.current.set(filename, { language: nextLang, seq });

    setDocuments((prev) =>
      prev.map((d) => (d.filename === filename ? { ...d, language: nextLang } : d)),
    );
    if (filename === activeFilenameRef.current) {
      setSession((prev) =>
        prev ? { ...prev, activeLanguage: nextLang } : prev,
      );
    }

    const clearIfLatest = () => {
      const current = pendingLanguageRef.current.get(filename);
      if (current?.seq === seq) {
        pendingLanguageRef.current.delete(filename);
      }
    };

    const persistViaHttp = () => {
      void apiFetch<{ ok: boolean; language?: SupportedLanguage; updatedAt?: string }>(
        `/api/sessions/${encodeURIComponent(publicId)}/language`,
        {
          method: 'POST',
          body: JSON.stringify({ filename, language: nextLang }),
        },
      )
        .then((res) => {
          const current = pendingLanguageRef.current.get(filename);
          if (current?.seq !== seq) return;
          if (res.updatedAt) {
            const ms = Date.parse(res.updatedAt);
            if (Number.isFinite(ms) && ms > 0) {
              latestDocUpdatedAtRef.current.set(filename, ms);
            }
          }
          clearIfLatest();
        })
        .catch((err: unknown) => {
          const current = pendingLanguageRef.current.get(filename);
          if (current?.seq !== seq) return;
          clearIfLatest();
          onNotifyRef.current(
            'error',
            err instanceof Error ? err.message : 'Could not update language.',
          );
          void loadSession(true);
        });
    };

    if (socket?.connected && roomJoinedRef.current) {
      let settled = false;
      const fallbackTimer = window.setTimeout(() => {
        if (settled) return;
        settled = true;
        persistViaHttp();
      }, 4000);

      socket.emit(
        'code:language-change',
        {
          publicId,
          filename,
          language: nextLang,
        },
        (ack?: { ok: boolean; language?: string; updatedAt?: string; error?: string }) => {
          if (settled) return;
          settled = true;
          window.clearTimeout(fallbackTimer);

          const current = pendingLanguageRef.current.get(filename);
          if (current?.seq !== seq) return;

          if (!ack?.ok) {
            clearIfLatest();
            onNotifyRef.current(
              'error',
              ack?.error || 'Could not update language.',
            );
            void loadSession(true);
            return;
          }

          if (ack.updatedAt) {
            const ms = Date.parse(ack.updatedAt);
            if (Number.isFinite(ms) && ms > 0) {
              latestDocUpdatedAtRef.current.set(filename, ms);
            }
          }
          clearIfLatest();
        },
      );
    } else {
      persistViaHttp();
    }
  }

  async function handleCopyInviteLink() {
    try {
      const res = await apiFetch<{ inviteUrl: string }>(
        `/api/sessions/${encodeURIComponent(publicId)}/invite`,
        { method: 'POST' },
      );
      await navigator.clipboard.writeText(res.inviteUrl).catch(() => undefined);
      setCopiedInvite(true);
      onNotify('success', 'Fresh invitation link copied.');
      setTimeout(() => setCopiedInvite(false), 2000);
    } catch (err) {
      onNotify(
        'error',
        err instanceof Error ? err.message : 'Could not copy invite link.',
      );
    }
  }

  const handleAuthoritativePermission = useCallback(
    (enabled: boolean) => {
      applySharedCodingPermission(enabled);
    },
    [applySharedCodingPermission],
  );

  const handleRunCode = useCallback(
    async (params: {
      filename: string;
      language: ExecutableLanguage;
      sourceCode: string;
      stdin?: string;
    }) => {
      try {
        const res = await apiFetch<{ result: CodeExecutionResult }>(
          `/api/sessions/${encodeURIComponent(publicId)}/execute`,
          {
            method: 'POST',
            body: JSON.stringify(params),
          },
        );
        if (res?.result) {
          setActiveRuns((prev) => prev.filter((r) => r.id !== res.result.id));
          setExecutions((prev) => {
            if (prev.some((x) => x.id === res.result.id)) return prev;
            const next = [...prev, res.result];
            return next.length > 20 ? next.slice(next.length - 20) : next;
          });
        }
      } catch (err) {
        onNotifyRef.current(
          'error',
          err instanceof Error ? err.message : 'Code execution failed.',
        );
      }
    },
    [apiFetch, publicId],
  );

  const handleClearOutput = useCallback(() => {
    setExecutions([]);
  }, []);

  if (loading) {
    return (
      <div className="min-h-screen bg-[#FAFAF7] flex flex-col items-center justify-center gap-3 text-sm text-[#5F6372]">
        <PairwiseLogo size="md" />
        <span>Opening your session workspace...</span>
      </div>
    );
  }

  if (accessError || !session) {
    return (
      <div className="min-h-screen bg-[#FAFAF7] flex items-center justify-center px-6">
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          className="max-w-md w-full bg-white border border-[#17181D]/12 rounded-2xl p-8 text-center shadow-[0_14px_34px_-22px_rgba(23,24,29,0.3)]"
        >
          <h1 className="font-display text-2xl font-bold text-[#17181D]">
            Cannot open meeting
          </h1>
          <p className="mt-2 text-sm text-[#5F6372]">
            {accessError || 'Session not found or access denied.'}
          </p>
          <button
            type="button"
            onClick={onExit}
            className="mt-6 inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold bg-[#17181D] text-white rounded-xl hover:bg-[#3765F5] transition-colors cursor-pointer"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to Dashboard
          </button>
        </motion.div>
      </div>
    );
  }

  if (session.status === 'ended' || session.status === 'cancelled') {
    return (
      <div className="min-h-screen bg-[#FAFAF7] flex flex-col">
        <header className="h-14 bg-white border-b border-[#17181D]/10 px-4 md:px-6 flex items-center justify-between">
          <button type="button" onClick={onExit} className="cursor-pointer">
            <PairwiseLogo size="sm" />
          </button>
          <button
            type="button"
            onClick={onExit}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#3765F5] hover:underline cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Dashboard
          </button>
        </header>
        <main className="flex-1 flex items-center justify-center px-6 py-12">
          <motion.div
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            className="max-w-lg w-full bg-white border border-[#17181D]/12 rounded-2xl p-8 shadow-[0_18px_40px_-24px_rgba(23,24,29,0.3)]"
          >
            <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#3765F5]">
              <ShieldCheck className="h-4 w-4" />
              Session summary
            </div>
            <h1 className="mt-3 font-display text-2xl font-bold text-[#17181D]">
              {session.title}
            </h1>
            <p className="mt-2 text-sm text-[#5F6372] leading-relaxed">
              {session.status === 'cancelled'
                ? 'This meeting was cancelled. Messages, shared code, and invitation links were cleared.'
                : 'This meeting has ended. Messages, shared code, and invitation links were cleared automatically for privacy.'}
            </p>

            <dl className="mt-6 grid grid-cols-2 gap-4 pt-5 border-t border-[#17181D]/10 text-sm">
              <div>
                <dt className="text-xs text-[#7A7E8C]">Date</dt>
                <dd className="mt-0.5 font-medium text-[#17181D]">
                  {formatConductedDate(session.endedAt || session.scheduledAt)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[#7A7E8C]">Duration</dt>
                <dd className="mt-0.5 font-mono font-medium tabular-nums text-[#17181D]">
                  {session.durationMinutes} min
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[#7A7E8C]">Mentor</dt>
                <dd className="mt-1 flex items-center gap-2 font-medium text-[#17181D]">
                  <Avatar
                    name={session.mentor.name}
                    color={session.mentor.avatarColor}
                    style={session.mentor.avatarStyle}
                    size="xs"
                  />
                  <span className="truncate">{session.mentor.name}</span>
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[#7A7E8C]">Student</dt>
                <dd className="mt-1 flex items-center gap-2 font-medium text-[#17181D]">
                  {session.student ? (
                    <>
                      <Avatar
                        name={session.student.name}
                        color={session.student.avatarColor}
                        style={session.student.avatarStyle}
                        size="xs"
                      />
                      <span className="truncate">{session.student.name}</span>
                    </>
                  ) : (
                    <span className="text-[#7A7E8C]">No student joined</span>
                  )}
                </dd>
              </div>
            </dl>

            <button
              type="button"
              onClick={onExit}
              className="mt-7 w-full py-2.5 text-sm font-semibold bg-[#17181D] text-[#FAFAF7] rounded-xl hover:bg-[#3765F5] transition-colors cursor-pointer"
            >
              Return to Dashboard
            </button>
          </motion.div>
        </main>
      </div>
    );
  }

  const remotePresence = participants.find((p) => p.userId !== user?.id) ?? null;
  const remoteProfile = isMentor ? session.student : session.mentor;
  const remoteName =
    remotePresence?.name ?? remoteProfile?.name ?? (isMentor ? 'Student' : 'Mentor');
  const remoteColor =
    remotePresence?.avatarColor ??
    remoteProfile?.avatarColor ??
    (isMentor ? 'tangerine' : 'cobalt');
  const remoteStyle =
    remotePresence?.avatarStyle ?? remoteProfile?.avatarStyle ?? 'geometric';

  const remoteReportedAudio =
    remoteMediaState?.audioEnabled ?? remotePresence?.audioEnabled ?? false;
  const remoteReportedVideo =
    remoteMediaState?.videoEnabled ?? remotePresence?.videoEnabled ?? false;
  const remoteVideoOn =
    remoteReportedVideo && remoteTrackState.hasVideo && remoteTrackState.videoLive;

  const visibleMessages =
    chatTab === 'chat'
      ? messages
      : messages.filter((m) => m.type === 'system');

  const onlineCount = Math.max(participants.length, roomJoined ? 1 : 0);

  const connectionBadgeText =
    socketState === 'offline'
      ? 'Offline'
      : socketState === 'reconnecting'
        ? 'Reconnecting'
        : !roomJoined || syncState === 'connecting'
          ? 'Connecting'
          : syncState === 'error'
            ? 'Sync error'
            : 'Connected';

  const connectionBadgeTone =
    connectionBadgeText === 'Connected'
      ? 'bg-[#EBF9C8] border-[#B9E84B] text-[#17181D]'
      : connectionBadgeText === 'Connecting' ||
          connectionBadgeText === 'Reconnecting'
        ? 'bg-[#FFF5CC] border-[#FFD447] text-[#17181D]'
        : 'bg-[#FFF2EE] border-[#FF7139]/60 text-[#8F2E26]';

  const callStatusLabel = !remotePresence
    ? `Waiting for ${isMentor ? 'student' : 'mentor'}`
    : callState === 'connected'
      ? 'Call connected'
      : callState === 'connecting'
        ? 'Connecting call...'
        : callState === 'reconnecting'
          ? 'Reconnecting call...'
          : callState === 'failed'
            ? 'Connection failed'
            : 'Ready to connect';

  const micIsLive =
    hasAudioTrack && audioEnabled && localAudioReadyState === 'live';
  const micStatusLabel = !hasAudioTrack || localAudioReadyState === 'ended'
    ? localAudioReadyState === 'ended'
      ? 'Mic disconnected'
      : 'No mic'
    : !audioEnabled
      ? 'Mic muted'
      : callState === 'connected'
        ? 'Mic live'
        : callState === 'connecting' || callState === 'reconnecting'
          ? 'Mic connecting'
          : 'Mic ready';

  return (
    <div className="min-h-screen lg:h-screen bg-[#FAFAF7] flex flex-col text-[#17181D] lg:overflow-hidden">
      {/* Dedicated always-mounted remote audio element so audio plays even when camera is off or tab switched */}
      <audio
        ref={remoteAudioRef}
        autoPlay
        playsInline
        className="sr-only"
        aria-hidden="true"
      />

      {/* Top Bar */}
      <header className="h-14 bg-white border-b border-[#17181D]/10 flex items-center justify-between pl-4 md:pl-6 shrink-0">
        <div className="flex items-center gap-5 min-w-0">
          <button
            type="button"
            onClick={onExit}
            className="cursor-pointer whitespace-nowrap shrink-0"
          >
            <PairwiseLogo size="sm" />
          </button>
          <nav className="hidden md:flex items-center gap-5 text-xs font-semibold text-[#5F6372]">
            <button
              type="button"
              onClick={onExit}
              className="inline-flex items-center gap-1 hover:text-[#17181D] cursor-pointer whitespace-nowrap transition-colors"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Sessions
            </button>
            <span className="text-[#17181D] border-b-2 border-[#FF7139] py-4 whitespace-nowrap">
              Live Session
            </span>
          </nav>
        </div>

        {/* Deep Black Right Status Strip */}
        <div className="h-full bg-[#17181D] text-[#FAFAF7] pl-4 md:pl-5 pr-3 md:pr-5 flex items-center gap-3 md:gap-4 shrink-0">
          <span className="inline-flex items-center gap-2 text-xs font-mono tabular-nums text-[#FAFAF7] whitespace-nowrap">
            <span
              className={`h-2 w-2 rounded-full ${
                session.status === 'live'
                  ? 'bg-[#B9E84B]'
                  : session.status === 'waiting'
                    ? 'bg-[#FFD447]'
                    : 'bg-[#7A7E8C]'
              }`}
            />
            {getStatusLabel(session.status)} · {formatDurationTimer(elapsedSeconds)}
          </span>

          {isMentor && (
            <button
              type="button"
              disabled={busyAction}
              onClick={handleEndSession}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-[#FF7139]/70 text-[#FF7139] hover:bg-[#FF7139] hover:text-[#17181D] transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
            >
              <Square className="h-3 w-3 fill-current" />
              End Session
            </button>
          )}
        </div>
      </header>

      {/* Session Title & Participants Strip */}
      <div className="px-4 md:px-6 py-2.5 border-b border-[#17181D]/10 bg-[#FAFAF7] flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="min-w-0">
          <h1 className="font-display text-lg md:text-xl font-bold leading-tight text-[#17181D] truncate">
            {session.title}
          </h1>
          <p className="text-xs text-[#5F6372] mt-0.5 truncate max-w-xl">
            {session.description ||
              'Private 1-on-1 workspace — cleared when the meeting ends.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3.5 shrink-0">
          <div className="flex items-center gap-2">
            <Avatar
              name={session.mentor.name}
              color={session.mentor.avatarColor}
              style={session.mentor.avatarStyle}
              size="sm"
            />
            <div className="leading-tight">
              <p className="text-xs font-semibold text-[#17181D]">
                {session.mentor.name}
              </p>
              <p className="text-[11px] font-semibold text-[#E2541C]">Mentor</p>
            </div>
          </div>

          <div className="hidden sm:block h-6 w-px bg-[#17181D]/12" />

          <div className="flex items-center gap-2">
            {session.student ? (
              <>
                <Avatar
                  name={session.student.name}
                  color={session.student.avatarColor}
                  style={session.student.avatarStyle}
                  size="sm"
                />
                <div className="leading-tight">
                  <p className="text-xs font-semibold text-[#17181D]">
                    {session.student.name}
                  </p>
                  <p className="text-[11px] font-semibold text-[#3765F5]">Student</p>
                </div>
              </>
            ) : (
              <span className="text-xs text-[#7A7E8C]">Awaiting student</span>
            )}
          </div>

          <div
            className={`px-3 py-1.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap ${connectionBadgeTone}`}
          >
            {connectionBadgeText === 'Offline' ? (
              <WifiOff className="h-3.5 w-3.5" />
            ) : (
              <Wifi className="h-3.5 w-3.5" />
            )}
            <span>
              {connectionBadgeText}
              {roomJoined && (
                <>
                  {' '}
                  · <span className="tabular-nums">{onlineCount}</span> online
                </>
              )}
            </span>
          </div>
        </div>
      </div>

      {/* Responsive Mobile/Tablet Pane Switcher */}
      <div className="lg:hidden px-4 pt-3 pb-1 flex items-center gap-2 bg-[#FAFAF7] shrink-0">
        {(
          [
            { id: 'code', label: 'Code', icon: Code2 },
            { id: 'video', label: 'Video', icon: Video },
            { id: 'chat', label: 'Chat', icon: MessageSquare },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = mobilePane === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setMobilePane(tab.id)}
              className={`relative flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl transition-colors cursor-pointer ${
                active ? 'text-white' : 'bg-white text-[#5F6372] border border-[#17181D]/12'
              }`}
            >
              {active && (
                <motion.span
                  layoutId="ws-mobile-tab"
                  transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                  className="absolute inset-0 rounded-xl bg-[#17181D]"
                />
              )}
              <Icon className="h-3.5 w-3.5 relative z-10" />
              <span className="relative z-10">{tab.label}</span>
              {tab.id === 'chat' && messages.length > 0 && !active && (
                <span className="relative z-10 font-mono text-[10px] text-[#FF7139]">
                  {messages.length}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Main Split Workspace — Zero Overlap on Desktop */}
      <main className="flex-1 min-h-0 p-3 md:p-4 grid grid-cols-1 lg:grid-cols-12 gap-3.5">
        {/* Left Code Editor */}
        <div
          className={`lg:col-span-8 min-w-0 min-h-[420px] lg:min-h-0 flex-col ${
            mobilePane === 'code' ? 'flex' : 'hidden lg:flex'
          }`}
        >
          <ErrorBoundary
            compact
            title="Editor encountered an issue"
            description="Your video, audio, and chat remain connected. Reload the editor to resume coding."
          >
            <CollaborativeEditor
              socket={socket}
              roomJoined={roomJoined}
              publicId={publicId}
              documents={documents}
              activeFilename={activeFilename}
              onSelectFile={setActiveFilename}
              onCreateFile={handleCreateFile}
              onLanguageChange={handleLanguageChange}
              onAuthoritativePermission={handleAuthoritativePermission}
              userId={user?.id ?? 0}
              userName={user?.name ?? 'You'}
              userRole={user?.role ?? 'student'}
              sessionStatus={session.status}
              sharedCodingEnabled={sharedCodingEnabled}
              syncState={syncState}
              onSyncStateChange={setSyncState}
              executions={executions}
              activeRuns={activeRuns}
              onRunCode={handleRunCode}
              onClearOutput={handleClearOutput}
            />
          </ErrorBoundary>
        </div>

        {/* Right Side-by-Side Video + Sticky-Bottom Chat Column */}
        <div
          className={`lg:col-span-4 min-w-0 min-h-0 flex-col gap-3 ${
            mobilePane === 'code' ? 'hidden lg:flex' : 'flex'
          }`}
        >
          {/* Side-by-side Video Tiles — always mounted so camera streams stay live on tab switch */}
          <div
            className={`grid-cols-2 gap-2.5 shrink-0 ${
              mobilePane === 'video' ? 'grid' : 'hidden lg:grid'
            }`}
          >
            {/* Local User Tile */}
            <div className="relative aspect-[4/3] rounded-xl overflow-hidden bg-[#17181D] border border-[#17181D]/15">
              <video
                ref={localVideoRef}
                autoPlay
                playsInline
                muted
                className={`w-full h-full object-cover ${
                  hasVideoTrack && videoEnabled ? 'opacity-100' : 'opacity-0'
                }`}
              />
              {(!hasVideoTrack || !videoEnabled) && (
                <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#22242C] text-[#FAFAF7] px-2 text-center">
                  <Avatar
                    name={user?.name ?? 'You'}
                    color={user?.avatarColor ?? 'cobalt'}
                    style={user?.avatarStyle ?? 'geometric'}
                    size="md"
                  />
                  <span className="mt-1.5 text-[10px] text-[#B7BCCF]">
                    {!hasVideoTrack
                      ? session.status === 'live'
                        ? 'Camera unavailable'
                        : 'Ready when live'
                      : 'Camera off'}
                  </span>
                </div>
              )}
              <div className="absolute inset-x-0 bottom-0 h-9 bg-gradient-to-t from-[#101116]/90 to-transparent px-2 pb-1.5 flex items-end justify-between gap-1 text-[10px] text-white">
                <span className="truncate font-semibold">You</span>
                <div className="flex items-center gap-1 shrink-0">
                  {micIsLive && (
                    <span
                      aria-hidden="true"
                      className="inline-flex items-end gap-[2px] h-3.5 px-1 rounded bg-[#17181D]/70"
                      title={`Mic level: ${Math.round(localMicLevel * 100)}%`}
                    >
                      {[0.25, 0.55, 0.85].map((thresh, i) => (
                        <span
                          key={i}
                          className={`w-[2px] rounded-full transition-all duration-75 ${
                            localMicLevel >= thresh ? 'bg-[#B9E84B]' : 'bg-white/25'
                          }`}
                          style={{ height: `${5 + i * 3}px` }}
                        />
                      ))}
                    </span>
                  )}
                  <span className="inline-flex items-center justify-center h-5 w-5 rounded-md bg-[#17181D]/80 shrink-0">
                    {micIsLive ? (
                      <Mic className="h-3 w-3 text-[#B9E84B]" />
                    ) : (
                      <MicOff className="h-3 w-3 text-[#FF7139]" />
                    )}
                  </span>
                </div>
              </div>
            </div>

            {/* Remote Peer Tile */}
            <div className="relative aspect-[4/3] rounded-xl overflow-hidden bg-[#17181D] border border-[#17181D]/15">
              <video
                ref={remoteVideoRef}
                autoPlay
                playsInline
                muted
                className={`w-full h-full object-cover ${
                  remoteVideoOn ? 'opacity-100' : 'opacity-0'
                }`}
              />
              {!remoteVideoOn && (
                <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#1D1F27] text-[#FAFAF7] px-2 text-center">
                  <Avatar
                    name={remoteName}
                    color={remoteColor}
                    style={remoteStyle}
                    size="md"
                  />
                  <span className="mt-1.5 text-[10px] text-[#B7BCCF] leading-tight">
                    {!remotePresence
                      ? `Waiting for ${isMentor ? 'student' : 'mentor'}`
                      : !remoteReportedVideo
                        ? 'Camera off'
                        : callState === 'connecting'
                          ? 'Connecting video...'
                          : callState === 'failed'
                            ? 'Connection failed'
                            : callState === 'reconnecting'
                              ? 'Reconnecting...'
                              : 'Audio only'}
                  </span>
                </div>
              )}
              <div className="absolute inset-x-0 bottom-0 h-9 bg-gradient-to-t from-[#101116]/90 to-transparent px-2 pb-1.5 flex items-end justify-between gap-1 text-[10px] text-white">
                <span className="truncate font-semibold">{remoteName}</span>
                <span className="inline-flex items-center justify-center h-5 w-5 rounded-md bg-[#17181D]/80 shrink-0">
                  {remotePresence ? (
                    remoteReportedAudio ? (
                      <Mic className="h-3 w-3 text-[#B9E84B]" />
                    ) : (
                      <MicOff className="h-3 w-3 text-[#FF7139]" />
                    )
                  ) : (
                    <MicOff className="h-3 w-3 text-[#7A7E8C]" />
                  )}
                </span>
              </div>
            </div>
          </div>

          {autoplayBlocked && (
            <button
              type="button"
              onClick={handleEnableRemoteAudio}
              className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold bg-[#FFD447] text-[#17181D] rounded-xl hover:bg-[#f5c833] transition-colors shrink-0 cursor-pointer"
            >
              <Volume2 className="h-3.5 w-3.5" />
              Click to enable incoming audio
            </button>
          )}

          {callState === 'failed' && remotePresence && (
            <div className="text-[11px] text-[#8F2E26] bg-[#FFF2EE] border border-[#FF7139]/40 rounded-xl px-3 py-2 flex items-center justify-between gap-2 shrink-0">
              <span>Could not connect audio &amp; video.</span>
              <button
                type="button"
                onClick={() => void rtcRef.current?.retryConnection()}
                className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-semibold bg-[#FF7139] text-white rounded-lg hover:bg-[#E2541C] cursor-pointer shrink-0"
              >
                <RotateCcw className="h-3 w-3" />
                Retry
              </button>
            </div>
          )}

          {mediaError && (
            <p className="text-[11px] text-[#8F2E26] bg-[#FFF2EE] border border-[#FF7139]/40 rounded-xl px-3 py-2 shrink-0">
              {mediaError}
            </p>
          )}

          {/* Chat & Activity Panel — fills remaining height without overflowing */}
          <div
            className={`flex-1 min-h-[260px] lg:min-h-0 bg-white border border-[#17181D]/12 rounded-2xl flex-col overflow-hidden ${
              mobilePane === 'chat' ? 'flex' : 'hidden lg:flex'
            }`}
          >
            <div className="h-10 border-b border-[#17181D]/10 px-2 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-1">
                {(
                  [
                    { id: 'chat', label: 'Chat', icon: MessageSquare },
                    { id: 'activity', label: 'Activity', icon: Activity },
                  ] as const
                ).map((t) => {
                  const Icon = t.icon;
                  const active = chatTab === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setChatTab(t.id)}
                      className={`relative inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                        active ? 'text-[#17181D]' : 'text-[#5F6372] hover:text-[#17181D]'
                      }`}
                    >
                      {active && (
                        <motion.span
                          layoutId="ws-chat-tab"
                          transition={{ type: 'spring', stiffness: 450, damping: 35 }}
                          className="absolute inset-0 rounded-lg bg-[#FFD447]/45"
                        />
                      )}
                      <Icon className="h-3.5 w-3.5 relative z-10 text-[#17181D]" />
                      <span className="relative z-10">{t.label}</span>
                    </button>
                  );
                })}
              </div>
              <span className="hidden sm:inline-flex items-center gap-1 text-[10px] font-medium text-[#5F6372] pr-1.5">
                <ShieldCheck className="h-3 w-3 text-[#3765F5]" />
                Cleared on end
              </span>
            </div>

            <div
              ref={chatScrollRef}
              className="flex-1 overflow-y-auto p-3 space-y-2.5 pairwise-scroll"
            >
              {visibleMessages.length === 0 ? (
                <div className="py-6 text-center">
                  <p className="text-xs font-semibold text-[#17181D]">
                    {chatTab === 'chat'
                      ? 'Start the conversation'
                      : 'No activity yet'}
                  </p>
                  <p className="text-[11px] text-[#7A7E8C] mt-1">
                    {chatTab === 'chat'
                      ? 'Messages clear automatically when the meeting ends.'
                      : 'Joins, language changes, and editor updates appear here.'}
                  </p>
                </div>
              ) : (
                <AnimatePresence initial={false}>
                  {visibleMessages.map((m) =>
                    m.type === 'system' ? (
                      <motion.div
                        key={m.id}
                        initial={{ opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.18 }}
                        className="flex items-center justify-between gap-2 text-[11px] text-[#5F6372] py-1 border-b border-[#17181D]/6 last:border-0"
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <span className="h-1.5 w-1.5 rounded-full bg-[#B9E84B] shrink-0" />
                          {m.content}
                        </span>
                        <span className="tabular-nums shrink-0 text-[#7A7E8C]">
                          {formatTimeShort(m.createdAt)}
                        </span>
                      </motion.div>
                    ) : (
                      <motion.div
                        key={m.id}
                        initial={{ opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.2 }}
                        className="flex items-start gap-2.5"
                      >
                        <Avatar
                          name={m.senderName ?? 'User'}
                          color={
                            m.senderAvatarColor ??
                            (m.senderRole === 'mentor' ? 'cobalt' : 'tangerine')
                          }
                          style={m.senderAvatarStyle ?? 'geometric'}
                          size="xs"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-baseline gap-1.5 flex-wrap">
                            <span className="text-xs font-semibold text-[#17181D] truncate">
                              {m.senderName}
                            </span>
                            {m.senderRole && (
                              <span
                                className={`text-[10px] font-semibold ${
                                  m.senderRole === 'mentor'
                                    ? 'text-[#E2541C]'
                                    : 'text-[#3765F5]'
                                }`}
                              >
                                {m.senderRole === 'mentor' ? 'Mentor' : 'Student'}
                              </span>
                            )}
                            <span className="text-[10px] text-[#7A7E8C] tabular-nums shrink-0">
                              {formatTimeShort(m.createdAt)}
                            </span>
                          </div>
                          <p className="text-xs text-[#2B2D36] leading-relaxed break-words mt-0.5">
                            {m.content}
                          </p>
                        </div>
                      </motion.div>
                    ),
                  )}
                </AnimatePresence>
              )}
            </div>

            {chatError && (
              <div className="px-3 py-1.5 text-[11px] text-[#8F2E26] bg-[#FFF2EE] border-t border-[#FF7139]/30 shrink-0">
                {chatError}
              </div>
            )}

            <form
              onSubmit={handleSendMessage}
              className="p-2.5 border-t border-[#17181D]/10 flex items-center gap-2 shrink-0 bg-white"
            >
              <input
                type="text"
                value={draftMessage}
                onChange={(e) => {
                  setDraftMessage(e.target.value);
                  if (chatError) setChatError(null);
                }}
                placeholder={
                  roomJoined
                    ? 'Type a message...'
                    : 'Connecting to chat...'
                }
                className="flex-1 px-3 py-2 text-xs bg-[#FAFAF7] border border-[#17181D]/12 rounded-xl focus:outline-none focus:border-[#3765F5] focus:ring-2 focus:ring-[#3765F5]/15 transition-shadow"
              />
              <button
                type="submit"
                disabled={sendingMsg || !draftMessage.trim() || !roomJoined}
                aria-label="Send message"
                className="p-2 bg-[#FF7139] text-white rounded-xl hover:bg-[#E2541C] disabled:opacity-40 transition-colors cursor-pointer shrink-0"
              >
                <Send className="h-3.5 w-3.5" />
              </button>
            </form>
          </div>
        </div>
      </main>

      {/* Bottom Control Bar */}
      <footer className="h-14 bg-white border-t border-[#17181D]/10 px-4 md:px-6 flex items-center justify-between gap-3 shrink-0 overflow-x-auto">
        <div className="flex items-center gap-4 text-xs text-[#5F6372] shrink-0">
          <span className="inline-flex items-center gap-1.5 font-mono tabular-nums font-semibold text-[#17181D]">
            <Clock className="h-3.5 w-3.5 text-[#3765F5]" />
            {formatDurationTimer(elapsedSeconds)}
          </span>
          <span className="hidden sm:inline-flex items-center gap-1.5 whitespace-nowrap">
            <span
              className={`h-2 w-2 rounded-full ${
                callState === 'connected'
                  ? 'bg-[#B9E84B]'
                  : callState === 'failed'
                    ? 'bg-[#FF7139]'
                    : callState === 'connecting' || callState === 'reconnecting'
                      ? 'bg-[#FFD447]'
                      : 'bg-[#C4C7D2]'
              }`}
            />
            {callStatusLabel}
          </span>
          {isMentor && (
            <button
              type="button"
              onClick={handleCopyInviteLink}
              className="hidden sm:inline-flex items-center gap-1.5 text-xs font-semibold text-[#3765F5] hover:underline cursor-pointer"
            >
              {copiedInvite ? (
                <Check className="h-3.5 w-3.5" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              {copiedInvite ? 'Copied Link' : 'Copy Invite Link'}
            </button>
          )}
        </div>

        {/* Center Audio, Video & Mentor Controls */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void handleToggleAudio()}
            aria-label={
              !hasAudioTrack
                ? 'Enable microphone'
                : audioEnabled
                  ? 'Mute microphone'
                  : 'Unmute microphone'
            }
            title={
              !hasAudioTrack
                ? 'Retry microphone access'
                : audioEnabled
                  ? 'Mute mic'
                  : 'Unmute mic'
            }
            className={`p-2 rounded-xl border transition-colors cursor-pointer ${
              !hasAudioTrack
                ? 'bg-[#F2F0E8] border-[#17181D]/15 text-[#5F6372] hover:bg-[#FFD447]/35'
                : audioEnabled
                  ? 'bg-[#FAFAF7] border-[#17181D]/15 text-[#17181D] hover:bg-[#B9E84B]/45'
                  : 'bg-[#FFF2EE] border-[#FF7139]/60 text-[#E2541C]'
            }`}
          >
            {micIsLive ? (
              <Mic className="h-4 w-4" />
            ) : (
              <MicOff className="h-4 w-4" />
            )}
          </button>

          <span
            className="hidden md:inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-[#F4F3EE] text-[11px] font-medium text-[#17181D] whitespace-nowrap"
            title={`Microphone track: ${localAudioReadyState} · Call: ${callState}`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                micIsLive && callState === 'connected'
                  ? 'bg-[#6DB400]'
                  : micIsLive
                    ? 'bg-[#E2B000]'
                    : 'bg-[#FF7139]'
              }`}
            />
            {micStatusLabel}
          </span>

          <button
            type="button"
            onClick={() => void handleToggleVideo()}
            aria-label={
              !hasVideoTrack
                ? 'Enable camera'
                : videoEnabled
                  ? 'Turn off camera'
                  : 'Turn on camera'
            }
            title={
              !hasVideoTrack
                ? 'Retry camera access'
                : videoEnabled
                  ? 'Turn off camera'
                  : 'Turn on camera'
            }
            className={`p-2 rounded-xl border transition-colors cursor-pointer ${
              !hasVideoTrack
                ? 'bg-[#F2F0E8] border-[#17181D]/15 text-[#5F6372] hover:bg-[#FFD447]/35'
                : videoEnabled
                  ? 'bg-[#FAFAF7] border-[#17181D]/15 text-[#17181D] hover:bg-[#B9E84B]/45'
                  : 'bg-[#FFF2EE] border-[#FF7139]/60 text-[#E2541C]'
            }`}
          >
            {videoEnabled && hasVideoTrack ? (
              <Video className="h-4 w-4" />
            ) : (
              <VideoOff className="h-4 w-4" />
            )}
          </button>

          <div className="h-5 w-px bg-[#17181D]/12 mx-1" />

          {isMentor ? (
            session.status === 'scheduled' || session.status === 'waiting' ? (
              <button
                type="button"
                disabled={busyAction}
                onClick={handleStartSession}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-[#3765F5] text-white rounded-xl hover:bg-[#2850D6] whitespace-nowrap transition-colors cursor-pointer disabled:opacity-60"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                Start Meeting
              </button>
            ) : (
              <button
                type="button"
                disabled={busyAction}
                onClick={handleToggleSharedCoding}
                className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-xl border whitespace-nowrap transition-colors cursor-pointer disabled:opacity-60 ${
                  sharedCodingEnabled
                    ? 'bg-[#FFD447] border-[#E0B72E] text-[#17181D] hover:bg-[#f5c833]'
                    : 'bg-white border-[#17181D]/20 text-[#17181D] hover:border-[#3765F5] hover:text-[#3765F5]'
                }`}
              >
                <Code2 className="h-3.5 w-3.5" />
                {sharedCodingEnabled
                  ? 'Disable Shared Coding'
                  : 'Enable Shared Coding'}
              </button>
            )
          ) : (
            <span className="text-xs font-medium text-[#5F6372] px-2 whitespace-nowrap">
              {session.status === 'live'
                ? sharedCodingEnabled
                  ? 'Editing unlocked'
                  : 'Mentor-controlled view'
                : 'Waiting for your mentor to start'}
            </span>
          )}
        </div>

        {/* Exit Control */}
        <button
          type="button"
          onClick={onExit}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-[#FF7139] text-white rounded-xl hover:bg-[#E2541C] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <LogOut className="h-3.5 w-3.5" />
          Leave Session
        </button>
      </footer>
    </div>
  );
}
