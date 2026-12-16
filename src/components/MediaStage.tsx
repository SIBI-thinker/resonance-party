import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Circle,
  Loader2,
  Lock,
  Maximize2,
  Mic,
  Minimize2,
  MonitorSpeaker,
  Music,
  Pause,
  Play,
  Radio,
  RotateCcw,
  RotateCw,
  SkipBack,
  SkipForward,
  Square,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { sharedSpatialEngine } from '../audio/spatialEngine';
import type { LiveBroadcastState, MediaItem, PlaybackState } from '../types';

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '00:00';
  const total = Math.floor(sec);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function getBufferedEnd(el: HTMLMediaElement, currentTime: number): number {
  try {
    const ranges = el.buffered;
    if (!ranges || ranges.length === 0) return 0;
    for (let i = 0; i < ranges.length; i++) {
      if (currentTime >= ranges.start(i) - 0.5 && currentTime <= ranges.end(i) + 0.5) {
        return ranges.end(i);
      }
    }
    return ranges.end(ranges.length - 1);
  } catch {
    return 0;
  }
}

interface MediaStageProps {
  activeItem: MediaItem | null;
  queue: MediaItem[];
  playback: PlaybackState;
  mediaRef: React.RefObject<HTMLMediaElement | null>;
  canControl: boolean;
  isHost: boolean;
  hostLocked: boolean;
  autoplayBlocked: boolean;
  latencyMs: number;
  driftMs: number;
  spatialReady: boolean;
  liveBroadcast: LiveBroadcastState | null;
  isBroadcasting: boolean;
  livePeerState: 'idle' | 'connecting' | 'connected';
  liveAudioBlocked: boolean;
  liveVolume: number;
  liveMuted: boolean;
  isRecordingStream: boolean;
  recordingSec: number;
  isSavingCapture: boolean;
  canRecordStream: boolean;
  onUnlockAutoplay: () => void;
  onResumeLiveAudio: () => void;
  onLiveVolumeChange: (val: number) => void;
  onLiveMutedChange: (muted: boolean) => void;
  onStopBroadcast: () => void;
  onStartRecording: () => void;
  onStopAndStoreRecording: () => void;
  onPlayPause: (isPlaying: boolean, currentTime: number) => void;
  onSeek: (targetSec: number) => void;
  onRateChange: (rate: number) => void;
  onStepTrack: (direction: -1 | 1) => void;
  onMediaAttached: (el: HTMLMediaElement) => void;
  onMediaReady: () => void;
}

