import { useCallback, useEffect, useRef, useState } from 'react';
import { sharedSpatialEngine } from '../audio/spatialEngine';
import type {
  LiveBroadcastState,
  LiveSignalPayload,
  LiveSignalType,
  MediaItem,
  Participant,
  SpatialSettings,
} from '../types';

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
};

function tuneOpusStereoSdp(sdp?: string): string | undefined {
  if (!sdp) return sdp;
  const lines = sdp.split('\r\n');
  const updated = lines.map((line) => {
    if (!line.startsWith('a=fmtp:111 ')) return line;
    let next = line;
    if (!next.includes('stereo=')) next += ';stereo=1';
    if (!next.includes('sprop-stereo=')) next += ';sprop-stereo=1';
    if (!next.includes('maxaveragebitrate=')) next += ';maxaveragebitrate=192000';
    return next;
  });
  return updated.join('\r\n');
}

function pickSupportedAudioMime(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus',
    'audio/mp4',
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return '';
}

interface UseLiveAudioStreamOptions {
  roomCode: string | null;
  clientId: string;
  userName: string;
  participants: Participant[];
  liveBroadcast: LiveBroadcastState | null;
  canControl: boolean;
  spatialSettings: SpatialSettings;
  sendLiveStart: (sourceKind: 'system' | 'mic', sourceLabel: string) => void;
  sendLiveStop: () => void;
  sendLiveSignal: (
    targetClientId: string,
    signalType: LiveSignalType,
    payload: LiveSignalPayload
  ) => void;
  registerLiveSignalHandler: (
    handler:
      | ((msg: {
          fromClientId: string;
          signalType: LiveSignalType;
          sdp?: LiveSignalPayload['sdp'];
          candidate?: LiveSignalPayload['candidate'];
        }) => void)
      | null
  ) => void;
  onSpatialReadyChange?: (ready: boolean) => void;
  onStoredMedia?: (item: MediaItem, playNow: boolean) => void;
}

