import type { Socket } from 'socket.io-client';

export type CallConnectionState =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'failed'
  | 'disconnected';

export interface MediaAcquireResult {
  stream: MediaStream | null;
  hasAudio: boolean;
  hasVideo: boolean;
  warning: string | null;
}

export interface RemoteTrackState {
  hasAudio: boolean;
  hasVideo: boolean;
  audioLive: boolean;
  videoLive: boolean;
}

interface WebRTCCallbacks {
  onRemoteVideoStream: (stream: MediaStream | null) => void;
  onRemoteAudioStream: (stream: MediaStream | null) => void;
  onRemoteTrackState: (state: RemoteTrackState) => void;
  onConnectionStateChange: (state: CallConnectionState) => void;
  onError: (message: string | null) => void;
  onLocalTrackEnded?: (kind: 'audio' | 'video') => void;
}

const isDev = Boolean(import.meta.env?.DEV);

function logCallDiag(event: string, detail?: Record<string, unknown>) {
  if (!isDev) return;
  console.debug(`[pairwise:call] ${event}`, detail ?? {});
}

export class PeerCallManager {
  private pc: RTCPeerConnection | null = null;
  private socket: Socket;
  private publicId: string;
  private isMentor: boolean;
  private localStream: MediaStream | null = null;
  private remoteAudioTracks = new Map<string, MediaStreamTrack>();
  private remoteVideoTracks = new Map<string, MediaStreamTrack>();
  // Persistent remote MediaStream instances prevent srcObject reassignment glitches on mute/unmute
  private remoteAudioStream = new MediaStream();
  private remoteVideoStream = new MediaStream();
  private iceServers: RTCIceServer[] = [
    { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
  ];
  private callbacks: WebRTCCallbacks;
  private pendingCandidates: RTCIceCandidateInit[] = [];
  private disposed = false;

  // Perfect negotiation state (mentor = impolite, student = polite)
  private makingOffer = false;
  private ignoreOffer = false;
  private isSettingRemoteAnswerPending = false;
  private peerPresent = false;
  private iceRestartAttempted = false;
  private mediaAcquiring = false;

  constructor(
    socket: Socket,
    publicId: string,
    isMentor: boolean,
    callbacks: WebRTCCallbacks,
  ) {
    this.socket = socket;
    this.publicId = publicId;
    this.isMentor = isMentor;
    this.callbacks = callbacks;
  }

  public setIceServers(servers: RTCIceServer[]) {
    if (Array.isArray(servers) && servers.length > 0) {
      this.iceServers = servers;
    }
  }

  public setPeerPresent(present: boolean) {
    this.peerPresent = present;
  }

  public getLocalStream(): MediaStream | null {
    return this.localStream;
  }

  public hasActiveAudioTrack(): boolean {
    return (
      this.localStream?.getAudioTracks().some((t) => t.readyState === 'live') ??
      false
    );
  }

  public hasActiveVideoTrack(): boolean {
    return (
      this.localStream?.getVideoTracks().some((t) => t.readyState === 'live') ??
      false
    );
  }

  public getLocalAudioTrackState(): {
    hasTrack: boolean;
    enabled: boolean;
    muted: boolean;
    readyState: MediaStreamTrackState | 'none';
  } {
    const track = this.localStream?.getAudioTracks()[0];
    if (!track) {
      return { hasTrack: false, enabled: false, muted: true, readyState: 'none' };
    }
    return {
      hasTrack: track.readyState === 'live',
      enabled: track.enabled,
      muted: track.muted,
      readyState: track.readyState,
    };
  }

  private bindLocalTrackLifecycle(track: MediaStreamTrack) {
    track.onended = () => {
      if (this.disposed) return;
      logCallDiag('local_track_ended', { kind: track.kind });
      this.callbacks.onLocalTrackEnded?.(
        track.kind === 'audio' ? 'audio' : 'video',
      );
    };
  }

  public async acquireLocalMedia(
    audio = true,
    video = true,
  ): Promise<MediaAcquireResult> {
    if (this.mediaAcquiring) {
      return {
        stream: this.localStream,
        hasAudio: this.hasActiveAudioTrack(),
        hasVideo: this.hasActiveVideoTrack(),
        warning: null,
      };
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      const msg =
        'Camera and microphone are unavailable in this browser. You can still use chat and the code editor.';
      this.callbacks.onError(msg);
      return { stream: null, hasAudio: false, hasVideo: false, warning: msg };
    }

    this.mediaAcquiring = true;
    try {
      // Stop any ended tracks before re-acquiring
      if (this.localStream) {
        const hasLive = this.localStream
          .getTracks()
          .some((t) => t.readyState === 'live');
        if (hasLive) {
          this.syncLocalTracksToPeer(this.localStream);
          return {
            stream: this.localStream,
            hasAudio: this.hasActiveAudioTrack(),
            hasVideo: this.hasActiveVideoTrack(),
            warning: null,
          };
        }
      }

      // Attempt audio + video together
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: audio
            ? {
                echoCancellation: true,
                noiseSuppression: true,
                autoGainControl: true,
              }
            : false,
          video: video
            ? {
                width: { ideal: 640 },
                height: { ideal: 480 },
                facingMode: 'user',
              }
            : false,
        });
        if (this.disposed) {
          stream.getTracks().forEach((t) => t.stop());
          return { stream: null, hasAudio: false, hasVideo: false, warning: null };
        }
        this.setLocalStream(stream);
        this.callbacks.onError(null);
        return {
          stream,
          hasAudio: stream.getAudioTracks().some((t) => t.readyState === 'live'),
          hasVideo: stream.getVideoTracks().some((t) => t.readyState === 'live'),
          warning: null,
        };
      } catch (primaryErr) {
        const errName = primaryErr instanceof DOMException ? primaryErr.name : '';
        logCallDiag('primary_getUserMedia_failed', { errName });

        // Fallback: audio only
        if (audio) {
          try {
            const audioStream = await navigator.mediaDevices.getUserMedia({
              audio: {
                echoCancellation: true,
                noiseSuppression: true,
                autoGainControl: true,
              },
              video: false,
            });
            if (this.disposed) {
              audioStream.getTracks().forEach((t) => t.stop());
              return { stream: null, hasAudio: false, hasVideo: false, warning: null };
            }
            this.setLocalStream(audioStream);
            const warning =
              errName === 'NotAllowedError'
                ? 'Camera permission denied. Joined with microphone only.'
                : 'Camera unavailable on this device. Joined with microphone only.';
            this.callbacks.onError(warning);
            return {
              stream: audioStream,
              hasAudio: true,
              hasVideo: false,
              warning,
            };
          } catch {
            // Continue to video-only fallback
          }
        }

        // Fallback: video only
        if (video) {
          try {
            const videoStream = await navigator.mediaDevices.getUserMedia({
              audio: false,
              video: {
                width: { ideal: 640 },
                height: { ideal: 480 },
                facingMode: 'user',
              },
            });
            if (this.disposed) {
              videoStream.getTracks().forEach((t) => t.stop());
              return { stream: null, hasAudio: false, hasVideo: false, warning: null };
            }
            this.setLocalStream(videoStream);
            const warning =
              errName === 'NotAllowedError'
                ? 'Microphone permission denied. Joined with camera only.'
                : 'Microphone unavailable on this device. Joined with camera only.';
            this.callbacks.onError(warning);
            return {
              stream: videoStream,
              hasAudio: false,
              hasVideo: true,
              warning,
            };
          } catch {
            // Neither device is available
          }
        }

        const finalMsg =
          errName === 'NotAllowedError'
            ? 'Camera and microphone access was blocked. Allow permissions in your browser settings, then click the mic or camera icon to retry.'
            : errName === 'NotReadableError'
              ? 'Your camera or microphone is currently in use by another app.'
              : 'No camera or microphone detected on this device. Chat and code still work.';
        this.callbacks.onError(finalMsg);
        return { stream: null, hasAudio: false, hasVideo: false, warning: finalMsg };
      }
    } finally {
      this.mediaAcquiring = false;
    }
  }

  public async enableAudioOnDemand(): Promise<{
    ok: boolean;
    stream: MediaStream | null;
    error: string | null;
  }> {
    if (this.hasActiveAudioTrack()) {
      this.toggleAudio(true);
      return { ok: true, stream: this.localStream, error: null };
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      return {
        ok: false,
        stream: this.localStream,
        error: 'Microphone is unavailable in this browser.',
      };
    }
    try {
      const audioStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });
      if (this.disposed) {
        audioStream.getTracks().forEach((t) => t.stop());
        return { ok: false, stream: null, error: null };
      }
      const track = audioStream.getAudioTracks()[0];
      if (!track) {
        return { ok: false, stream: this.localStream, error: 'No microphone found.' };
      }
      this.bindLocalTrackLifecycle(track);
      if (this.localStream) {
        for (const old of this.localStream.getAudioTracks()) {
          if (old.id !== track.id && old.readyState === 'ended') {
            this.localStream.removeTrack(old);
          }
        }
        this.localStream.addTrack(track);
      } else {
        this.localStream = new MediaStream([track]);
      }
      const needsNegotiation = this.syncLocalTracksToPeer(this.localStream);
      if (needsNegotiation && this.peerPresent) {
        await this.createOffer(false);
      }
      this.callbacks.onError(null);
      return { ok: true, stream: this.localStream, error: null };
    } catch (err) {
      const errName = err instanceof DOMException ? err.name : '';
      const msg =
        errName === 'NotAllowedError'
          ? 'Microphone permission denied. Allow mic access in your browser settings.'
          : 'Could not access your microphone.';
      this.callbacks.onError(msg);
      return { ok: false, stream: this.localStream, error: msg };
    }
  }

  public async enableVideoOnDemand(): Promise<{
    ok: boolean;
    stream: MediaStream | null;
    error: string | null;
  }> {
    if (this.hasActiveVideoTrack()) {
      this.toggleVideo(true);
      return { ok: true, stream: this.localStream, error: null };
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      return {
        ok: false,
        stream: this.localStream,
        error: 'Camera is unavailable in this browser.',
      };
    }
    try {
      const videoStream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          width: { ideal: 640 },
          height: { ideal: 480 },
          facingMode: 'user',
        },
      });
      if (this.disposed) {
        videoStream.getTracks().forEach((t) => t.stop());
        return { ok: false, stream: null, error: null };
      }
      const track = videoStream.getVideoTracks()[0];
      if (!track) {
        return { ok: false, stream: this.localStream, error: 'No camera found.' };
      }
      this.bindLocalTrackLifecycle(track);
      if (this.localStream) {
        for (const old of this.localStream.getVideoTracks()) {
          if (old.id !== track.id && old.readyState === 'ended') {
            this.localStream.removeTrack(old);
          }
        }
        this.localStream.addTrack(track);
      } else {
        this.localStream = new MediaStream([track]);
      }
      const needsNegotiation = this.syncLocalTracksToPeer(this.localStream);
      if (needsNegotiation && this.peerPresent) {
        await this.createOffer(false);
      }
      this.callbacks.onError(null);
      return { ok: true, stream: this.localStream, error: null };
    } catch (err) {
      const errName = err instanceof DOMException ? err.name : '';
      const msg =
        errName === 'NotAllowedError'
          ? 'Camera permission denied. Allow camera access in your browser settings.'
          : 'Could not access your camera.';
      this.callbacks.onError(msg);
      return { ok: false, stream: this.localStream, error: msg };
    }
  }

  public setLocalStream(stream: MediaStream | null) {
    this.localStream = stream;
    if (stream) {
      for (const track of stream.getTracks()) {
        this.bindLocalTrackLifecycle(track);
      }
      const needsNegotiation = this.syncLocalTracksToPeer(stream);
      if (needsNegotiation && this.peerPresent && this.pc) {
        void this.createOffer(false);
      }
    }
  }

  private syncLocalTracksToPeer(stream: MediaStream): boolean {
    if (!this.pc) return false;
    const transceivers = this.pc.getTransceivers();
    let needsRenegotiation = false;

    for (const track of stream.getTracks()) {
      if (track.readyState !== 'live') continue;
      const existing = transceivers.find(
        (t) =>
          t.sender.track?.kind === track.kind ||
          t.receiver.track?.kind === track.kind,
      );
      if (existing) {
        if (existing.sender.track !== track) {
          void existing.sender.replaceTrack(track).catch(() => undefined);
        }
        if (existing.direction === 'recvonly') {
          existing.direction = 'sendrecv';
          needsRenegotiation = true;
        } else if (existing.direction === 'inactive') {
          existing.direction = 'sendonly';
          needsRenegotiation = true;
        }
      } else {
        this.pc.addTrack(track, stream);
        needsRenegotiation = true;
      }
    }
    return needsRenegotiation;
  }

  public toggleAudio(enabled: boolean): boolean {
    const tracks =
      this.localStream?.getAudioTracks().filter((t) => t.readyState === 'live') ??
      [];
    if (tracks.length === 0) return false;
    for (const t of tracks) {
      t.enabled = enabled;
    }
    return true;
  }

  public toggleVideo(enabled: boolean): boolean {
    const tracks =
      this.localStream?.getVideoTracks().filter((t) => t.readyState === 'live') ??
      [];
    if (tracks.length === 0) return false;
    for (const t of tracks) {
      t.enabled = enabled;
    }
    return true;
  }

  private syncPersistentStream(
    target: MediaStream,
    liveTracks: MediaStreamTrack[],
  ) {
    const liveIds = new Set(liveTracks.map((t) => t.id));
    for (const existing of target.getTracks()) {
      if (existing.readyState === 'ended' || !liveIds.has(existing.id)) {
        target.removeTrack(existing);
      }
    }
    const existingIds = new Set(target.getTracks().map((t) => t.id));
    for (const t of liveTracks) {
      if (!existingIds.has(t.id)) {
        target.addTrack(t);
      }
    }
  }

  private emitRemoteStreams() {
    for (const [id, t] of this.remoteAudioTracks.entries()) {
      if (t.readyState === 'ended') this.remoteAudioTracks.delete(id);
    }
    for (const [id, t] of this.remoteVideoTracks.entries()) {
      if (t.readyState === 'ended') this.remoteVideoTracks.delete(id);
    }

    const audioTracks = Array.from(this.remoteAudioTracks.values());
    const videoTracks = Array.from(this.remoteVideoTracks.values());

    this.syncPersistentStream(this.remoteAudioStream, audioTracks);
    this.syncPersistentStream(this.remoteVideoStream, videoTracks);

    this.callbacks.onRemoteAudioStream(
      audioTracks.length > 0 ? this.remoteAudioStream : null,
    );
    this.callbacks.onRemoteVideoStream(
      videoTracks.length > 0 ? this.remoteVideoStream : null,
    );
    this.callbacks.onRemoteTrackState({
      hasAudio: audioTracks.length > 0,
      hasVideo: videoTracks.length > 0,
      audioLive: audioTracks.some((t) => t.enabled && t.readyState === 'live'),
      videoLive: videoTracks.some((t) => t.enabled && t.readyState === 'live'),
    });
  }

  private handleConnectionStateUpdate(pc: RTCPeerConnection) {
    if (this.disposed || this.pc !== pc) return;
    const connState = pc.connectionState;
    const iceState = pc.iceConnectionState;

    logCallDiag('state', { connState, iceState });

    if (
      connState === 'connected' ||
      iceState === 'connected' ||
      iceState === 'completed'
    ) {
      this.iceRestartAttempted = false;
      this.callbacks.onConnectionStateChange('connected');
      return;
    }

    if (connState === 'failed' || iceState === 'failed') {
      if (this.isMentor && !this.iceRestartAttempted && this.peerPresent) {
        this.iceRestartAttempted = true;
        this.callbacks.onConnectionStateChange('reconnecting');
        void this.createOffer(true);
      } else {
        this.callbacks.onConnectionStateChange('failed');
      }
      return;
    }

    if (connState === 'disconnected' || iceState === 'disconnected') {
      this.callbacks.onConnectionStateChange('reconnecting');
      return;
    }

    if (connState === 'connecting' || iceState === 'checking') {
      this.callbacks.onConnectionStateChange('connecting');
      return;
    }

    if (connState === 'closed' || iceState === 'closed') {
      this.callbacks.onConnectionStateChange('disconnected');
    }
  }

  private ensurePeerConnection(): RTCPeerConnection {
    if (this.pc) return this.pc;

    const pc = new RTCPeerConnection({ iceServers: this.iceServers });
    this.pc = pc;

    if (this.localStream) {
      for (const track of this.localStream.getTracks()) {
        if (track.readyState === 'live') {
          pc.addTrack(track, this.localStream);
        }
      }
    }

    pc.ontrack = (event) => {
      if (this.disposed || this.pc !== pc) return;
      const track = event.track;
      logCallDiag('ontrack', { kind: track.kind, muted: track.muted });

      const map =
        track.kind === 'audio' ? this.remoteAudioTracks : this.remoteVideoTracks;
      map.set(track.id, track);

      const notify = () => {
        if (this.disposed || this.pc !== pc) return;
        this.emitRemoteStreams();
      };
      track.onmute = notify;
      track.onunmute = notify;
      track.onended = () => {
        map.delete(track.id);
        notify();
      };

      this.emitRemoteStreams();
    };

    pc.onicecandidate = (event) => {
      if (event.candidate && this.socket.connected) {
        this.socket.emit('webrtc:ice-candidate', {
          publicId: this.publicId,
          candidate: event.candidate.toJSON(),
        });
      }
    };

    pc.onconnectionstatechange = () => this.handleConnectionStateUpdate(pc);
    pc.oniceconnectionstatechange = () => this.handleConnectionStateUpdate(pc);

    return pc;
  }

  public async createOffer(iceRestart = false): Promise<void> {
    if (this.disposed || !this.socket.connected) return;
    if (this.makingOffer) return;
    try {
      const pc = this.ensurePeerConnection();
      if (!iceRestart && pc.signalingState !== 'stable') return;

      // Ensure local live tracks are attached before creating offer
      if (this.localStream) {
        this.syncLocalTracksToPeer(this.localStream);
      }

      this.makingOffer = true;
      if (pc.connectionState !== 'connected') {
        this.callbacks.onConnectionStateChange('connecting');
      }

      const offer = await pc.createOffer({
        offerToReceiveAudio: true,
        offerToReceiveVideo: true,
        iceRestart,
      });

      if (this.disposed || this.pc !== pc) return;
      if (pc.signalingState !== 'stable' && !iceRestart) return;

      await pc.setLocalDescription(offer);
      logCallDiag('send_offer', { iceRestart });
      this.socket.emit('webrtc:offer', {
        publicId: this.publicId,
        sdp: pc.localDescription,
      });
    } catch (err) {
      logCallDiag('offer_failed', {
        err: err instanceof Error ? err.message : 'unknown',
      });
      this.callbacks.onError('Could not connect your video call right now.');
    } finally {
      this.makingOffer = false;
    }
  }

  public async handleOffer(sdp: RTCSessionDescriptionInit): Promise<void> {
    if (this.disposed || !sdp) return;
    try {
      const pc = this.ensurePeerConnection();
      const readyForOffer =
        !this.makingOffer &&
        (pc.signalingState === 'stable' || this.isSettingRemoteAnswerPending);
      const offerCollision = !readyForOffer;

      // Student is polite (rolls back); Mentor is impolite (ignores colliding offer)
      const isPolite = !this.isMentor;
      this.ignoreOffer = !isPolite && offerCollision;
      if (this.ignoreOffer) {
        logCallDiag('ignore_colliding_offer');
        return;
      }

      if (pc.connectionState !== 'connected') {
        this.callbacks.onConnectionStateChange('connecting');
      }
      if (offerCollision && pc.signalingState === 'have-local-offer') {
        await Promise.all([
          pc.setLocalDescription({ type: 'rollback' }),
          pc.setRemoteDescription(new RTCSessionDescription(sdp)),
        ]);
      } else {
        await pc.setRemoteDescription(new RTCSessionDescription(sdp));
      }

      if (this.localStream) {
        this.syncLocalTracksToPeer(this.localStream);
      }

      await this.flushCandidates(pc);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      logCallDiag('send_answer');
      this.socket.emit('webrtc:answer', {
        publicId: this.publicId,
        sdp: pc.localDescription,
      });
    } catch (err) {
      logCallDiag('handle_offer_failed', {
        err: err instanceof Error ? err.message : 'unknown',
      });
      this.callbacks.onError('Could not answer the incoming call.');
    }
  }

  public async handleAnswer(sdp: RTCSessionDescriptionInit): Promise<void> {
    if (!this.pc || this.disposed || !sdp) return;
    try {
      this.isSettingRemoteAnswerPending = true;
      await this.pc.setRemoteDescription(new RTCSessionDescription(sdp));
      await this.flushCandidates(this.pc);
      logCallDiag('received_answer');
    } catch (err) {
      logCallDiag('handle_answer_failed', {
        err: err instanceof Error ? err.message : 'unknown',
      });
    } finally {
      this.isSettingRemoteAnswerPending = false;
    }
  }

  public async handleIceCandidate(
    candidate: RTCIceCandidateInit,
  ): Promise<void> {
    if (this.disposed || !candidate) return;
    if (!this.pc || !this.pc.remoteDescription) {
      this.pendingCandidates.push(candidate);
      return;
    }
    try {
      await this.pc.addIceCandidate(new RTCIceCandidate(candidate));
    } catch {
      if (!this.ignoreOffer) {
        logCallDiag('add_ice_candidate_failed');
      }
    }
  }

  public async retryConnection(): Promise<void> {
    if (this.disposed || !this.peerPresent) return;
    this.iceRestartAttempted = false;
    this.callbacks.onError(null);
    if (this.isMentor) {
      await this.createOffer(true);
    } else {
      // Request renegotiation cleanly by resetting and letting mentor send offer
      this.resetPeer();
      this.socket.emit('webrtc:media-state', {
        publicId: this.publicId,
        audioEnabled: this.hasActiveAudioTrack()
          ? this.localStream?.getAudioTracks().some((t) => t.enabled) ?? false
          : false,
        videoEnabled: this.hasActiveVideoTrack()
          ? this.localStream?.getVideoTracks().some((t) => t.enabled) ?? false
          : false,
      });
    }
  }

  private async flushCandidates(pc: RTCPeerConnection) {
    const queued = this.pendingCandidates;
    this.pendingCandidates = [];
    for (const c of queued) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(c));
      } catch {
        // Ignore stale candidate during renegotiation
      }
    }
  }

  public resetPeer() {
    if (this.pc) {
      this.pc.ontrack = null;
      this.pc.onicecandidate = null;
      this.pc.onconnectionstatechange = null;
      this.pc.oniceconnectionstatechange = null;
      this.pc.close();
      this.pc = null;
    }
    this.remoteAudioTracks.clear();
    this.remoteVideoTracks.clear();
    this.syncPersistentStream(this.remoteAudioStream, []);
    this.syncPersistentStream(this.remoteVideoStream, []);
    this.pendingCandidates = [];
    this.makingOffer = false;
    this.ignoreOffer = false;
    this.isSettingRemoteAnswerPending = false;
    this.iceRestartAttempted = false;
    this.callbacks.onRemoteVideoStream(null);
    this.callbacks.onRemoteAudioStream(null);
    this.callbacks.onRemoteTrackState({
      hasAudio: false,
      hasVideo: false,
      audioLive: false,
      videoLive: false,
    });
    this.callbacks.onConnectionStateChange('idle');
  }

  public dispose() {
    this.disposed = true;
    this.peerPresent = false;
    this.resetPeer();
    this.localStream?.getTracks().forEach((t) => t.stop());
    this.localStream = null;
  }
}