export const MediaStage: React.FC<MediaStageProps> = ({
  activeItem,
  queue,
  playback,
  mediaRef,
  canControl,
  isHost,
  hostLocked,
  autoplayBlocked,
  latencyMs,
  driftMs,
  spatialReady,
  liveBroadcast,
  isBroadcasting,
  livePeerState,
  liveAudioBlocked,
  liveVolume,
  liveMuted,
  isRecordingStream,
  recordingSec,
  isSavingCapture,
  canRecordStream,
  onUnlockAutoplay,
  onResumeLiveAudio,
  onLiveVolumeChange,
  onLiveMutedChange,
  onStopBroadcast,
  onStartRecording,
  onStopAndStoreRecording,
  onPlayPause,
  onSeek,
  onRateChange,
  onStepTrack,
  onMediaAttached,
  onMediaReady,
}) => {
  const stageContainerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const hideControlsTimerRef = useRef<number | null>(null);

  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [isBuffering, setIsBuffering] = useState(false);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [scrubValue, setScrubValue] = useState(0);
  const [volume, setVolume] = useState(0.9);
  const [muted, setMuted] = useState(false);
  const [disableCorsFallback, setDisableCorsFallback] = useState(false);

  const [isNativeFullscreen, setIsNativeFullscreen] = useState(false);
  const [isTheatreFullscreen, setIsTheatreFullscreen] = useState(false);
  const [showFullscreenControls, setShowFullscreenControls] = useState(true);

  const isFullscreen = isNativeFullscreen || isTheatreFullscreen;

  // Reset buffer/CORS state on track switch
  useEffect(() => {
    setDisableCorsFallback(false);
    setCurrentTime(playback.anchorMediaTime || 0);
    setDuration(activeItem?.durationSec || 0);
    setBufferedEnd(0);
    setIsBuffering(Boolean(activeItem && playback.isPlaying));
  }, [activeItem?.id, activeItem?.durationSec]);

  // Apply local device volume without syncing to other users
  useEffect(() => {
    const el = mediaRef.current;
    if (!el) return;
    el.volume = muted ? 0 : volume;
    el.muted = muted;
  }, [mediaRef, muted, volume, activeItem?.id]);

  // Track native fullscreen changes across browsers (Chrome, Edge, Safari, Android)
  useEffect(() => {
    const onFsChange = () => {
      const doc = document as Document & { webkitFullscreenElement?: Element | null };
      const active = Boolean(document.fullscreenElement || doc.webkitFullscreenElement);
      setIsNativeFullscreen(active);
      if (active) {
        setShowFullscreenControls(true);
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    document.addEventListener('webkitfullscreenchange', onFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      document.removeEventListener('webkitfullscreenchange', onFsChange);
    };
  }, []);

  // Auto-hide fullscreen transport controls after 3.5s of inactivity while video plays
  const bumpFullscreenControls = useCallback(() => {
    setShowFullscreenControls(true);
    if (hideControlsTimerRef.current) {
      window.clearTimeout(hideControlsTimerRef.current);
    }
    if (isFullscreen && playback.isPlaying && activeItem?.kind === 'video') {
      hideControlsTimerRef.current = window.setTimeout(() => {
        setShowFullscreenControls(false);
      }, 3500);
    }
  }, [activeItem?.kind, isFullscreen, playback.isPlaying]);

  useEffect(() => {
    if (!isFullscreen) {
      setShowFullscreenControls(true);
      if (hideControlsTimerRef.current) window.clearTimeout(hideControlsTimerRef.current);
    } else {
      bumpFullscreenControls();
    }
  }, [bumpFullscreenControls, isFullscreen, playback.isPlaying]);

  const toggleFullscreen = useCallback(async () => {
    if (isTheatreFullscreen) {
      setIsTheatreFullscreen(false);
      return;
    }

    const doc = document as Document & {
      webkitFullscreenElement?: Element | null;
      webkitExitFullscreen?: () => Promise<void> | void;
    };

    if (document.fullscreenElement || doc.webkitFullscreenElement) {
      try {
        if (document.exitFullscreen) {
          await document.exitFullscreen();
        } else if (doc.webkitExitFullscreen) {
          await doc.webkitExitFullscreen();
        }
      } catch {
        setIsNativeFullscreen(false);
      }
      return;
    }

    const target = stageContainerRef.current as
      | (HTMLDivElement & { webkitRequestFullscreen?: () => Promise<void> | void })
      | null;

    if (target) {
      try {
        if (target.requestFullscreen) {
          await target.requestFullscreen({ navigationUI: 'hide' });
          return;
        }
        if (target.webkitRequestFullscreen) {
          await target.webkitRequestFullscreen();
          return;
        }
      } catch {
        // Fallback cleanly to Theatre full-viewport mode when native Fullscreen is blocked (e.g. iOS / iframe)
      }
    }

    setIsTheatreFullscreen(true);
  }, [isTheatreFullscreen]);

  const maxDuration = Math.max(duration, activeItem?.durationSec || 1, 1);

  const seekByDelta = useCallback(
    (deltaSec: number) => {
      if (!activeItem || !canControl) return;
      const el = mediaRef.current;
      const base = el ? el.currentTime : currentTime;
      const next = Math.max(0, Math.min(maxDuration, base + deltaSec));
      setCurrentTime(next);
      onSeek(next);
    },
    [activeItem, canControl, currentTime, maxDuration, mediaRef, onSeek]
  );

  // Global keyboard shortcuts (disabled while typing inside inputs/textareas/selects)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        // Allow Space/Arrows on range slider if focused, only skip text inputs
        const isRangeInput =
          target.tagName === 'INPUT' && (target as HTMLInputElement).type === 'range';
        if (!isRangeInput) return;
      }

      const key = e.key;
      if (key === 'Escape' && isTheatreFullscreen) {
        e.preventDefault();
        setIsTheatreFullscreen(false);
        return;
      }

      if (!activeItem) return;

      if (key === ' ' || key === 'k' || key === 'K') {
        e.preventDefault();
        bumpFullscreenControls();
        if (canControl) {
          onPlayPause(!playback.isPlaying, mediaRef.current?.currentTime || 0);
        }
      } else if (key === 'ArrowLeft') {
        e.preventDefault();
        bumpFullscreenControls();
        seekByDelta(-5);
      } else if (key === 'j' || key === 'J') {
        e.preventDefault();
        bumpFullscreenControls();
        seekByDelta(-10);
      } else if (key === 'ArrowRight') {
        e.preventDefault();
        bumpFullscreenControls();
        seekByDelta(5);
      } else if (key === 'l' || key === 'L') {
        e.preventDefault();
        bumpFullscreenControls();
        seekByDelta(10);
      } else if (key === 'ArrowUp') {
        e.preventDefault();
        setMuted(false);
        setVolume((v) => Math.min(1, Number((v + 0.05).toFixed(2))));
      } else if (key === 'ArrowDown') {
        e.preventDefault();
        setMuted(false);
        setVolume((v) => Math.max(0, Number((v - 0.05).toFixed(2))));
      } else if (key === 'm' || key === 'M') {
        e.preventDefault();
        setMuted((m) => !m);
      } else if (key === 'f' || key === 'F') {
        e.preventDefault();
        void toggleFullscreen();
      } else if (e.shiftKey && (key === 'n' || key === 'N')) {
        e.preventDefault();
        if (canControl && queue.length > 1) onStepTrack(1);
      } else if (e.shiftKey && (key === 'p' || key === 'P')) {
        e.preventDefault();
        if (canControl && queue.length > 1) onStepTrack(-1);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    activeItem,
    bumpFullscreenControls,
    canControl,
    isTheatreFullscreen,
    mediaRef,
    onPlayPause,
    onStepTrack,
    playback.isPlaying,
    queue.length,
    seekByDelta,
    toggleFullscreen,
  ]);

  // Live Web Audio AnalyserNode visualizer for music stage & live WebRTC broadcast
  useEffect(() => {
    const showVisualizer = Boolean(liveBroadcast) || activeItem?.kind === 'audio';
    if (!showVisualizer) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const bins = new Uint8Array(new ArrayBuffer(64));
    let rafId = 0;

    const renderFrame = () => {
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      const hasAudioData = spatialReady && sharedSpatialEngine.getFrequencyData(bins);
      const isActiveMotion = Boolean(liveBroadcast) || playback.isPlaying;
      const barCount = 40;
      const gap = 4;
      const barW = (w - gap * (barCount - 1)) / barCount;

      for (let i = 0; i < barCount; i++) {
        const raw = hasAudioData
          ? bins[i] / 255
          : isActiveMotion && !reducedMotion
          ? 0.16 + 0.12 * Math.sin(Date.now() * 0.004 + i * 0.4)
          : 0.08;
        const barH = Math.max(4, raw * (h - 8));
        const x = i * (barW + gap);
        const y = h - barH;
        ctx.fillStyle = raw > 0.45 ? '#F59E0B' : 'rgba(245, 158, 11, 0.35)';
        ctx.beginPath();
        ctx.roundRect(x, y, barW, barH, 2);
        ctx.fill();
      }

      if (!reducedMotion) {
        rafId = window.requestAnimationFrame(renderFrame);
      }
    };

    renderFrame();
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [activeItem, liveBroadcast, playback.isPlaying, spatialReady]);

  const handleAssignRef = (el: HTMLMediaElement | null) => {
    mediaRef.current = el;
    if (el) {
      el.volume = muted ? 0 : volume;
      onMediaAttached(el);
    }
  };

  const handleBufferUpdate = (el: HTMLMediaElement) => {
    setBufferedEnd(getBufferedEnd(el, el.currentTime));
  };

  const displayTime = isScrubbing ? scrubValue : currentTime;
  const playedPct = Math.min(100, Math.max(0, (displayTime / maxDuration) * 100));
  const bufferedPct = Math.min(100, Math.max(playedPct, (bufferedEnd / maxDuration) * 100));
  const activeIdx = activeItem ? queue.findIndex((q) => q.id === activeItem.id) : -1;

  return (
    <section
      ref={stageContainerRef}
      onMouseMove={isFullscreen ? bumpFullscreenControls : undefined}
      onTouchStart={isFullscreen ? bumpFullscreenControls : undefined}
      className={
        isTheatreFullscreen
          ? 'fixed inset-0 z-50 flex h-[100dvh] w-screen flex-col bg-black'
          : isNativeFullscreen
          ? 'flex h-full w-full flex-col bg-black'
          : 'flex flex-col overflow-hidden rounded-2xl border border-white/8 bg-[#111318]'
      }
    >
      {/* Main Media Viewport */}
      <div
        className={`relative w-full overflow-hidden bg-[#08090C] ${
          isFullscreen ? 'flex-1 min-h-0' : 'aspect-video'
        }`}
      >
        {liveBroadcast ? (
          <div
            onDoubleClick={() => {
              void toggleFullscreen();
            }}
            className="relative flex h-full w-full flex-col justify-between p-5 sm:p-8"
          >
            <div className="absolute inset-0 bg-[radial-gradient(circle_at_25%_35%,rgba(245,158,11,0.16),transparent_58%)]" />

            <div className="relative z-10 flex flex-1 items-center gap-5 sm:gap-8">
              <div className="relative flex h-24 w-24 shrink-0 items-center justify-center rounded-2xl border border-amber-500/35 bg-[#171A21] shadow-xl sm:h-36 sm:w-36 lg:h-44 lg:w-44">
                {liveBroadcast.sourceKind === 'system' ? (
                  <MonitorSpeaker className="h-10 w-10 text-amber-400 sm:h-14 sm:w-14" />
                ) : (
                  <Mic className="h-10 w-10 text-amber-400 sm:h-14 sm:w-14" />
                )}
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 text-xs text-[#9CA3AF]">
                  <Radio className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                  <span className="font-medium text-amber-300">
                    {isBroadcasting
                      ? 'Broadcasting Live'
                      : livePeerState === 'connected'
                      ? 'Streaming Live'
                      : 'Connecting Stream...'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {liveBroadcast.sourceKind === 'system' ? 'PC System / App Audio' : 'Mobile / Mic Input'}
                  </span>
                </div>
                <h2 className="mt-1.5 truncate font-display text-xl font-bold text-[#F4F4F6] sm:text-2xl lg:text-3xl">
                  {liveBroadcast.sourceLabel}
                </h2>
                <p className="mt-1 truncate text-sm text-[#9CA3AF]">
                  Streamed by {liveBroadcast.broadcasterName} · 3D Spatial Soundstage
                </p>
              </div>
            </div>

            <div className="relative z-10 mt-4 h-14 w-full sm:h-20">
              <canvas
                ref={canvasRef}
                width={640}
                height={80}
                className="h-full w-full"
                aria-label="Live stream frequency spectrum"
              />
            </div>
          </div>
        ) : !activeItem ? (
          <div className="flex h-full flex-col items-center justify-center p-6 text-center">
            <div className="flex h-16 w-16 items-center justify-center rounded-2xl border border-white/10 bg-[#171A21]">
              <Music className="h-7 w-7 text-amber-400" />
            </div>
            <h2 className="mt-4 font-display text-xl font-semibold text-[#F4F4F6]">
              Stage is Idle
            </h2>
            <p className="mt-1.5 max-w-sm text-sm text-[#9CA3AF]">
              Upload a local audio or movie file, stream live audio from PC or mobile, or pick music from the rack.
            </p>
          </div>
        ) : activeItem.kind === 'video' ? (
          <video
            key={`${activeItem.id}-${disableCorsFallback ? 'nocors' : 'cors'}`}
            ref={handleAssignRef}
            src={activeItem.streamUrl}
            poster={activeItem.artworkUrl || '/src/assets/images/cinema_reel_poster_1797314776876.jpg'}
            crossOrigin={disableCorsFallback ? undefined : 'anonymous'}
            playsInline
            preload="auto"
            onLoadStart={() => setIsBuffering(true)}
            onLoadedMetadata={(e) => {
              const el = e.currentTarget;
              if (Number.isFinite(el.duration) && el.duration > 0) {
                setDuration(el.duration);
              }
              handleBufferUpdate(el);
              onMediaAttached(el);
              onMediaReady();
            }}
            onLoadedData={(e) => {
              handleBufferUpdate(e.currentTarget);
              onMediaReady();
            }}
            onCanPlay={(e) => {
              setIsBuffering(false);
              handleBufferUpdate(e.currentTarget);
              onMediaReady();
            }}
            onPlaying={() => setIsBuffering(false)}
            onWaiting={() => setIsBuffering(true)}
            onStalled={() => setIsBuffering(true)}
            onSeeking={() => setIsBuffering(true)}
            onSeeked={() => setIsBuffering(false)}
            onProgress={(e) => handleBufferUpdate(e.currentTarget)}
            onTimeUpdate={(e) => {
              if (!isScrubbing) setCurrentTime(e.currentTarget.currentTime);
              handleBufferUpdate(e.currentTarget);
            }}
            onEnded={() => {
              setIsBuffering(false);
              if (canControl && activeIdx >= 0 && activeIdx < queue.length - 1) {
                onStepTrack(1);
              }
            }}
            onError={() => {
              setIsBuffering(false);
              if (!disableCorsFallback && activeItem.sourceType === 'url') {
                setDisableCorsFallback(true);
              }
            }}
            onClick={() => {
              if (isFullscreen) {
                setShowFullscreenControls((prev) => !prev);
                return;
              }
              if (canControl) {
                onPlayPause(!playback.isPlaying, mediaRef.current?.currentTime || 0);
              }
            }}
            onDoubleClick={() => {
              void toggleFullscreen();
            }}
            className="h-full w-full cursor-pointer object-contain bg-black"
          />
        ) : (
          <div
            onDoubleClick={() => {
              void toggleFullscreen();
            }}
            className="relative flex h-full w-full flex-col justify-between p-5 sm:p-8"
          >
            <audio
              key={`${activeItem.id}-${disableCorsFallback ? 'nocors' : 'cors'}`}
              ref={handleAssignRef}
              src={activeItem.streamUrl}
              crossOrigin={disableCorsFallback ? undefined : 'anonymous'}
              preload="auto"
              onLoadStart={() => setIsBuffering(true)}
              onLoadedMetadata={(e) => {
                const el = e.currentTarget;
                if (Number.isFinite(el.duration) && el.duration > 0) {
                  setDuration(el.duration);
                }
                handleBufferUpdate(el);
                onMediaAttached(el);
                onMediaReady();
              }}
              onLoadedData={(e) => {
                handleBufferUpdate(e.currentTarget);
                onMediaReady();
              }}
              onCanPlay={(e) => {
                setIsBuffering(false);
                handleBufferUpdate(e.currentTarget);
                onMediaReady();
              }}
              onPlaying={() => setIsBuffering(false)}
              onWaiting={() => setIsBuffering(true)}
              onStalled={() => setIsBuffering(true)}
              onSeeking={() => setIsBuffering(true)}
              onSeeked={() => setIsBuffering(false)}
              onProgress={(e) => handleBufferUpdate(e.currentTarget)}
              onTimeUpdate={(e) => {
                if (!isScrubbing) setCurrentTime(e.currentTarget.currentTime);
                handleBufferUpdate(e.currentTarget);
              }}
              onEnded={() => {
                setIsBuffering(false);
                if (canControl && activeIdx >= 0 && activeIdx < queue.length - 1) {
                  onStepTrack(1);
                }
              }}
              onError={() => {
                setIsBuffering(false);
                if (!disableCorsFallback && activeItem.sourceType === 'url') {
                  setDisableCorsFallback(true);
                }
              }}
            />

            <div className="absolute inset-0 bg-[radial-gradient(circle_at_25%_35%,rgba(245,158,11,0.12),transparent_55%)]" />

            <div className="relative z-10 flex flex-1 items-center gap-5 sm:gap-8">
              <div className="relative h-24 w-24 shrink-0 overflow-hidden rounded-xl border border-white/10 bg-[#171A21] shadow-xl sm:h-36 sm:w-36 lg:h-44 lg:w-44">
                <img
                  src={activeItem.artworkUrl || '/src/assets/images/studio_vinyl_cover_1797314776350.jpg'}
                  alt={activeItem.title}
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover"
                />
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 text-xs text-[#9CA3AF]">
                  <Music className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                  <span>Audio Master</span>
                  <span aria-hidden="true">·</span>
                  <span>Added by {activeItem.addedBy}</span>
                </div>
                <h2 className="mt-1.5 truncate font-display text-xl font-bold text-[#F4F4F6] sm:text-2xl lg:text-3xl">
                  {activeItem.title}
                </h2>
                <p className="mt-1 truncate text-sm text-[#9CA3AF]">{activeItem.subtitle}</p>
              </div>
            </div>

            <div className="relative z-10 mt-4 h-14 w-full sm:h-20">
              <canvas
                ref={canvasRef}
                width={640}
                height={80}
                className="h-full w-full"
                aria-label="Real-time frequency spectrum"
              />
            </div>
          </div>
        )}

        {/* Fullscreen Top Exit Bar (visible in fullscreen when controls shown) */}
        {isFullscreen && showFullscreenControls && (activeItem || liveBroadcast) && (
          <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-center justify-between bg-gradient-to-b from-black/80 to-transparent p-4">
            <p className="truncate text-sm font-medium text-white pr-4">
              {liveBroadcast ? liveBroadcast.sourceLabel : activeItem?.title}
            </p>
            <button
              type="button"
              onClick={() => {
                void toggleFullscreen();
              }}
              aria-label="Exit fullscreen"
              className="pointer-events-auto flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-white/15 bg-black/60 text-white backdrop-blur-md transition hover:bg-black/80"
            >
              <Minimize2 className="h-5 w-5" />
            </button>
          </div>
        )}

        {/* Stream Buffering Indicator */}
        {!liveBroadcast && isBuffering && playback.isPlaying && !autoplayBlocked && activeItem && (
          <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-black/35">
            <div className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-[#0B0C0F]/90 px-4 py-2 text-xs font-medium text-[#F4F4F6] backdrop-blur-md">
              <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
              <span>Buffering stream...</span>
            </div>
          </div>
        )}

        {/* Mobile/Browser Autoplay Policy Unlock Overlay */}
        {liveBroadcast && !isBroadcasting && liveAudioBlocked && (
          <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-black/75 p-4 text-center backdrop-blur-sm">
            <p className="text-sm font-medium text-[#F4F4F6]">
              Tap to listen to {liveBroadcast.broadcasterName}&apos;s live audio stream.
            </p>
            <button
              type="button"
              onClick={onResumeLiveAudio}
              className="mt-3 inline-flex items-center gap-2 rounded-xl bg-amber-500 px-5 py-2.5 text-sm font-semibold text-neutral-950 transition hover:bg-amber-400 min-h-[44px]"
            >
              <Play className="h-4 w-4 fill-current" />
              <span>Tap to Listen Live</span>
            </button>
          </div>
        )}

        {!liveBroadcast && autoplayBlocked && activeItem && (
          <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-black/75 p-4 text-center backdrop-blur-sm">
            <p className="text-sm font-medium text-[#F4F4F6]">
              Tap to unlock synchronized audio playback on this device.
            </p>
            <button
              type="button"
              onClick={onUnlockAutoplay}
              className="mt-3 inline-flex items-center gap-2 rounded-xl bg-amber-500 px-5 py-2.5 text-sm font-semibold text-neutral-950 transition hover:bg-amber-400 min-h-[44px]"
            >
              <Play className="h-4 w-4 fill-current" />
              <span>Tap to Sync Audio</span>
            </button>
          </div>
        )}
      </div>

      {/* Synchronized Transport Console */}
      <div
        className={
          isFullscreen
            ? `border-t border-white/10 bg-[#0B0C0F]/92 p-4 backdrop-blur-md pb-safe transition-opacity duration-200 sm:p-5 ${
                showFullscreenControls ? 'opacity-100' : 'pointer-events-none opacity-0'
              }`
            : 'border-t border-white/8 bg-[#111318] p-4 sm:p-5'
        }
      >
        {liveBroadcast ? (
          <div className="flex flex-wrap items-center justify-between gap-3 sm:gap-4">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="font-mono-tabular inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-xs font-semibold text-amber-300">
                <Radio className="h-3.5 w-3.5" />
                <span>LIVE</span>
              </span>
              <span className="text-xs text-[#D1D5DB]">
                {isBroadcasting
                  ? `Streaming your ${liveBroadcast.sourceKind === 'system' ? 'PC audio' : 'mic'}`
                  : `Listening to ${liveBroadcast.broadcasterName}`}
              </span>

              {canControl && canRecordStream && (
                isRecordingStream ? (
                  <button
                    type="button"
                    onClick={onStopAndStoreRecording}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-semibold text-neutral-950 transition hover:bg-amber-400 min-h-[44px]"
                  >
                    <Square className="h-3.5 w-3.5 fill-current" />
                    <span>Save Clip ({formatTime(recordingSec)})</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={isSavingCapture}
                    onClick={onStartRecording}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#171A21] px-3.5 py-2 text-xs font-medium text-[#F4F4F6] transition hover:bg-white/10 disabled:opacity-50 min-h-[44px]"
                  >
                    {isSavingCapture ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400" />
                    ) : (
                      <Circle className="h-3.5 w-3.5 text-rose-400" />
                    )}
                    <span>{isSavingCapture ? 'Storing...' : 'Record to Jam'}</span>
                  </button>
                )
              )}

              {(isBroadcasting || isHost) && (
                <button
                  type="button"
                  onClick={onStopBroadcast}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/15 px-3.5 py-2 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/25 min-h-[44px]"
                >
                  <Square className="h-3.5 w-3.5 fill-current" />
                  <span>Stop Stream</span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-2 sm:gap-3">
              {!isBroadcasting && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onLiveMutedChange(!liveMuted)}
                    aria-label={liveMuted ? 'Unmute live stream' : 'Mute live stream'}
                    className="flex h-11 w-11 items-center justify-center rounded-xl border border-white/8 bg-[#171A21] text-[#D1D5DB] hover:text-white"
                  >
                    {liveMuted || liveVolume === 0 ? (
                      <VolumeX className="h-4 w-4" />
                    ) : (
                      <Volume2 className="h-4 w-4" />
                    )}
                  </button>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.02}
                    value={liveMuted ? 0 : liveVolume}
                    aria-label="Live stream volume"
                    onChange={(e) => {
                      onLiveMutedChange(false);
                      onLiveVolumeChange(Number(e.target.value));
                    }}
                    className="studio-slider w-24"
                  />
                </div>
              )}

              <button
                type="button"
                onClick={() => {
                  void toggleFullscreen();
                }}
                title={isFullscreen ? 'Exit Fullscreen (F)' : 'Fullscreen (F)'}
                aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
                className="flex h-11 w-11 items-center justify-center rounded-xl border border-white/8 bg-[#171A21] text-[#D1D5DB] hover:bg-[#1D212A] hover:text-white"
              >
                {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Timeline Scrub Bar with Buffered & Played Visual Track */}
            <div className="flex items-center gap-3">
          <span className="font-mono-tabular w-12 text-xs text-[#9CA3AF]">
            {formatTime(displayTime)}
          </span>
          <div className="relative flex flex-1 items-center py-2">
            <div className="pointer-events-none absolute inset-x-0 h-1.5 overflow-hidden rounded-full bg-white/12">
              <div
                className="absolute inset-y-0 left-0 bg-white/25 transition-all duration-200"
                style={{ width: `${bufferedPct}%` }}
              />
              <div
                className="absolute inset-y-0 left-0 bg-amber-500"
                style={{ width: `${playedPct}%` }}
              />
            </div>
            <input
              type="range"
              min={0}
              max={maxDuration}
              step={0.1}
              value={Math.min(displayTime, maxDuration)}
              disabled={!activeItem || !canControl}
              aria-label="Seek timeline"
              onMouseDown={() => setIsScrubbing(true)}
              onTouchStart={() => setIsScrubbing(true)}
              onChange={(e) => {
                const val = Number(e.target.value);
                setScrubValue(val);
                setCurrentTime(val);
              }}
              onMouseUp={(e) => {
                setIsScrubbing(false);
                if (canControl) onSeek(Number(e.currentTarget.value));
              }}
              onTouchEnd={(e) => {
                setIsScrubbing(false);
                if (canControl) onSeek(Number(e.currentTarget.value));
              }}
              className="studio-slider studio-slider-overlay relative z-10 w-full disabled:opacity-40"
            />
          </div>
          <span className="font-mono-tabular w-12 text-right text-xs text-[#9CA3AF]">
            {formatTime(maxDuration)}
          </span>
        </div>

        {/* Transport Controls Row */}
        <div className="mt-2 flex flex-wrap items-center justify-between gap-3 sm:gap-4">
          <div className="flex items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              disabled={!canControl || queue.length < 2}
              onClick={() => onStepTrack(-1)}
              title="Previous (Shift+P)"
              aria-label="Previous item"
              className="flex h-11 w-11 items-center justify-center rounded-xl border border-white/8 bg-[#171A21] text-[#F4F4F6] transition hover:bg-[#1D212A] disabled:opacity-40"
            >
              <SkipBack className="h-4 w-4" />
            </button>

            <button
              type="button"
              disabled={!activeItem || !canControl}
              onClick={() => seekByDelta(-10)}
              title="Rewind 10s (J)"
              aria-label="Rewind 10 seconds"
              className="flex h-11 w-11 items-center justify-center rounded-xl border border-white/8 bg-[#171A21] text-[#D1D5DB] transition hover:bg-[#1D212A] hover:text-white disabled:opacity-40"
            >
              <RotateCcw className="h-4 w-4" />
            </button>

            <button
              type="button"
              disabled={!activeItem || !canControl}
              onClick={() => onPlayPause(!playback.isPlaying, mediaRef.current?.currentTime || 0)}
              title="Play / Pause (Space or K)"
              aria-label={playback.isPlaying ? 'Pause' : 'Play'}
              className="flex h-12 w-12 items-center justify-center rounded-xl bg-amber-500 text-neutral-950 transition hover:bg-amber-400 active:scale-[0.97] disabled:opacity-40"
            >
              {playback.isPlaying ? (
                <Pause className="h-5 w-5 fill-current" />
              ) : (
                <Play className="h-5 w-5 fill-current translate-x-0.5" />
              )}
            </button>

            <button
              type="button"
              disabled={!activeItem || !canControl}
              onClick={() => seekByDelta(10)}
              title="Forward 10s (L)"
              aria-label="Forward 10 seconds"
              className="flex h-11 w-11 items-center justify-center rounded-xl border border-white/8 bg-[#171A21] text-[#D1D5DB] transition hover:bg-[#1D212A] hover:text-white disabled:opacity-40"
            >
              <RotateCw className="h-4 w-4" />
            </button>

            <button
              type="button"
              disabled={!canControl || queue.length < 2}
              onClick={() => onStepTrack(1)}
              title="Next (Shift+N)"
              aria-label="Next item"
              className="flex h-11 w-11 items-center justify-center rounded-xl border border-white/8 bg-[#171A21] text-[#F4F4F6] transition hover:bg-[#1D212A] disabled:opacity-40"
            >
              <SkipForward className="h-4 w-4" />
            </button>

            {hostLocked && !canControl && (
              <div className="ml-2 inline-flex items-center gap-1.5 text-xs font-medium text-amber-300">
                <Lock className="h-3.5 w-3.5" />
                <span>Host Locked</span>
              </div>
            )}
          </div>

          {/* Right Controls: Sync Readout + Speed + Local Volume + Fullscreen */}
          <div className="flex items-center gap-2 sm:gap-3">
            <div className="hidden items-center gap-2 text-xs text-[#9CA3AF] sm:flex">
              <span className="font-mono-tabular">RTT {latencyMs}ms</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-tabular">
                Drift {driftMs > 0 ? `+${driftMs}` : driftMs}ms
              </span>
            </div>

            <select
              aria-label="Playback speed"
              disabled={!canControl || !activeItem}
              value={playback.playbackRate || 1}
              onChange={(e) => onRateChange(Number(e.target.value))}
              className="font-mono-tabular h-10 rounded-lg border border-white/10 bg-[#171A21] px-2 text-xs text-[#F4F4F6] focus:border-amber-500 focus:outline-none disabled:opacity-40"
            >
              <option value={0.75}>0.75x</option>
              <option value={1}>1.0x</option>
              <option value={1.25}>1.25x</option>
              <option value={1.5}>1.5x</option>
            </select>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setMuted((m) => !m)}
                title="Mute / Unmute (M)"
                aria-label={muted ? 'Unmute local audio' : 'Mute local audio'}
                className="flex h-11 w-11 items-center justify-center rounded-xl border border-white/8 bg-[#171A21] text-[#D1D5DB] hover:text-white"
              >
                {muted || volume === 0 ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.02}
                value={muted ? 0 : volume}
                aria-label="Local device volume"
                onChange={(e) => {
                  setMuted(false);
                  setVolume(Number(e.target.value));
                }}
                className="studio-slider hidden w-20 sm:block"
              />
            </div>

            {activeItem && (
              <button
                type="button"
                onClick={() => {
                  void toggleFullscreen();
                }}
                title={isFullscreen ? 'Exit Fullscreen (F)' : 'Fullscreen (F)'}
                aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
                className="flex h-11 w-11 items-center justify-center rounded-xl border border-white/8 bg-[#171A21] text-[#D1D5DB] hover:bg-[#1D212A] hover:text-white"
              >
                {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
              </button>
            )}
          </div>
        </div>

        {/* Desktop Keyboard Legend */}
        <div className="mt-3 hidden items-center justify-between border-t border-white/6 pt-2.5 text-[11px] text-[#6B7280] lg:flex">
          <span>
            Shortcuts: Space / K Play · ← / → ±5s · J / L ±10s · ↑ / ↓ Volume · M Mute · F Fullscreen
          </span>
          <span>Double-click stage for fullscreen</span>
        </div>
          </>
        )}
      </div>
    </section>
  );
};
