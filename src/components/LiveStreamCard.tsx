import React, { useEffect, useState } from 'react';
import {
  Bookmark,
  Circle,
  Disc3,
  Loader2,
  Mic,
  MonitorSpeaker,
  Play,
  Plus,
  Radio,
  Square,
  Trash2,
} from 'lucide-react';
import type { LiveBroadcastState, MediaItem } from '../types';

const STREAM_STORE_KEY = 'resonance_audio_stream_store_v1';

function loadStoredStreams(): MediaItem[] {
  try {
    const raw = localStorage.getItem(STREAM_STORE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as MediaItem[]) : [];
  } catch {
    return [];
  }
}

function saveStoredStreams(items: MediaItem[]): void {
  try {
    localStorage.setItem(STREAM_STORE_KEY, JSON.stringify(items.slice(0, 24)));
  } catch {
    // Ignore storage quota errors
  }
}

function formatRecTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

interface LiveStreamCardProps {
  userName: string;
  canControl: boolean;
  isHost: boolean;
  liveBroadcast: LiveBroadcastState | null;
  isBroadcasting: boolean;
  broadcastKind: 'system' | 'mic' | null;
  inputLevel: number;
  liveError: string | null;
  isRecordingStream: boolean;
  recordingSec: number;
  isSavingCapture: boolean;
  canRecordStream: boolean;
  activeItem: MediaItem | null;
  onStartBroadcast: (kind: 'system' | 'mic') => void;
  onStopBroadcast: () => void;
  onStartRecording: () => void;
  onStopAndStoreRecording: (customTitle?: string, playNow?: boolean) => Promise<MediaItem | null>;
  onUseStoredStream: (item: MediaItem, playNow: boolean) => void;
}

