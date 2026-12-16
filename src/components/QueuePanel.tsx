import React, { useEffect, useRef, useState } from 'react';
import { Film, Link2, Music, Plus, Trash2, UploadCloud } from 'lucide-react';
import type { MediaItem } from '../types';

interface QueuePanelProps {
  queue: MediaItem[];
  activeMediaId: string | null;
  userName: string;
  canControl: boolean;
  onSelectMedia: (mediaId: string) => void;
  onAddMedia: (item: MediaItem) => void;
  onRemoveMedia: (mediaId: string) => void;
}

export const QueuePanel: React.FC<QueuePanelProps> = ({
  queue,
  activeMediaId,
  userName,
  canControl,
  onSelectMedia,
  onAddMedia,
  onRemoveMedia,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [urlInput, setUrlInput] = useState('');
  const [urlTitle, setUrlTitle] = useState('');
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [lanNotice, setLanNotice] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isAddingUrl, setIsAddingUrl] = useState(false);
  const [demoItems, setDemoItems] = useState<MediaItem[]>([]);

  useEffect(() => {
    fetch('/api/demo-catalog')
      .then((res) => (res.ok ? res.json() : { items: [] }))
      .then((data: { items?: MediaItem[] }) => {
        if (Array.isArray(data.items)) setDemoItems(data.items);
      })
      .catch(() => {
        // Ignore transient catalog fetch failure
      });
  }, []);

  const uploadFile = (file: File) => {
    if (!canControl) {
      setStatusError('Queue editing is locked by the host.');
      return;
    }
    setStatusError(null);
    setUploadProgress(0);

    const formData = new FormData();
    formData.append('file', file);
    formData.append('addedBy', userName);

    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/media/upload');

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable) {
        setUploadProgress(Math.round((ev.loaded / ev.total) * 100));
      }
    };

    xhr.onload = () => {
      setUploadProgress(null);
      try {
        const data = JSON.parse(xhr.responseText) as { item?: MediaItem; error?: string };
        if (xhr.status >= 200 && xhr.status < 300 && data.item) {
          onAddMedia(data.item);
        } else {
          setStatusError(data.error || 'Upload failed.');
        }
      } catch {
        setStatusError('Upload response could not be parsed.');
      }
    };

    xhr.onerror = () => {
      setUploadProgress(null);
      setStatusError('Network error while uploading media file.');
    };

    xhr.send(formData);
  };

  const handleAddUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canControl) {
      setStatusError('Queue editing is locked by the host.');
      return;
    }
    if (!urlInput.trim()) return;
    setStatusError(null);
    setLanNotice(null);
    setIsAddingUrl(true);

    try {
      const res = await fetch('/api/media/validate-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: urlInput.trim(),
          title: urlTitle.trim(),
          addedBy: userName,
        }),
      });
      const data = (await res.json()) as { item?: MediaItem; isPrivateLan?: boolean; error?: string };
      if (!res.ok || !data.item) {
        setStatusError(data.error || 'Unable to load stream URL.');
      } else {
        if (
          data.isPrivateLan &&
          window.location.protocol === 'https:' &&
          data.item.streamUrl.startsWith('http://')
        ) {
          setLanNotice(
            'Added local HTTP stream. Friends joining over an HTTPS tunnel may need an HTTPS URL or file upload instead.'
          );
        }
        onAddMedia(data.item);
        setUrlInput('');
        setUrlTitle('');
      }
    } catch {
      setStatusError('Failed to validate media URL.');
    } finally {
      setIsAddingUrl(false);
    }
  };

  const availableDemos = demoItems.filter((d) => !queue.some((q) => q.id === d.id));

  return (
    <div className="flex flex-col gap-5">
      {/* Local File Upload Dropzone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          if (canControl) setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          const file = e.dataTransfer.files?.[0];
          if (file) uploadFile(file);
        }}
        className={`rounded-xl border border-dashed p-4 transition ${
          isDragging
            ? 'border-amber-400 bg-amber-500/10'
            : 'border-white/12 bg-[#0B0C0F]'
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept="audio/*,video/*,.mp3,.wav,.flac,.m4a,.ogg,.mp4,.webm,.mov"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) uploadFile(file);
            e.target.value = '';
          }}
        />
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-medium text-[#F4F4F6]">Upload Local Music or Movie</p>
            <p className="mt-0.5 text-xs text-[#9CA3AF]">
              MP3, WAV, FLAC, M4A, MP4, WebM · Byte-range streamed
            </p>
          </div>
          <button
            type="button"
            disabled={!canControl || uploadProgress !== null}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-2 rounded-lg bg-[#1D212A] px-3.5 py-2 text-xs font-medium text-[#F4F4F6] transition hover:bg-white/15 disabled:opacity-40 whitespace-nowrap shrink-0 min-h-[40px]"
          >
            <UploadCloud className="h-4 w-4 text-amber-400" />
            <span>Browse</span>
          </button>
        </div>

        {uploadProgress !== null && (
          <div className="mt-3">
            <div className="flex justify-between text-xs text-[#9CA3AF]">
              <span>Uploading to studio vault...</span>
              <span className="font-mono-tabular">{uploadProgress}%</span>
            </div>
            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
              <div
                className="h-full bg-amber-500 transition-all duration-150"
                style={{ width: `${uploadProgress}%` }}
              />
            </div>
          </div>
        )}
      </div>

      {/* Direct Stream URL Form */}
      <form onSubmit={handleAddUrl} className="space-y-2.5">
        <label htmlFor="direct-media-url" className="block text-xs font-medium text-[#9CA3AF]">
          Direct or Local Network Media URL
        </label>
        <div className="flex gap-2">
          <div className="relative flex-1">
            <Link2 className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B7280]" />
            <input
              id="direct-media-url"
              type="url"
              disabled={!canControl}
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="http://192.168.1.50:8080/movie.mp4 or https://..."
              className="w-full rounded-xl border border-white/10 bg-[#0B0C0F] py-2.5 pl-9 pr-3 text-sm text-[#F4F4F6] placeholder-[#6B7280] focus:border-amber-500 focus:outline-none disabled:opacity-40 min-h-[44px]"
            />
          </div>
          <button
            type="submit"
            disabled={!canControl || isAddingUrl || !urlInput.trim()}
            className="inline-flex items-center justify-center rounded-xl bg-amber-500 px-4 text-sm font-semibold text-neutral-950 transition hover:bg-amber-400 disabled:opacity-40 whitespace-nowrap shrink-0 min-h-[44px]"
          >
            <Plus className="h-4 w-4" />
          </button>
        </div>
        {urlInput.trim().length > 0 && (
          <input
            type="text"
            disabled={!canControl}
            value={urlTitle}
            onChange={(e) => setUrlTitle(e.target.value)}
            placeholder="Optional custom title"
            className="w-full rounded-xl border border-white/10 bg-[#0B0C0F] px-3 py-2 text-xs text-[#F4F4F6] placeholder-[#6B7280] focus:border-amber-500 focus:outline-none"
          />
        )}
      </form>

      {statusError && (
        <p role="alert" className="text-xs font-medium text-rose-400">
          {statusError}
        </p>
      )}
      {lanNotice && (
        <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          {lanNotice}
        </p>
      )}

      {/* Shared Queue List */}
      <div className="border-t border-white/8 pt-4">
        <div className="flex items-center justify-between text-xs text-[#9CA3AF]">
          <span className="font-medium text-[#F4F4F6]">Up Next Queue</span>
          <span className="font-mono-tabular">{queue.length} items</span>
        </div>

        {queue.length === 0 ? (
          <p className="mt-4 rounded-xl border border-white/8 bg-[#0B0C0F] p-4 text-center text-xs text-[#9CA3AF]">
            Queue is empty. Upload a file or add a demo track below.
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-white/8 rounded-xl border border-white/8 bg-[#0B0C0F]">
            {queue.map((item) => {
              const isActive = item.id === activeMediaId;
              return (
                <li key={item.id} className="flex items-center gap-2 p-2.5">
                  <button
                    type="button"
                    disabled={!canControl}
                    onClick={() => onSelectMedia(item.id)}
                    className="flex min-w-0 flex-1 items-center gap-3 rounded-lg p-1.5 text-left transition hover:bg-white/5 disabled:cursor-default"
                  >
                    <div
                      className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border ${
                        isActive
                          ? 'border-amber-500/60 bg-amber-500/15 text-amber-400'
                          : 'border-white/8 bg-[#171A21] text-[#9CA3AF]'
                      }`}
                    >
                      {item.kind === 'video' ? (
                        <Film className="h-4 w-4" />
                      ) : (
                        <Music className="h-4 w-4" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p
                        className={`truncate text-sm font-medium ${
                          isActive ? 'text-amber-300' : 'text-[#F4F4F6]'
                        }`}
                      >
                        {item.title}
                      </p>
                      <p className="truncate text-xs text-[#9CA3AF]">
                        {item.kind === 'video' ? 'Cinema' : 'Audio'} · {item.addedBy}
                      </p>
                    </div>
                  </button>

                  {canControl && (
                    <button
                      type="button"
                      onClick={() => onRemoveMedia(item.id)}
                      aria-label={`Remove ${item.title}`}
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-[#6B7280] transition hover:bg-white/5 hover:text-rose-400"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Built-in Studio Demo Quick Add */}
      {availableDemos.length > 0 && canControl && (
        <div className="border-t border-white/8 pt-4">
          <p className="text-xs font-medium text-[#9CA3AF]">Studio Vault Samples</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {availableDemos.map((demo) => (
              <button
                key={demo.id}
                type="button"
                onClick={() => onAddMedia({ ...demo, addedAt: Date.now() })}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#0B0C0F] px-3 py-2 text-xs text-[#D1D5DB] transition hover:border-amber-500/40 hover:text-white min-h-[40px]"
              >
                <Plus className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                <span className="truncate max-w-[180px]">{demo.title}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
