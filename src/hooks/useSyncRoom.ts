import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ClientToServerMessage,
  DevicePlatform,
  LiveSignalPayload,
  LiveSignalType,
  MediaItem,
  PlaybackState,
  RoomSnapshot,
  ServerToClientMessage,
} from '../types';

export function detectDevicePlatform(): DevicePlatform {
  if (typeof navigator === 'undefined') return 'Web';
  const ua = navigator.userAgent.toLowerCase();
  if (/android/.test(ua)) return 'Android';
  if (/iphone|ipad|ipod/.test(ua)) return 'iOS';
  if (/windows/.test(ua)) return 'Windows';
  if (/macintosh|mac os x/.test(ua)) return 'macOS';
  if (/linux/.test(ua)) return 'Linux';
  return 'Web';
}

interface SyncTelemetry {
  latencyMs: number;
  clockOffsetMs: number;
  driftMs: number;
}

export function useSyncRoom(options: {
  roomCode: string | null;
  clientId: string;
  userName: string;
  mediaRef: React.RefObject<HTMLMediaElement | null>;
  onBeforePlay?: () => void;
}) {
  const { roomCode, clientId, userName, mediaRef, onBeforePlay } = options;

  const [room, setRoom] = useState<RoomSnapshot | null>(null);
  const [connectionState, setConnectionState] = useState<'idle' | 'connecting' | 'connected' | 'reconnecting'>('idle');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [telemetry, setTelemetry] = useState<SyncTelemetry>({
    latencyMs: 0,
    clockOffsetMs: 0,
    driftMs: 0,
  });

  const wsRef = useRef<WebSocket | null>(null);
  const clockOffsetRef = useRef(0);
  const latencyRef = useRef(0);
  const pingSamplesRef = useRef<Array<{ rtt: number; offset: number }>>([]);
  const playbackRef = useRef<PlaybackState | null>(null);
  const scheduledStartTimerRef = useRef<number | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const reconnectAttemptRef = useRef(0);
  const toastTimerRef = useRef<number | null>(null);
  const roomRef = useRef<RoomSnapshot | null>(null);
  const pendingBufferSyncRef = useRef(false);
  const liveSignalHandlerRef = useRef<
    ((msg: {
      fromClientId: string;
      signalType: LiveSignalType;
      sdp?: LiveSignalPayload['sdp'];
      candidate?: LiveSignalPayload['candidate'];
    }) => void) | null
  >(null);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMsg(null), 3200);
  }, []);

  const sendWs = useCallback((payload: ClientToServerMessage) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }, []);

  const getExpectedMediaTime = useCallback((pb: PlaybackState): number => {
    if (!pb.isPlaying) return pb.anchorMediaTime;
    const serverNow = Date.now() + clockOffsetRef.current;
    const elapsedMs = serverNow - pb.anchorServerTime;
    if (elapsedMs <= 0) return pb.anchorMediaTime;
    return Math.max(0, pb.anchorMediaTime + (elapsedMs / 1000) * pb.playbackRate);
  }, []);

  const syncMediaElement = useCallback(
    (pb: PlaybackState, forceSeek = false) => {
      const el = mediaRef.current;
      if (!el || !pb.activeMediaId) return;

      if (scheduledStartTimerRef.current) {
        window.clearTimeout(scheduledStartTimerRef.current);
        scheduledStartTimerRef.current = null;
      }

      const serverNow = Date.now() + clockOffsetRef.current;
      const msUntilStart = pb.anchorServerTime - serverNow;

      if (!pb.isPlaying) {
        pendingBufferSyncRef.current = false;
        if (!el.paused) {
          el.pause();
        }
        if (el.readyState >= 1) {
          if (Math.abs(el.currentTime - pb.anchorMediaTime) > 0.08 || forceSeek) {
            el.currentTime = pb.anchorMediaTime;
          }
        } else {
          pendingBufferSyncRef.current = true;
        }
        el.playbackRate = pb.playbackRate || 1;
        setTelemetry((prev) => ({ ...prev, driftMs: 0 }));
        return;
      }

      const attemptPlay = () => {
        onBeforePlay?.();
        const p = el.play();
        if (p && typeof p.then === 'function') {
          p.then(() => {
            setAutoplayBlocked(false);
          }).catch((err: unknown) => {
            const name = err instanceof Error ? err.name : '';
            if (name === 'NotAllowedError') {
              setAutoplayBlocked(true);
            }
          });
        }
      };

      // Future-scheduled synchronized pre-roll window
      if (msUntilStart > 15 && msUntilStart < 2000) {
        if (el.readyState >= 1 && Math.abs(el.currentTime - pb.anchorMediaTime) > 0.06) {
          el.currentTime = pb.anchorMediaTime;
        }
        if (!el.paused) el.pause();
        pendingBufferSyncRef.current = true;
        scheduledStartTimerRef.current = window.setTimeout(() => {
          const latestPb = playbackRef.current;
          if (!latestPb || !latestPb.isPlaying) return;
          if (el.readyState >= 2) {
            pendingBufferSyncRef.current = false;
            const target = getExpectedMediaTime(latestPb);
            if (Math.abs(el.currentTime - target) > 0.12) {
              el.currentTime = target;
            }
            attemptPlay();
          } else {
            // Still buffering initial header/frames — wait for onCanPlay reconciliation
            pendingBufferSyncRef.current = true;
          }
        }, msUntilStart);
        return;
      }

      // If metadata/first frames are not yet buffered, seek as soon as metadata arrives and play on canplay
      if (el.readyState < 2) {
        pendingBufferSyncRef.current = true;
        if (el.readyState >= 1) {
          const expected = getExpectedMediaTime(pb);
          if (Math.abs(el.currentTime - expected) > 0.12) {
            el.currentTime = expected;
          }
        }
        return;
      }

      pendingBufferSyncRef.current = false;
      const expected = getExpectedMediaTime(pb);
      if (forceSeek || Math.abs(el.currentTime - expected) > 0.22) {
        el.currentTime = expected;
      }
      if (el.paused) {
        attemptPlay();
      }
    },
    [getExpectedMediaTime, mediaRef, onBeforePlay]
  );

  // Called by MediaStage when metadata or first playable frame finishes buffering
  const reconcileMediaReady = useCallback(() => {
    const pb = playbackRef.current;
    const el = mediaRef.current;
    if (!pb || !el || !pb.activeMediaId) return;

    if (!pb.isPlaying) {
      if (el.readyState >= 1 && Math.abs(el.currentTime - pb.anchorMediaTime) > 0.08) {
        el.currentTime = pb.anchorMediaTime;
      }
      pendingBufferSyncRef.current = false;
      return;
    }

    const serverNow = Date.now() + clockOffsetRef.current;
    if (serverNow < pb.anchorServerTime) {
      // Still inside pre-roll countdown; seek now so buffer warms at exact start position
      if (el.readyState >= 1 && Math.abs(el.currentTime - pb.anchorMediaTime) > 0.08) {
        el.currentTime = pb.anchorMediaTime;
      }
      return;
    }

    if (pendingBufferSyncRef.current || el.paused) {
      if (el.readyState >= 2) {
        syncMediaElement(pb, true);
      } else if (el.readyState >= 1) {
        const expected = getExpectedMediaTime(pb);
        if (Math.abs(el.currentTime - expected) > 0.15) {
          el.currentTime = expected;
        }
      }
    }
  }, [getExpectedMediaTime, mediaRef, syncMediaElement]);

  // Continuous low-latency drift correction loop (every 150ms while playing & buffered)
  useEffect(() => {
    const interval = window.setInterval(() => {
      const pb = playbackRef.current;
      const el = mediaRef.current;
      if (!pb || !el || !pb.isPlaying || el.readyState < 3 || el.seeking || el.paused) return;

      const serverNow = Date.now() + clockOffsetRef.current;
      if (serverNow < pb.anchorServerTime) return;

      const expected = getExpectedMediaTime(pb);
      const driftSec = el.currentTime - expected;
      const driftMs = Math.round(driftSec * 1000);
      const absDriftMs = Math.abs(driftMs);

      setTelemetry((prev) =>
        Math.abs(prev.driftMs - driftMs) > 4 ? { ...prev, driftMs } : prev
      );

      if (absDriftMs > 240) {
        el.currentTime = expected;
        el.playbackRate = pb.playbackRate || 1;
      } else if (absDriftMs > 35) {
        const nudge = driftMs > 0 ? 0.975 : 1.025;
        el.playbackRate = (pb.playbackRate || 1) * nudge;
      } else if (Math.abs(el.playbackRate - (pb.playbackRate || 1)) > 0.002) {
        el.playbackRate = pb.playbackRate || 1;
      }
    }, 150);

    return () => window.clearInterval(interval);
  }, [getExpectedMediaTime, mediaRef]);

  // WebSocket connection + NTP clock calibration
  useEffect(() => {
    if (!roomCode) {
      setRoom(null);
      setConnectionState('idle');
      return;
    }

    let disposed = false;

    const connect = () => {
      if (disposed) return;
      setConnectionState(reconnectAttemptRef.current > 0 ? 'reconnecting' : 'connecting');

      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
      wsRef.current = ws;

      const runClockCalibration = (samples: number) => {
        for (let i = 0; i < samples; i++) {
          window.setTimeout(() => {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ type: 'clock:ping', t0: Date.now() }));
            }
          }, i * 110);
        }
      };

      ws.onopen = () => {
        reconnectAttemptRef.current = 0;
        setConnectionState('connected');
        setErrorMsg(null);
        pingSamplesRef.current = [];
        runClockCalibration(5);

        ws.send(
          JSON.stringify({
            type: 'room:join',
            code: roomCode,
            clientId,
            name: userName,
            platform: detectDevicePlatform(),
          } satisfies ClientToServerMessage)
        );
      };

      ws.onmessage = (event) => {
        let msg: ServerToClientMessage;
        try {
          msg = JSON.parse(String(event.data)) as ServerToClientMessage;
        } catch {
          return;
        }

        if (msg.type === 'clock:pong') {
          const t1 = Date.now();
          const rtt = Math.max(0, t1 - msg.t0);
          const offset = msg.serverTime + rtt / 2 - t1;
          pingSamplesRef.current = [...pingSamplesRef.current.slice(-7), { rtt, offset }];

          const sorted = [...pingSamplesRef.current].sort((a, b) => a.rtt - b.rtt);
          const bestHalf = sorted.slice(0, Math.max(1, Math.ceil(sorted.length / 2)));
          const avgOffset = bestHalf.reduce((acc, s) => acc + s.offset, 0) / bestHalf.length;
          const minRtt = sorted[0]?.rtt ?? rtt;

          clockOffsetRef.current = avgOffset;
          latencyRef.current = minRtt;
          setTelemetry((prev) => ({
            ...prev,
            latencyMs: Math.round(minRtt),
            clockOffsetMs: Math.round(avgOffset),
          }));

          ws.send(
            JSON.stringify({
              type: 'client:telemetry',
              latencyMs: minRtt,
              clockOffsetMs: avgOffset,
            } satisfies ClientToServerMessage)
          );
          return;
        }

        if (msg.type === 'room:state') {
          roomRef.current = msg.room;
          playbackRef.current = msg.room.playback;
          setRoom(msg.room);
          window.setTimeout(() => syncMediaElement(msg.room.playback, true), 50);
          return;
        }

        if (msg.type === 'room:participants') {
          setRoom((prev) =>
            prev
              ? {
                  ...prev,
                  hostClientId: msg.hostClientId,
                  participants: msg.participants,
                }
              : prev
          );
          return;
        }

        if (msg.type === 'room:lock-changed') {
          setRoom((prev) => (prev ? { ...prev, hostLocked: msg.hostLocked } : prev));
          showToast(
            msg.hostLocked
              ? `${msg.changedBy} locked playback to host`
              : `${msg.changedBy} unlocked collaborative controls`
          );
          return;
        }

        if (msg.type === 'playback:state') {
          playbackRef.current = msg.playback;
          setRoom((prev) => (prev ? { ...prev, playback: msg.playback } : prev));
          syncMediaElement(msg.playback);
          return;
        }

        if (msg.type === 'queue:updated') {
          setRoom((prev) =>
            prev
              ? {
                  ...prev,
                  queue: msg.queue,
                  playback: { ...prev.playback, activeMediaId: msg.activeMediaId },
                }
              : prev
          );
          return;
        }

        if (msg.type === 'chat:message') {
          setRoom((prev) => {
            if (!prev) return prev;
            if (prev.messages.some((m) => m.id === msg.message.id)) return prev;
            return { ...prev, messages: [...prev.messages.slice(-99), msg.message] };
          });
          return;
        }

        if (msg.type === 'live:state') {
          setRoom((prev) => (prev ? { ...prev, liveBroadcast: msg.liveBroadcast } : prev));
          return;
        }

        if (msg.type === 'live:signal') {
          liveSignalHandlerRef.current?.({
            fromClientId: msg.fromClientId,
            signalType: msg.signalType,
            sdp: msg.sdp,
            candidate: msg.candidate,
          });
          return;
        }

        if (msg.type === 'room:error') {
          setErrorMsg(msg.message);
          showToast(msg.message);
        }
      };

      ws.onclose = () => {
        if (disposed) return;
        setConnectionState('reconnecting');
        const delay = Math.min(5000, 800 * Math.pow(1.5, reconnectAttemptRef.current));
        reconnectAttemptRef.current += 1;
        reconnectTimerRef.current = window.setTimeout(connect, delay);
      };

      const periodicPing = window.setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'clock:ping', t0: Date.now() }));
        }
      }, 8000);

      ws.addEventListener('close', () => window.clearInterval(periodicPing), { once: true });
    };

    connect();

    return () => {
      disposed = true;
      if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current);
      if (scheduledStartTimerRef.current) window.clearTimeout(scheduledStartTimerRef.current);
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [clientId, roomCode, showToast, syncMediaElement, userName]);

  const sendPlaybackCommand = useCallback(
    (cmd: Omit<Extract<ClientToServerMessage, { type: 'playback:command' }>, 'type'>) => {
      sendWs({ type: 'playback:command', ...cmd });
    },
    [sendWs]
  );

  const toggleHostLock = useCallback(
    (nextLocked: boolean) => {
      sendWs({ type: 'room:toggle-lock', hostLocked: nextLocked });
    },
    [sendWs]
  );

  const transferHost = useCallback(
    (targetClientId: string) => {
      sendWs({ type: 'room:transfer-host', targetClientId });
    },
    [sendWs]
  );

  const addMediaToQueue = useCallback(
    (item: MediaItem) => {
      sendWs({ type: 'queue:add', item });
    },
    [sendWs]
  );

  const removeMediaFromQueue = useCallback(
    (mediaId: string) => {
      sendWs({ type: 'queue:remove', mediaId });
    },
    [sendWs]
  );

  const sendChatMessage = useCallback(
    (text: string, kind: 'chat' | 'reaction' = 'chat') => {
      sendWs({ type: 'chat:send', text, kind });
    },
    [sendWs]
  );

  const sendLiveStart = useCallback(
    (sourceKind: 'system' | 'mic', sourceLabel: string) => {
      sendWs({ type: 'live:start', sourceKind, sourceLabel });
    },
    [sendWs]
  );

  const sendLiveStop = useCallback(() => {
    sendWs({ type: 'live:stop' });
  }, [sendWs]);

  const sendLiveSignal = useCallback(
    (
      targetClientId: string,
      signalType: LiveSignalType,
      payload: LiveSignalPayload
    ) => {
      sendWs({
        type: 'live:signal',
        targetClientId,
        signalType,
        ...payload,
      });
    },
    [sendWs]
  );

  const registerLiveSignalHandler = useCallback(
    (
      handler:
        | ((msg: {
            fromClientId: string;
            signalType: LiveSignalType;
            sdp?: LiveSignalPayload['sdp'];
            candidate?: LiveSignalPayload['candidate'];
          }) => void)
        | null
    ) => {
      liveSignalHandlerRef.current = handler;
    },
    []
  );

  const unlockAutoplay = useCallback(() => {
    const pb = playbackRef.current;
    if (pb) {
      syncMediaElement(pb, true);
    }
    setAutoplayBlocked(false);
  }, [syncMediaElement]);

  return {
    room,
    connectionState,
    errorMsg,
    toastMsg,
    telemetry,
    autoplayBlocked,
    unlockAutoplay,
    reconcileMediaReady,
    getExpectedMediaTime,
    syncMediaElement,
    sendPlaybackCommand,
    toggleHostLock,
    transferHost,
    addMediaToQueue,
    removeMediaFromQueue,
    sendChatMessage,
    sendLiveStart,
    sendLiveStop,
    sendLiveSignal,
    registerLiveSignalHandler,
    showToast,
  };
}