export const LiveStreamCard: React.FC<LiveStreamCardProps> = ({
  userName,
  canControl,
  isHost,
  liveBroadcast,
  isBroadcasting,
  broadcastKind,
  inputLevel,
  liveError,
  isRecordingStream,
  recordingSec,
  isSavingCapture,
  canRecordStream,
  activeItem,
  onStartBroadcast,
  onStopBroadcast,
  onStartRecording,
  onStopAndStoreRecording,
  onUseStoredStream,
}) => {
  const [storedStreams, setStoredStreams] = useState<MediaItem[]>(loadStoredStreams);
  const [clipTitle, setClipTitle] = useState('');
  const [showStoreForm, setShowStoreForm] = useState(false);
  const [customStreamUrl, setCustomStreamUrl] = useState('');
  const [customStreamTitle, setCustomStreamTitle] = useState('');
  const [storeError, setStoreError] = useState<string | null>(null);
  const [isAddingStream, setIsAddingStream] = useState(false);

  const persistStore = (next: MediaItem[]) => {
    setStoredStreams(next);
    saveStoredStreams(next);
  };

  useEffect(() => {
    saveStoredStreams(storedStreams);
  }, [storedStreams]);

  const handleStopAndSaveClip = async () => {
    const saved = await onStopAndStoreRecording(clipTitle.trim() || undefined, false);
    if (saved) {
      setClipTitle('');
      const deduped = [saved, ...storedStreams.filter((s) => s.streamUrl !== saved.streamUrl)];
      persistStore(deduped);
    }
  };

  const handleSaveActiveToStore = () => {
    if (!activeItem || activeItem.kind !== 'audio') return;
    if (storedStreams.some((s) => s.streamUrl === activeItem.streamUrl)) return;
    persistStore([{ ...activeItem, addedAt: Date.now() }, ...storedStreams]);
  };

  const handleAddStreamToStore = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customStreamUrl.trim()) return;
    setStoreError(null);
    setIsAddingStream(true);
    try {
      const res = await fetch('/api/media/validate-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: customStreamUrl.trim(),
          title: customStreamTitle.trim(),
          kind: 'audio',
          addedBy: userName,
        }),
      });
      const data = (await res.json()) as { item?: MediaItem; error?: string };
      if (!res.ok || !data.item) {
        setStoreError(data.error || 'Could not validate audio stream URL.');
        return;
      }
      const next = [data.item, ...storedStreams.filter((s) => s.streamUrl !== data.item!.streamUrl)];
      persistStore(next);
      setCustomStreamUrl('');
      setCustomStreamTitle('');
      setShowStoreForm(false);
    } catch {
      setStoreError('Unable to reach server to validate stream URL.');
    } finally {
      setIsAddingStream(false);
    }
  };

  const activeAlreadyStored = Boolean(
    activeItem &&
      activeItem.kind === 'audio' &&
      storedStreams.some((s) => s.streamUrl === activeItem.streamUrl)
  );

  return (
    <div className="space-y-3">
      {/* Live Device Audio Capture Card */}
      <div className="rounded-xl border border-white/8 bg-[#0B0C0F] p-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Radio className={`h-4 w-4 shrink-0 ${liveBroadcast ? 'text-amber-400' : 'text-[#9CA3AF]'}`} />
            <span className="truncate text-xs font-semibold text-[#F4F4F6]">
              Stream Live Audio (PC / Mobile)
            </span>
          </div>
          {liveBroadcast && (
            <span className="font-mono-tabular text-[11px] font-medium text-amber-400 whitespace-nowrap shrink-0">
              {isBroadcasting ? 'Broadcasting' : 'Live Active'}
            </span>
          )}
        </div>

        {isBroadcasting ? (
          <div className="mt-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2 text-xs text-[#D1D5DB]">
              <span className="truncate">
                {broadcastKind === 'system' ? 'PC System / Tab' : 'Device Mic / Line-In'} ·{' '}
                {liveBroadcast?.sourceLabel || 'Live Input'}
              </span>
              <span className="font-mono-tabular text-[11px] text-[#9CA3AF] shrink-0">
                {Math.round(inputLevel * 100)}%
              </span>
            </div>

            <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
              <div
                className="h-full bg-amber-500 transition-all duration-75"
                style={{ width: `${Math.max(4, Math.round(inputLevel * 100))}%` }}
              />
            </div>

            {/* Record & Store Live Stream to Jam Vault */}
            {canRecordStream && (
              <div className="rounded-lg border border-white/8 bg-[#111318] p-2.5 space-y-2">
                {isRecordingStream ? (
                  <>
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="inline-flex items-center gap-1.5 font-medium text-rose-400">
                        <Circle className="h-2.5 w-2.5 fill-current" />
                        Recording Clip
                      </span>
                      <span className="font-mono-tabular text-[#D1D5DB]">
                        {formatRecTime(recordingSec)}
                      </span>
                    </div>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={clipTitle}
                        onChange={(e) => setClipTitle(e.target.value)}
                        placeholder="Clip name (optional)"
                        className="min-w-0 flex-1 rounded-lg border border-white/10 bg-[#0B0C0F] px-2.5 py-1.5 text-xs text-[#F4F4F6] placeholder-[#6B7280] focus:border-amber-500 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          void handleStopAndSaveClip();
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-neutral-950 transition hover:bg-amber-400 whitespace-nowrap shrink-0 min-h-[36px]"
                      >
                        <Square className="h-3 w-3 fill-current" />
                        <span>Store to Jam</span>
                      </button>
                    </div>
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={isSavingCapture}
                    onClick={onStartRecording}
                    className="flex w-full items-center justify-center gap-2 rounded-lg border border-white/10 bg-[#171A21] px-3 py-2 text-xs font-medium text-[#F4F4F6] transition hover:bg-white/10 disabled:opacity-50 min-h-[40px]"
                  >
                    {isSavingCapture ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400" />
                        <span>Storing clip in Jam Vault...</span>
                      </>
                    ) : (
                      <>
                        <Circle className="h-3.5 w-3.5 text-rose-400" />
                        <span>Record Stream &amp; Store to Jam</span>
                      </>
                    )}
                  </button>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={onStopBroadcast}
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-rose-500/40 bg-rose-500/15 px-3.5 py-2 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/25 min-h-[44px]"
            >
              <Square className="h-3.5 w-3.5 fill-current" />
              <span>Stop Live Stream</span>
            </button>
          </div>
        ) : liveBroadcast ? (
          <div className="mt-2.5 space-y-2.5">
            <p className="text-xs text-[#9CA3AF]">
              {liveBroadcast.broadcasterName} is streaming{' '}
              <span className="text-[#F4F4F6] font-medium">{liveBroadcast.sourceLabel}</span> into the 3D stage.
            </p>
            <div className="flex flex-wrap gap-2">
              {canControl && canRecordStream && (
                isRecordingStream ? (
                  <button
                    type="button"
                    onClick={() => {
                      void handleStopAndSaveClip();
                    }}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-amber-500 px-3 py-2 text-xs font-semibold text-neutral-950 transition hover:bg-amber-400 min-h-[44px]"
                  >
                    <Square className="h-3.5 w-3.5 fill-current" />
                    <span>Save Clip ({formatRecTime(recordingSec)})</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={isSavingCapture}
                    onClick={onStartRecording}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-[#171A21] px-3 py-2 text-xs font-medium text-[#F4F4F6] transition hover:bg-white/10 disabled:opacity-50 min-h-[44px]"
                  >
                    {isSavingCapture ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400" />
                    ) : (
                      <Circle className="h-3.5 w-3.5 text-rose-400" />
                    )}
                    <span>{isSavingCapture ? 'Saving...' : 'Capture to Jam'}</span>
                  </button>
                )
              )}

              {isHost && (
                <button
                  type="button"
                  onClick={onStopBroadcast}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/15 px-3.5 py-2 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/25 min-h-[44px]"
                >
                  <Square className="h-3.5 w-3.5 fill-current" />
                  <span>End Stream</span>
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="mt-2.5 space-y-2.5">
            <p className="text-[11px] leading-relaxed text-[#9CA3AF]">
              Stream Spotify, YouTube, or any audio directly from your PC or phone mic into the room&apos;s 3D stage.
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={!canControl}
                onClick={() => onStartBroadcast('system')}
                className="flex items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-[#171A21] px-3 py-2.5 text-xs font-medium text-[#F4F4F6] transition hover:border-amber-500/40 hover:bg-[#1D212A] disabled:opacity-40 whitespace-nowrap min-h-[44px]"
              >
                <MonitorSpeaker className="h-4 w-4 text-amber-400 shrink-0" />
                <span>PC Audio</span>
              </button>
              <button
                type="button"
                disabled={!canControl}
                onClick={() => onStartBroadcast('mic')}
                className="flex items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-[#171A21] px-3 py-2.5 text-xs font-medium text-[#F4F4F6] transition hover:border-amber-500/40 hover:bg-[#1D212A] disabled:opacity-40 whitespace-nowrap min-h-[44px]"
              >
                <Mic className="h-4 w-4 text-amber-400 shrink-0" />
                <span>Mobile / Mic</span>
              </button>
            </div>
          </div>
        )}

        {liveError && (
          <p role="alert" className="mt-2.5 text-xs font-medium text-rose-400">
            {liveError}
          </p>
        )}
      </div>

      {/* Audio Stream Store (Saved Streams & Captured Clips for Jam) */}
      <div className="rounded-xl border border-white/8 bg-[#0B0C0F] p-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Bookmark className="h-4 w-4 text-amber-400 shrink-0" />
            <span className="truncate text-xs font-semibold text-[#F4F4F6]">
              Audio Stream Store
            </span>
            <span className="font-mono-tabular text-[11px] text-[#6B7280]">
              {storedStreams.length}
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {activeItem && activeItem.kind === 'audio' && !activeAlreadyStored && (
              <button
                type="button"
                onClick={handleSaveActiveToStore}
                className="rounded-lg border border-white/10 bg-[#171A21] px-2.5 py-1 text-[11px] font-medium text-[#D1D5DB] transition hover:text-white whitespace-nowrap"
              >
                Save Playing
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setStoreError(null);
                setShowStoreForm((prev) => !prev);
              }}
              className="rounded-lg border border-white/10 bg-[#171A21] px-2.5 py-1 text-[11px] font-medium text-amber-300 transition hover:bg-white/10 whitespace-nowrap"
            >
              {showStoreForm ? 'Close' : '+ Save URL'}
            </button>
          </div>
        </div>

        {showStoreForm && (
          <form onSubmit={handleAddStreamToStore} className="mt-2.5 space-y-2">
            <input
              type="url"
              required
              value={customStreamUrl}
              onChange={(e) => setCustomStreamUrl(e.target.value)}
              placeholder="https://... or http://192.168.1.50:8000/stream.mp3"
              className="w-full rounded-lg border border-white/10 bg-[#111318] px-3 py-2 text-xs text-[#F4F4F6] placeholder-[#6B7280] focus:border-amber-500 focus:outline-none min-h-[38px]"
            />
            <div className="flex gap-2">
              <input
                type="text"
                value={customStreamTitle}
                onChange={(e) => setCustomStreamTitle(e.target.value)}
                placeholder="Stream name (e.g. Lofi Radio)"
                className="min-w-0 flex-1 rounded-lg border border-white/10 bg-[#111318] px-3 py-2 text-xs text-[#F4F4F6] placeholder-[#6B7280] focus:border-amber-500 focus:outline-none min-h-[38px]"
              />
              <button
                type="submit"
                disabled={isAddingStream || !customStreamUrl.trim()}
                className="rounded-lg bg-amber-500 px-3 text-xs font-semibold text-neutral-950 transition hover:bg-amber-400 disabled:opacity-50 whitespace-nowrap shrink-0 min-h-[38px]"
              >
                {isAddingStream ? 'Saving...' : 'Store'}
              </button>
            </div>
            {storeError && (
              <p role="alert" className="text-xs text-rose-400">
                {storeError}
              </p>
            )}
          </form>
        )}

        {storedStreams.length === 0 ? (
          <p className="mt-2 text-[11px] text-[#6B7280]">
            Record a live PC/mobile stream clip or save a stream URL here for instant one-tap Jam playback.
          </p>
        ) : (
          <ul className="mt-2.5 max-h-40 divide-y divide-white/8 overflow-y-auto rounded-lg border border-white/8 bg-[#111318]">
            {storedStreams.map((item) => (
              <li key={item.id} className="flex items-center gap-2 px-2.5 py-2">
                <Disc3 className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-medium text-[#F4F4F6]">{item.title}</p>
                  <p className="truncate text-[10px] text-[#9CA3AF]">{item.subtitle}</p>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    disabled={!canControl}
                    onClick={() => onUseStoredStream({ ...item, addedAt: Date.now() }, false)}
                    title="Add to Jam queue"
                    aria-label={`Add ${item.title} to Jam queue`}
                    className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-[#171A21] text-[#D1D5DB] hover:text-white disabled:opacity-40"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={!canControl}
                    onClick={() => onUseStoredStream({ ...item, addedAt: Date.now() }, true)}
                    title="Use in Jam now"
                    aria-label={`Use ${item.title} in Jam now`}
                    className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-500 text-neutral-950 hover:bg-amber-400 disabled:opacity-40"
                  >
                    <Play className="h-3.5 w-3.5 fill-current translate-x-0.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => persistStore(storedStreams.filter((s) => s.id !== item.id))}
                    title="Remove from Stream Store"
                    aria-label={`Remove ${item.title} from Stream Store`}
                    className="flex h-8 w-8 items-center justify-center rounded-lg text-[#6B7280] hover:text-rose-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
};