export function useLiveAudioStream({
  roomCode,
  clientId,
  userName,
  participants,
  liveBroadcast,
  canControl,
  spatialSettings,
  sendLiveStart,
  sendLiveStop,
  sendLiveSignal,
  registerLiveSignalHandler,
  onSpatialReadyChange,
  onStoredMedia,
}: UseLiveAudioStreamOptions) {
  const [isBroadcasting, setIsBroadcasting] = useState(false);
  const [broadcastKind, setBroadcastKind] = useState<'system' | 'mic' | null>(null);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [inputLevel, setInputLevel] = useState(0);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [livePeerState, setLivePeerState] = useState<'idle' | 'connecting' | 'connected'>('idle');
  const [liveAudioBlocked, setLiveAudioBlocked] = useState(false);
  const [liveVolume, setLiveVolume] = useState(0.95);
  const [liveMuted, setLiveMuted] = useState(false);
  const [isRecordingStream, setIsRecordingStream] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);
  const [isSavingCapture, setIsSavingCapture] = useState(false);

  const localStreamRef = useRef<MediaStream | null>(null);
  const broadcasterPeersRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const listenerPeerRef = useRef<RTCPeerConnection | null>(null);
  const pendingIceMapRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  const meterCtxRef = useRef<AudioContext | null>(null);
  const meterRafRef = useRef<number | null>(null);
  const sinkAudioRef = useRef<HTMLAudioElement | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<BlobPart[]>([]);
  const recordTimerRef = useRef<number | null>(null);
  const recordStartTimeRef = useRef<number>(0);

  const clearRecordingState = useCallback(() => {
    if (recordTimerRef.current !== null) {
      window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      try {
        recorderRef.current.ondataavailable = null;
        recorderRef.current.onstop = null;
        recorderRef.current.stop();
      } catch {
        // Ignore recorder teardown error
      }
    }
    recorderRef.current = null;
    recordedChunksRef.current = [];
    setIsRecordingStream(false);
    setRecordingSec(0);
  }, []);

  const cleanupBroadcaster = useCallback(() => {
    if (meterRafRef.current) {
      window.cancelAnimationFrame(meterRafRef.current);
      meterRafRef.current = null;
    }
    if (meterCtxRef.current) {
      void meterCtxRef.current.close().catch(() => {});
      meterCtxRef.current = null;
    }
    for (const pc of broadcasterPeersRef.current.values()) {
      pc.close();
    }
    broadcasterPeersRef.current.clear();
    if (localStreamRef.current) {
      for (const track of localStreamRef.current.getTracks()) {
        track.stop();
      }
      localStreamRef.current = null;
    }
    setInputLevel(0);
    setIsBroadcasting(false);
    setBroadcastKind(null);
  }, []);

  const cleanupListener = useCallback(() => {
    if (listenerPeerRef.current) {
      listenerPeerRef.current.close();
      listenerPeerRef.current = null;
    }
    if (sinkAudioRef.current) {
      sinkAudioRef.current.srcObject = null;
      sinkAudioRef.current.pause();
    }
    sharedSpatialEngine.detachStream();
    setRemoteStream(null);
    setLivePeerState('idle');
    setLiveAudioBlocked(false);
  }, []);

  // Stop local broadcast cleanly if room changes or host stops our broadcast
  useEffect(() => {
    if (!roomCode) {
      clearRecordingState();
      cleanupBroadcaster();
      cleanupListener();
    }
  }, [cleanupBroadcaster, cleanupListener, clearRecordingState, roomCode]);

  useEffect(() => {
    if (
      isBroadcasting &&
      liveBroadcast &&
      liveBroadcast.broadcasterClientId !== clientId
    ) {
      clearRecordingState();
      cleanupBroadcaster();
    }
  }, [cleanupBroadcaster, clearRecordingState, clientId, isBroadcasting, liveBroadcast]);

  // Attach remote WebRTC stream to Chromium audio sink + 3D spatial engine
  useEffect(() => {
    if (!remoteStream) {
      sharedSpatialEngine.detachStream();
      return;
    }

    if (!sinkAudioRef.current) {
      const audio = document.createElement('audio');
      audio.autoplay = true;
      audio.setAttribute('playsinline', '');
      sinkAudioRef.current = audio;
    }
    const sink = sinkAudioRef.current;
    sink.srcObject = remoteStream;
    sink.muted = true; // Output comes cleanly through Web Audio spatial engine
    void sink.play().catch(() => {
      // Autoplay unlock handles suspended context below
    });

    const effectiveGain = liveMuted ? 0 : liveVolume;
    const attached = sharedSpatialEngine.attachStream(remoteStream, spatialSettings, effectiveGain);
    if (attached) {
      void sharedSpatialEngine.resume().then((running) => {
        onSpatialReadyChange?.(running);
        if (!running) {
          setLiveAudioBlocked(true);
          // Fallback unmuted element playback if Web Audio is suspended before user gesture
          sink.muted = liveMuted;
          sink.volume = liveVolume;
          void sink.play().catch(() => setLiveAudioBlocked(true));
        } else {
          setLiveAudioBlocked(false);
          sink.muted = true;
        }
      });
    }
  }, [liveMuted, liveVolume, onSpatialReadyChange, remoteStream, spatialSettings]);

  useEffect(() => {
    if (!remoteStream) return;
    const effectiveGain = liveMuted ? 0 : liveVolume;
    sharedSpatialEngine.setMasterGain(effectiveGain);
    if (sinkAudioRef.current && liveAudioBlocked) {
      sinkAudioRef.current.muted = liveMuted;
      sinkAudioRef.current.volume = liveVolume;
    }
  }, [liveAudioBlocked, liveMuted, liveVolume, remoteStream]);

  const resumeLiveAudio = useCallback(async () => {
    const running = await sharedSpatialEngine.resume();
    onSpatialReadyChange?.(running);
    if (sinkAudioRef.current) {
      sinkAudioRef.current.muted = running ? true : liveMuted;
      await sinkAudioRef.current.play().catch(() => {});
    }
    setLiveAudioBlocked(!running);
  }, [liveMuted, onSpatialReadyChange]);

  const flushIceCandidates = useCallback(async (peerId: string, pc: RTCPeerConnection) => {
    const queued = pendingIceMapRef.current.get(peerId);
    if (!queued || queued.length === 0) return;
    pendingIceMapRef.current.delete(peerId);
    for (const candidate of queued) {
      try {
        await pc.addIceCandidate(candidate);
      } catch {
        // Ignore stale ICE candidate
      }
    }
  }, []);

  // Broadcaster: manage one RTCPeerConnection per connected listener
  useEffect(() => {
    if (!isBroadcasting || !localStreamRef.current) return;
    const stream = localStreamRef.current;

    const targetListeners = participants.filter((p) => p.clientId !== clientId);
    const activeIds = new Set(targetListeners.map((p) => p.clientId));

    // Close connections for departed listeners
    for (const [peerId, pc] of broadcasterPeersRef.current.entries()) {
      if (!activeIds.has(peerId)) {
        pc.close();
        broadcasterPeersRef.current.delete(peerId);
      }
    }

    // Create offers for any newly joined listeners
    for (const listener of targetListeners) {
      if (broadcasterPeersRef.current.has(listener.clientId)) continue;

      const pc = new RTCPeerConnection(RTC_CONFIG);
      broadcasterPeersRef.current.set(listener.clientId, pc);

      for (const track of stream.getAudioTracks()) {
        pc.addTrack(track, stream);
      }

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          sendLiveSignal(listener.clientId, 'ice', {
            candidate: event.candidate.toJSON(),
          });
        }
      };

      void (async () => {
        try {
          const offer = await pc.createOffer();
          const tuned: RTCSessionDescriptionInit = {
            type: offer.type,
            sdp: tuneOpusStereoSdp(offer.sdp),
          };
          await pc.setLocalDescription(tuned);
          sendLiveSignal(listener.clientId, 'offer', { sdp: tuned });
        } catch {
          // Ignore transient offer failure
        }
      })();
    }
  }, [clientId, isBroadcasting, participants, sendLiveSignal]);

  // Clean up listener connection if room broadcast ends
  useEffect(() => {
    if (!liveBroadcast || liveBroadcast.broadcasterClientId === clientId) {
      cleanupListener();
    }
  }, [cleanupListener, clientId, liveBroadcast]);

  // Handle incoming WebRTC signaling messages for both Broadcaster and Listener
  useEffect(() => {
    registerLiveSignalHandler((msg) => {
      const { fromClientId, signalType, sdp, candidate } = msg;

      if (signalType === 'answer' && isBroadcasting) {
        const pc = broadcasterPeersRef.current.get(fromClientId);
        if (pc && sdp) {
          void pc
            .setRemoteDescription(new RTCSessionDescription(sdp))
            .then(() => flushIceCandidates(fromClientId, pc))
            .catch(() => {});
        }
        return;
      }

      if (signalType === 'ice') {
        if (!candidate) return;
        const pc = isBroadcasting
          ? broadcasterPeersRef.current.get(fromClientId)
          : listenerPeerRef.current;
        if (pc && pc.remoteDescription) {
          void pc.addIceCandidate(candidate).catch(() => {});
        } else {
          const existing = pendingIceMapRef.current.get(fromClientId) || [];
          pendingIceMapRef.current.set(fromClientId, [...existing, candidate]);
        }
        return;
      }

      if (signalType === 'offer' && sdp && !isBroadcasting) {
        if (listenerPeerRef.current) {
          listenerPeerRef.current.close();
          listenerPeerRef.current = null;
        }
        setLivePeerState('connecting');

        const pc = new RTCPeerConnection(RTC_CONFIG);
        listenerPeerRef.current = pc;

        pc.onicecandidate = (event) => {
          if (event.candidate) {
            sendLiveSignal(fromClientId, 'ice', {
              candidate: event.candidate.toJSON(),
            });
          }
        };

        pc.ontrack = (event) => {
          const stream = event.streams[0] || new MediaStream([event.track]);
          setRemoteStream(stream);
          setLivePeerState('connected');
        };

        pc.onconnectionstatechange = () => {
          if (pc.connectionState === 'connected') {
            setLivePeerState('connected');
          } else if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
            setLivePeerState('idle');
          }
        };

        void (async () => {
          try {
            await pc.setRemoteDescription(new RTCSessionDescription(sdp));
            await flushIceCandidates(fromClientId, pc);
            const answer = await pc.createAnswer();
            const tuned: RTCSessionDescriptionInit = {
              type: answer.type,
              sdp: tuneOpusStereoSdp(answer.sdp),
            };
            await pc.setLocalDescription(tuned);
            sendLiveSignal(fromClientId, 'answer', { sdp: tuned });
          } catch {
            setLivePeerState('idle');
          }
        })();
      }
    });

    return () => registerLiveSignalHandler(null);
  }, [flushIceCandidates, isBroadcasting, registerLiveSignalHandler, sendLiveSignal]);

  const startBroadcast = useCallback(
    async (kind: 'system' | 'mic') => {
      if (!canControl) {
        setLiveError('Live streaming is locked by the room host.');
        return;
      }
      setLiveError(null);

      if (typeof navigator === 'undefined' || !navigator.mediaDevices) {
        setLiveError(
          'Live device audio capture requires localhost/127.0.0.1 on PC or an HTTPS tunnel URL on mobile.'
        );
        return;
      }

      try {
        let stream: MediaStream;
        let label = kind === 'system' ? 'PC System / App Audio' : 'Device Mic / Line-In';

        if (kind === 'system') {
          if (typeof navigator.mediaDevices.getDisplayMedia !== 'function') {
            setLiveError('System/tab audio capture is not supported in this browser. Try Mic / Line-In.');
            return;
          }
          stream = await navigator.mediaDevices.getDisplayMedia({
            video: true,
            audio: {
              echoCancellation: false,
              noiseSuppression: false,
              autoGainControl: false,
            },
          });
          // Stop temporary screen video track immediately — stream pure stereo audio
          for (const vt of stream.getVideoTracks()) {
            vt.stop();
            stream.removeTrack(vt);
          }
          if (stream.getAudioTracks().length === 0) {
            setLiveError('No audio track shared. Re-try and enable "Share tab audio" or "Share system audio".');
            return;
          }
          const trackLabel = stream.getAudioTracks()[0]?.label;
          if (trackLabel) label = trackLabel.slice(0, 48);
        } else {
          stream = await navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: false,
              noiseSuppression: false,
              autoGainControl: false,
              channelCount: 2,
              sampleRate: 48000,
            },
          });
          const trackLabel = stream.getAudioTracks()[0]?.label;
          if (trackLabel) label = trackLabel.slice(0, 48);
        }

        cleanupBroadcaster();
        localStreamRef.current = stream;

        const audioTrack = stream.getAudioTracks()[0];
        if (audioTrack) {
          audioTrack.onended = () => {
            cleanupBroadcaster();
            sendLiveStop();
          };
        }

        // Start local VU meter analyser for broadcaster feedback
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx) {
          const ctx = new AudioCtx();
          meterCtxRef.current = ctx;
          const src = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 128;
          src.connect(analyser);
          const buf = new Uint8Array(analyser.frequencyBinCount);
          const tick = () => {
            analyser.getByteTimeDomainData(buf);
            let sum = 0;
            for (let i = 0; i < buf.length; i++) {
              const v = (buf[i] - 128) / 128;
              sum += v * v;
            }
            const rms = Math.sqrt(sum / buf.length);
            setInputLevel(Math.min(1, rms * 3.2));
            meterRafRef.current = window.requestAnimationFrame(tick);
          };
          tick();
        }

        setBroadcastKind(kind);
        setIsBroadcasting(true);
        sendLiveStart(kind, label);
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('denied')) {
          setLiveError('Audio capture permission was canceled or denied.');
        } else {
          setLiveError('Unable to capture audio from this device.');
        }
      }
    },
    [canControl, cleanupBroadcaster, sendLiveStart, sendLiveStop]
  );

  const startCaptureRecording = useCallback(() => {
    setLiveError(null);
    const stream = localStreamRef.current || remoteStream;
    if (!stream || stream.getAudioTracks().length === 0) {
      setLiveError('Start or listen to a live audio stream first before recording to Jam Vault.');
      return;
    }
    if (typeof MediaRecorder === 'undefined') {
      setLiveError('Stream recording is not supported in this browser.');
      return;
    }

    clearRecordingState();
    const mimeType = pickSupportedAudioMime();
    const audioOnlyStream = new MediaStream(stream.getAudioTracks());

    try {
      const recorder = mimeType
        ? new MediaRecorder(audioOnlyStream, { mimeType, audioBitsPerSecond: 192000 })
        : new MediaRecorder(audioOnlyStream);

      recordedChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          recordedChunksRef.current.push(ev.data);
        }
      };

      recorderRef.current = recorder;
      recordStartTimeRef.current = Date.now();
      setRecordingSec(0);
      setIsRecordingStream(true);
      recorder.start(500);

      recordTimerRef.current = window.setInterval(() => {
        setRecordingSec(Math.max(1, Math.floor((Date.now() - recordStartTimeRef.current) / 1000)));
      }, 500);
    } catch {
      clearRecordingState();
      setLiveError('Could not start recording this live audio stream.');
    }
  }, [clearRecordingState, remoteStream]);

  const stopAndStoreCapture = useCallback(
    async (customTitle?: string, playNow = false): Promise<MediaItem | null> => {
      const recorder = recorderRef.current;
      if (!recorder || recorder.state === 'inactive') {
        clearRecordingState();
        return null;
      }

      if (recordTimerRef.current !== null) {
        window.clearInterval(recordTimerRef.current);
        recordTimerRef.current = null;
      }

      const elapsedSec = Math.max(1, Math.round((Date.now() - recordStartTimeRef.current) / 1000));
      setIsRecordingStream(false);
      setIsSavingCapture(true);
      setLiveError(null);

      try {
        const blob = await new Promise<Blob>((resolve, reject) => {
          const timeoutId = window.setTimeout(() => {
            reject(new Error('Recorder flush timed out'));
          }, 4000);

          recorder.onstop = () => {
            window.clearTimeout(timeoutId);
            const finalMime = recorder.mimeType || 'audio/webm';
            resolve(new Blob(recordedChunksRef.current, { type: finalMime }));
          };

          try {
            recorder.stop();
          } catch (err) {
            window.clearTimeout(timeoutId);
            reject(err);
          }
        });

        recorderRef.current = null;
        recordedChunksRef.current = [];
        setRecordingSec(0);

        if (blob.size < 1024) {
          setLiveError('Captured audio clip was too short to save.');
          return null;
        }

        const ext = blob.type.includes('ogg') ? 'ogg' : blob.type.includes('mp4') ? 'm4a' : 'weba';
        const fallbackLabel =
          liveBroadcast?.sourceLabel ||
          (broadcastKind === 'system' ? 'PC Audio Capture' : 'Mic Audio Capture');
        const safeTitle = (customTitle?.trim() || `${fallbackLabel} Clip`).slice(0, 60);
        const fileName = `${safeTitle.replace(/[^a-z0-9 _-]+/gi, '_')}.${ext}`;
        const file = new File([blob], fileName, { type: blob.type || 'audio/webm' });

        const formData = new FormData();
        formData.append('file', file);
        formData.append('addedBy', userName);
        formData.append('kind', 'audio');
        formData.append('durationSec', String(elapsedSec));

        const res = await fetch('/api/media/upload', {
          method: 'POST',
          body: formData,
        });
        const data = (await res.json()) as { item?: MediaItem; error?: string };
        if (!res.ok || !data.item) {
          setLiveError(data.error || 'Could not store recorded stream.');
          return null;
        }

        const storedItem: MediaItem = {
          ...data.item,
          title: safeTitle,
          kind: 'audio',
          durationSec: data.item.durationSec || elapsedSec,
        };
        onStoredMedia?.(storedItem, playNow);
        return storedItem;
      } catch {
        setLiveError('Failed to save captured stream to the Jam Vault.');
        return null;
      } finally {
        setIsSavingCapture(false);
      }
    },
    [broadcastKind, clearRecordingState, liveBroadcast?.sourceLabel, onStoredMedia, userName]
  );

  const stopBroadcast = useCallback(() => {
    clearRecordingState();
    cleanupBroadcaster();
    sendLiveStop();
  }, [cleanupBroadcaster, clearRecordingState, sendLiveStop]);

  useEffect(() => {
    return () => {
      clearRecordingState();
      cleanupBroadcaster();
      cleanupListener();
    };
  }, [cleanupBroadcaster, cleanupListener, clearRecordingState]);

  const canRecordStream =
    typeof MediaRecorder !== 'undefined' && (isBroadcasting || Boolean(remoteStream));

  return {
    isBroadcasting,
    broadcastKind,
    liveError,
    inputLevel,
    remoteStream,
    livePeerState,
    liveAudioBlocked,
    liveVolume,
    liveMuted,
    isRecordingStream,
    recordingSec,
    isSavingCapture,
    canRecordStream,
    setLiveVolume,
    setLiveMuted,
    startBroadcast,
    stopBroadcast,
    resumeLiveAudio,
    startCaptureRecording,
    stopAndStoreCapture,
  };
}
