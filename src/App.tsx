import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Disc3, Headphones, ListMusic, LogOut, Radio, Share2, Users } from 'lucide-react';
import { DEFAULT_SPATIAL_SETTINGS, sharedSpatialEngine } from './audio/spatialEngine';
import { LobbyView } from './components/LobbyView';
import { LiveStreamCard } from './components/LiveStreamCard';
import { MediaStage } from './components/MediaStage';
import { MusicBrowserPanel } from './components/MusicBrowserPanel';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton';
import { QrInviteModal } from './components/QrInviteModal';
import { QueuePanel } from './components/QueuePanel';
import { RoomMembersPanel } from './components/RoomMembersPanel';
import { SpatialConsole } from './components/SpatialConsole';
import { useLiveAudioStream } from './hooks/useLiveAudioStream';
import { useSyncRoom } from './hooks/useSyncRoom';
import type { MediaItem, RoomMode, SpatialSettings } from './types';

function getOrCreateClientId(): string {
  const key = 'resonance_client_id';
  const existing = localStorage.getItem(key);
  if (existing) return existing;
  const created =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `client-${Math.random().toString(36).slice(2, 10)}`;
  localStorage.setItem(key, created);
  return created;
}

function loadSavedSpatial(): SpatialSettings {
  try {
    const raw = localStorage.getItem('resonance_spatial_settings');
    if (raw) {
      return { ...DEFAULT_SPATIAL_SETTINGS, ...(JSON.parse(raw) as Partial<SpatialSettings>) };
    }
  } catch {
    // Fallback to default
  }
  return DEFAULT_SPATIAL_SETTINGS;
}

type StudioPanelTab = 'discover' | 'queue' | 'spatial' | 'room';

export default function App() {
  const clientId = useMemo(() => getOrCreateClientId(), []);
  const mediaRef = useRef<HTMLMediaElement | null>(null);

  const [userName, setUserName] = useState<string>(
    () => localStorage.getItem('resonance_user_name') || 'Alex'
  );
  const [activeRoomCode, setActiveRoomCode] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    const r = params.get('room');
    return r ? r.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) : null;
  });
  const [joinCodePrompt] = useState<string>(() => {
    const params = new URLSearchParams(window.location.search);
    const r = params.get('room');
    return r ? r.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) : '';
  });

  const [lobbyError, setLobbyError] = useState<string | null>(null);
  const [isSubmittingLobby, setIsSubmittingLobby] = useState(false);
  const [activeRackTab, setActiveRackTab] = useState<StudioPanelTab>('discover');
  const [mobileView, setMobileView] = useState<'stage' | 'rack'>('stage');
  const [spatialSettings, setSpatialSettings] = useState<SpatialSettings>(loadSavedSpatial);
  const [spatialReady, setSpatialReady] = useState(false);
  const [qrInviteOpen, setQrInviteOpen] = useState(false);

  const handleBeforePlay = useCallback(() => {
    const el = mediaRef.current;
    if (el) {
      const ok = sharedSpatialEngine.attach(el, spatialSettings);
      if (ok) {
        void sharedSpatialEngine.resume().then((running) => setSpatialReady(running));
      }
    }
  }, [spatialSettings]);

  const {
    room,
    connectionState,
    toastMsg,
    telemetry,
    autoplayBlocked,
    unlockAutoplay,
    reconcileMediaReady,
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
  } = useSyncRoom({
    roomCode: activeRoomCode,
    clientId,
    userName,
    mediaRef,
    onBeforePlay: handleBeforePlay,
  });

  const handleMediaAttached = useCallback(
    (el: HTMLMediaElement) => {
      const attached = sharedSpatialEngine.attach(el, spatialSettings);
      setSpatialReady(attached && sharedSpatialEngine.getState() === 'running');
    },
    [spatialSettings]
  );

  const handleSpatialChange = useCallback((next: SpatialSettings) => {
    setSpatialSettings(next);
    localStorage.setItem('resonance_spatial_settings', JSON.stringify(next));
    sharedSpatialEngine.applySettings(next);
    if (mediaRef.current) {
      sharedSpatialEngine.attach(mediaRef.current, next);
      void sharedSpatialEngine.resume().then((running) => setSpatialReady(running));
    }
  }, []);

  // Verify room from URL query param on initial load; if expired, fall back cleanly to Lobby
  useEffect(() => {
    if (!activeRoomCode) return;
    fetch(`/api/rooms/${activeRoomCode}`)
      .then((res) => {
        if (!res.ok) {
          setActiveRoomCode(null);
          window.history.replaceState({}, '', '/');
          setLobbyError(`Room ${activeRoomCode} has ended. Start a new JAM room below.`);
        }
      })
      .catch(() => {
        // Let WebSocket handle transient offline state
      });
  }, [activeRoomCode]);

  const activeItem = useMemo(() => {
    if (!room || !room.playback.activeMediaId) return null;
    return room.queue.find((q) => q.id === room.playback.activeMediaId) || null;
  }, [room]);

  const isHost = Boolean(room && room.hostClientId === clientId);
  const canControl = Boolean(room && (!room.hostLocked || isHost));

  const handleStoredCapturedMedia = useCallback(
    (item: MediaItem, playNow: boolean) => {
      addMediaToQueue(item);
      if (playNow) {
        sendPlaybackCommand({ action: 'select', mediaId: item.id });
        setMobileView('stage');
        showToast(`Playing stored stream "${item.title}"`);
      } else {
        showToast(`Stored "${item.title}" in Jam Queue & Stream Store`);
      }
    },
    [addMediaToQueue, sendPlaybackCommand, showToast]
  );

  const {
    isBroadcasting,
    broadcastKind,
    liveError,
    inputLevel,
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
  } = useLiveAudioStream({
    roomCode: room?.code || null,
    clientId,
    userName,
    participants: room?.participants || [],
    liveBroadcast: room?.liveBroadcast || null,
    canControl,
    spatialSettings,
    sendLiveStart,
    sendLiveStop,
    sendLiveSignal,
    registerLiveSignalHandler,
    onSpatialReadyChange: setSpatialReady,
    onStoredMedia: handleStoredCapturedMedia,
  });

  // Media Session API for Android lock-screen & Windows hardware media keys
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator) || !activeItem) return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: activeItem.title,
      artist: activeItem.subtitle,
      album: room?.name || 'Resonance Jam',
      artwork: activeItem.artworkUrl
        ? [{ src: activeItem.artworkUrl, sizes: '512x512', type: 'image/jpeg' }]
        : [{ src: '/pwa-512x512.png', sizes: '512x512', type: 'image/png' }],
    });

    navigator.mediaSession.setActionHandler('play', () => {
      if (canControl) {
        sendPlaybackCommand({ action: 'play', timeSec: mediaRef.current?.currentTime || 0 });
      }
    });
    navigator.mediaSession.setActionHandler('pause', () => {
      if (canControl) {
        sendPlaybackCommand({ action: 'pause', timeSec: mediaRef.current?.currentTime || 0 });
      }
    });
    navigator.mediaSession.setActionHandler('seekto', (details) => {
      if (canControl && typeof details.seekTime === 'number') {
        sendPlaybackCommand({ action: 'seek', timeSec: details.seekTime });
      }
    });
  }, [activeItem, canControl, room?.name, sendPlaybackCommand]);

  const handleCreateRoom = async (params: {
    roomName: string;
    mode: RoomMode;
    userName: string;
  }) => {
    setLobbyError(null);
    setIsSubmittingLobby(true);
    try {
      localStorage.setItem('resonance_user_name', params.userName);
      setUserName(params.userName);
      const res = await fetch('/api/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: params.roomName,
          mode: params.mode,
          preloadDemo: true,
        }),
      });
      const data = (await res.json()) as { code?: string; error?: string };
      if (!res.ok || !data.code) {
        setLobbyError(data.error || 'Could not create JAM room.');
        return;
      }
      window.history.replaceState({}, '', `/?room=${data.code}`);
      setActiveRoomCode(data.code);
    } catch {
      setLobbyError('Unable to reach the sync server.');
    } finally {
      setIsSubmittingLobby(false);
    }
  };

  const handleJoinRoom = async (params: { code: string; userName: string }) => {
    setLobbyError(null);
    if (params.code.length < 4) {
      setLobbyError('Enter a valid 6-character room code.');
      return;
    }
    setIsSubmittingLobby(true);
    try {
      localStorage.setItem('resonance_user_name', params.userName);
      setUserName(params.userName);
      const res = await fetch(`/api/rooms/${params.code}`);
      if (!res.ok) {
        setLobbyError(`Room ${params.code} was not found.`);
        return;
      }
      window.history.replaceState({}, '', `/?room=${params.code}`);
      setActiveRoomCode(params.code);
    } catch {
      setLobbyError('Unable to verify room code.');
    } finally {
      setIsSubmittingLobby(false);
    }
  };

  const handleLeaveRoom = () => {
    setActiveRoomCode(null);
    window.history.replaceState({}, '', '/');
  };

  const handleStepTrack = (direction: -1 | 1) => {
    if (!room || room.queue.length === 0) return;
    const idx = activeItem ? room.queue.findIndex((q) => q.id === activeItem.id) : 0;
    const nextIdx = (idx + direction + room.queue.length) % room.queue.length;
    const target = room.queue[nextIdx];
    if (target) {
      sendPlaybackCommand({ action: 'select', mediaId: target.id });
    }
  };

  const handleShareHeaderInvite = () => {
    if (!activeRoomCode) return;
    setQrInviteOpen(true);
  };

  const handleCatalogAddAndPlay = useCallback(
    (item: MediaItem, playNow: boolean) => {
      addMediaToQueue(item);
      if (playNow) {
        sendPlaybackCommand({ action: 'select', mediaId: item.id });
        setMobileView('stage');
      } else {
        showToast(`Added "${item.title}" to queue`);
      }
    },
    [addMediaToQueue, sendPlaybackCommand, showToast]
  );

  return (
    <div className="min-h-screen bg-[#0B0C0F] text-[#F4F4F6]">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 border-b border-white/8 bg-[#0B0C0F]/90 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-[1440px] items-center justify-between gap-8 px-4 sm:px-8">
          {/* Zone 1: Single-element Brand Wordmark */}
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              if (activeRoomCode) handleLeaveRoom();
            }}
            className="font-display text-lg font-bold tracking-tight text-[#F4F4F6] whitespace-nowrap shrink-0"
          >
            Resonance
          </a>

          {/* Zone 2: Clean Single-Line Navigation Links */}
          {activeRoomCode && room ? (
            <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-[#9CA3AF]">
              <button
                type="button"
                onClick={() => setActiveRackTab('discover')}
                className={`transition hover:text-white whitespace-nowrap shrink-0 ${
                  activeRackTab === 'discover' ? 'text-amber-400' : ''
                }`}
              >
                Music
              </button>
              <button
                type="button"
                onClick={() => setActiveRackTab('queue')}
                className={`transition hover:text-white whitespace-nowrap shrink-0 ${
                  activeRackTab === 'queue' ? 'text-amber-400' : ''
                }`}
              >
                Queue
              </button>
              <button
                type="button"
                onClick={() => setActiveRackTab('spatial')}
                className={`transition hover:text-white whitespace-nowrap shrink-0 ${
                  activeRackTab === 'spatial' ? 'text-amber-400' : ''
                }`}
              >
                Spatial
              </button>
              <button
                type="button"
                onClick={() => setActiveRackTab('room')}
                className={`transition hover:text-white whitespace-nowrap shrink-0 ${
                  activeRackTab === 'room' ? 'text-amber-400' : ''
                }`}
              >
                Room
              </button>
              <button
                type="button"
                onClick={handleLeaveRoom}
                className="transition hover:text-rose-400 whitespace-nowrap shrink-0"
              >
                Leave
              </button>
            </nav>
          ) : (
            <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-[#9CA3AF]">
              <a href="#capabilities" className="transition hover:text-white whitespace-nowrap shrink-0">
                Clock Sync
              </a>
              <a href="#capabilities" className="transition hover:text-white whitespace-nowrap shrink-0">
                Spatial Audio
              </a>
              <a href="#capabilities" className="transition hover:text-white whitespace-nowrap shrink-0">
                Watch Party
              </a>
              <a href="#capabilities" className="transition hover:text-white whitespace-nowrap shrink-0">
                Windows &amp; Android
              </a>
            </nav>
          )}

          {/* Zone 3: Single Primary Action */}
          <div className="flex items-center shrink-0">
            {activeRoomCode ? (
              <button
                type="button"
                onClick={handleShareHeaderInvite}
                className="inline-flex items-center gap-2 rounded-lg bg-amber-500 px-4 py-2 text-sm font-semibold text-neutral-950 transition hover:bg-amber-400 whitespace-nowrap shrink-0 min-h-[40px]"
              >
                <Share2 className="h-4 w-4 shrink-0" />
                <span>Share Invite</span>
              </button>
            ) : (
              <PWAInstallButton variant="header" />
            )}
          </div>
        </div>
      </header>

      {/* Main View: Lobby or Active Sync Studio */}
      {!activeRoomCode ? (
        <LobbyView
          defaultUserName={userName}
          initialJoinCode={joinCodePrompt}
          onCreateRoom={handleCreateRoom}
          onJoinRoom={handleJoinRoom}
          lobbyError={lobbyError}
          isSubmitting={isSubmittingLobby}
        />
      ) : !room ? (
        <main className="mx-auto flex max-w-[1440px] flex-col items-center justify-center px-4 py-24 text-center">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-amber-500 border-t-transparent" />
          <p className="mt-4 text-sm text-[#9CA3AF]">
            Calibrating studio clock and joining room {activeRoomCode}...
          </p>
          <button
            type="button"
            onClick={handleLeaveRoom}
            className="mt-6 rounded-xl border border-white/12 px-4 py-2 text-xs text-[#D1D5DB] hover:bg-white/5"
          >
            Back to Lobby
          </button>
        </main>
      ) : (
        <main className="mx-auto w-full max-w-[1440px] px-4 pt-5 pb-24 sm:px-8 lg:pb-10">
          {/* Room Context Strip */}
          <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#9CA3AF]">
                {connectionState === 'connected' && (
                  <span className="inline-flex items-center gap-1.5 text-emerald-400 font-medium">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                    Live Sync
                  </span>
                )}
                {connectionState !== 'connected' && (
                  <span className="text-amber-400 font-medium">Reconnecting</span>
                )}
                <span aria-hidden="true">·</span>
                <span className="font-mono-tabular">Room {room.code}</span>
                <span aria-hidden="true">·</span>
                <span>{room.mode === 'movie' ? 'Cinema Party' : 'Listening Party'}</span>
                <span aria-hidden="true">·</span>
                <span>{room.participants.length} connected</span>
              </div>
              <h1 className="mt-1 truncate font-display text-2xl font-bold text-[#F4F4F6]">
                {room.name}
              </h1>
            </div>

            <button
              type="button"
              onClick={handleLeaveRoom}
              className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-[#111318] px-3.5 py-2 text-xs font-medium text-[#D1D5DB] transition hover:bg-white/5 md:hidden min-h-[40px]"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Leave</span>
            </button>
          </div>

          {/* Desktop 1440px Split Studio + Mobile Responsive Panels */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Stage Column */}
            <div className={`lg:col-span-8 ${mobileView !== 'stage' ? 'hidden lg:block' : 'block'}`}>
              <MediaStage
                activeItem={activeItem}
                queue={room.queue}
                playback={room.playback}
                mediaRef={mediaRef}
                canControl={canControl}
                isHost={isHost}
                hostLocked={room.hostLocked}
                autoplayBlocked={autoplayBlocked}
                latencyMs={telemetry.latencyMs}
                driftMs={telemetry.driftMs}
                spatialReady={spatialReady}
                liveBroadcast={room.liveBroadcast || null}
                isBroadcasting={isBroadcasting}
                livePeerState={livePeerState}
                liveAudioBlocked={liveAudioBlocked}
                liveVolume={liveVolume}
                liveMuted={liveMuted}
                isRecordingStream={isRecordingStream}
                recordingSec={recordingSec}
                isSavingCapture={isSavingCapture}
                canRecordStream={canRecordStream}
                onUnlockAutoplay={unlockAutoplay}
                onResumeLiveAudio={() => {
                  void resumeLiveAudio();
                }}
                onLiveVolumeChange={setLiveVolume}
                onLiveMutedChange={setLiveMuted}
                onStopBroadcast={stopBroadcast}
                onStartRecording={startCaptureRecording}
                onStopAndStoreRecording={() => {
                  void stopAndStoreCapture(undefined, false);
                }}
                onPlayPause={(shouldPlay, curTime) => {
                  sendPlaybackCommand({
                    action: shouldPlay ? 'play' : 'pause',
                    timeSec: curTime,
                  });
                }}
                onSeek={(targetSec) => {
                  sendPlaybackCommand({ action: 'seek', timeSec: targetSec });
                }}
                onRateChange={(rate) => {
                  sendPlaybackCommand({ action: 'rate', playbackRate: rate });
                }}
                onStepTrack={handleStepTrack}
                onMediaAttached={handleMediaAttached}
                onMediaReady={reconcileMediaReady}
              />
            </div>

            {/* Studio Control Rack */}
            <aside
              className={`rounded-2xl border border-white/8 bg-[#111318] p-5 lg:col-span-4 ${
                mobileView === 'stage' ? 'hidden lg:block' : 'block'
              }`}
            >
              {/* Desktop Panel Switcher */}
              <div className="mb-5 hidden lg:grid grid-cols-4 gap-1 rounded-xl border border-white/8 bg-[#0B0C0F] p-1">
                <button
                  type="button"
                  onClick={() => setActiveRackTab('discover')}
                  className={`rounded-lg py-2 text-xs font-medium transition ${
                    activeRackTab === 'discover'
                      ? 'bg-[#1D212A] text-amber-300'
                      : 'text-[#9CA3AF] hover:text-white'
                  }`}
                >
                  Music
                </button>
                <button
                  type="button"
                  onClick={() => setActiveRackTab('queue')}
                  className={`rounded-lg py-2 text-xs font-medium transition ${
                    activeRackTab === 'queue'
                      ? 'bg-[#1D212A] text-amber-300'
                      : 'text-[#9CA3AF] hover:text-white'
                  }`}
                >
                  Queue
                </button>
                <button
                  type="button"
                  onClick={() => setActiveRackTab('spatial')}
                  className={`rounded-lg py-2 text-xs font-medium transition ${
                    activeRackTab === 'spatial'
                      ? 'bg-[#1D212A] text-amber-300'
                      : 'text-[#9CA3AF] hover:text-white'
                  }`}
                >
                  Spatial
                </button>
                <button
                  type="button"
                  onClick={() => setActiveRackTab('room')}
                  className={`rounded-lg py-2 text-xs font-medium transition ${
                    activeRackTab === 'room'
                      ? 'bg-[#1D212A] text-amber-300'
                      : 'text-[#9CA3AF] hover:text-white'
                  }`}
                >
                  Room ({room.participants.length})
                </button>
              </div>

              {activeRackTab === 'discover' && (
                <MusicBrowserPanel
                  userName={userName}
                  canControl={canControl}
                  onAddAndPlay={handleCatalogAddAndPlay}
                  liveSlot={
                    <LiveStreamCard
                      userName={userName}
                      canControl={canControl}
                      isHost={isHost}
                      liveBroadcast={room.liveBroadcast || null}
                      isBroadcasting={isBroadcasting}
                      broadcastKind={broadcastKind}
                      inputLevel={inputLevel}
                      liveError={liveError}
                      isRecordingStream={isRecordingStream}
                      recordingSec={recordingSec}
                      isSavingCapture={isSavingCapture}
                      canRecordStream={canRecordStream}
                      activeItem={activeItem}
                      onStartBroadcast={(kind) => {
                        void startBroadcast(kind);
                      }}
                      onStopBroadcast={stopBroadcast}
                      onStartRecording={startCaptureRecording}
                      onStopAndStoreRecording={stopAndStoreCapture}
                      onUseStoredStream={(item, playNow) => {
                        if (room.liveBroadcast && (isBroadcasting || isHost)) {
                          stopBroadcast();
                        }
                        handleCatalogAddAndPlay(item, playNow);
                      }}
                    />
                  }
                />
              )}

              {activeRackTab === 'queue' && (
                <QueuePanel
                  queue={room.queue}
                  activeMediaId={room.playback.activeMediaId}
                  userName={userName}
                  canControl={canControl}
                  onSelectMedia={(mediaId) => {
                    sendPlaybackCommand({ action: 'select', mediaId });
                    setMobileView('stage');
                  }}
                  onAddMedia={addMediaToQueue}
                  onRemoveMedia={removeMediaFromQueue}
                />
              )}

              {activeRackTab === 'spatial' && (
                <SpatialConsole
                  settings={spatialSettings}
                  spatialReady={spatialReady}
                  onChange={handleSpatialChange}
                />
              )}

              {activeRackTab === 'room' && (
                <RoomMembersPanel
                  roomCode={room.code}
                  participants={room.participants}
                  messages={room.messages}
                  clientId={clientId}
                  isHost={isHost}
                  hostLocked={room.hostLocked}
                  onToggleLock={toggleHostLock}
                  onTransferHost={transferHost}
                  onSendChat={sendChatMessage}
                  onOpenQrInvite={() => setQrInviteOpen(true)}
                />
              )}
            </aside>
          </div>

          {/* Mobile Fixed Bottom Thumb-Zone Tab Bar (< lg) */}
          <nav
            aria-label="Mobile studio navigation"
            className="fixed bottom-0 left-0 right-0 z-40 grid h-16 grid-cols-5 border-t border-white/10 bg-[#0B0C0F]/95 backdrop-blur-md pb-safe lg:hidden"
          >
            <button
              type="button"
              onClick={() => setMobileView('stage')}
              className={`flex flex-col items-center justify-center gap-1 min-h-[44px] ${
                mobileView === 'stage' ? 'text-amber-400' : 'text-[#9CA3AF]'
              }`}
            >
              <Radio className="h-5 w-5" />
              <span className="text-[10px] font-medium">Stage</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveRackTab('discover');
                setMobileView('rack');
              }}
              className={`flex flex-col items-center justify-center gap-1 min-h-[44px] ${
                mobileView === 'rack' && activeRackTab === 'discover' ? 'text-amber-400' : 'text-[#9CA3AF]'
              }`}
            >
              <Disc3 className="h-5 w-5" />
              <span className="text-[10px] font-medium">Music</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveRackTab('queue');
                setMobileView('rack');
              }}
              className={`flex flex-col items-center justify-center gap-1 min-h-[44px] ${
                mobileView === 'rack' && activeRackTab === 'queue' ? 'text-amber-400' : 'text-[#9CA3AF]'
              }`}
            >
              <ListMusic className="h-5 w-5" />
              <span className="text-[10px] font-medium">Queue</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveRackTab('spatial');
                setMobileView('rack');
              }}
              className={`flex flex-col items-center justify-center gap-1 min-h-[44px] ${
                mobileView === 'rack' && activeRackTab === 'spatial' ? 'text-amber-400' : 'text-[#9CA3AF]'
              }`}
            >
              <Headphones className="h-5 w-5" />
              <span className="text-[10px] font-medium">Spatial</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveRackTab('room');
                setMobileView('rack');
              }}
              className={`flex flex-col items-center justify-center gap-1 min-h-[44px] ${
                mobileView === 'rack' && activeRackTab === 'room' ? 'text-amber-400' : 'text-[#9CA3AF]'
              }`}
            >
              <Users className="h-5 w-5" />
              <span className="text-[10px] font-medium">Room</span>
            </button>
          </nav>
        </main>
      )}

      {/* Non-intrusive Toast Notification */}
      {toastMsg && (
        <div
          role="status"
          className="fixed bottom-20 right-4 z-50 rounded-xl border border-white/12 bg-[#171A21]/95 px-4 py-2.5 text-xs font-medium text-[#F4F4F6] shadow-xl backdrop-blur-md lg:bottom-6"
        >
          {toastMsg}
        </div>
      )}

      {activeRoomCode && (
        <QrInviteModal
          roomCode={activeRoomCode}
          isOpen={qrInviteOpen}
          onClose={() => setQrInviteOpen(false)}
          onCopied={showToast}
        />
      )}

      <OfflineIndicator />
    </div>
  );
}
