import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Copy, Disc3, ExternalLink, Loader2, LogOut, Music2, Play, Plus, Search } from 'lucide-react';
import { isTrustedOAuthOrigin } from '../lib/oauthOrigin';
import type { CatalogTrack, MediaItem, NetworkInfo, SpotifyAuthStatus } from '../types';

interface MusicBrowserPanelProps {
  userName: string;
  canControl: boolean;
  onAddAndPlay: (item: MediaItem, playNow: boolean) => void;
  liveSlot?: React.ReactNode;
}

type CatalogSource = 'audius' | 'itunes' | 'spotify';

const GENRE_FILTERS = ['Trending', 'Lofi', 'Electronic', 'Hip-Hop', 'Synthwave', 'Acoustic'];

function formatDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '00:30';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const MusicBrowserPanel: React.FC<MusicBrowserPanelProps> = ({
  userName,
  canControl,
  onAddAndPlay,
  liveSlot,
}) => {
  const [source, setSource] = useState<CatalogSource>('audius');
  const [query, setQuery] = useState('');
  const [activeGenre, setActiveGenre] = useState('Trending');
  const [tracks, setTracks] = useState<CatalogTrack[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resolvingId, setResolvingId] = useState<string | null>(null);

  const [spotifyStatus, setSpotifyStatus] = useState<SpotifyAuthStatus>({
    configured: false,
    connected: false,
  });
  const [networkInfo, setNetworkInfo] = useState<NetworkInfo | null>(null);
  const [copiedCallback, setCopiedCallback] = useState(false);
  const [connectingSpotify, setConnectingSpotify] = useState(false);
  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const fetchSpotifyStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/auth/spotify/status', { credentials: 'include' });
      if (res.ok) {
        const data = (await res.json()) as SpotifyAuthStatus;
        setSpotifyStatus(data);
      }
    } catch {
      // Ignore transient status error
    }
  }, []);

  useEffect(() => {
    void fetchSpotifyStatus();
    fetch('/api/network-info')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: NetworkInfo | null) => {
        if (data) setNetworkInfo(data);
      })
      .catch(() => {
        // Ignore transient network info error
      });
  }, [fetchSpotifyStatus]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (!isTrustedOAuthOrigin(event.origin)) return;
      if (!popupRef.current || event.source !== popupRef.current) return;
      if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
        stopPolling();
        popupRef.current = null;
        setConnectingSpotify(false);
        setError(null);
        void fetchSpotifyStatus();
      } else if (event.data?.type === 'OAUTH_AUTH_ERROR') {
        stopPolling();
        popupRef.current = null;
        setConnectingSpotify(false);
        setError(String(event.data?.error || 'Spotify authorization failed.'));
      }
    };
    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
      stopPolling();
    };
  }, [fetchSpotifyStatus, stopPolling]);

  const loadCatalog = useCallback(
    async (nextSource: CatalogSource, searchTerm: string) => {
      setError(null);
      if (nextSource === 'spotify') {
        if (!spotifyStatus.connected) {
          setTracks([]);
          return;
        }
        if (!searchTerm.trim()) {
          setTracks([]);
          return;
        }
        setLoading(true);
        try {
          const res = await fetch(`/api/spotify/search?q=${encodeURIComponent(searchTerm.trim())}`, {
            credentials: 'include',
          });
          const data = (await res.json()) as { tracks?: CatalogTrack[]; error?: string };
          if (!res.ok) {
            setError(data.error || 'Spotify search failed.');
            setTracks([]);
          } else {
            setTracks(data.tracks || []);
          }
        } catch {
          setError('Unable to reach Spotify.');
        } finally {
          setLoading(false);
        }
        return;
      }

      setLoading(true);
      try {
        const trimmed = searchTerm.trim();
        const url =
          nextSource === 'audius' && !trimmed
            ? '/api/music/trending'
            : `/api/music/search?q=${encodeURIComponent(trimmed || 'electronic')}&source=${nextSource}`;
        const res = await fetch(url);
        const data = (await res.json()) as { tracks?: CatalogTrack[]; error?: string };
        if (!res.ok) {
          setError(data.error || 'Failed to load catalog.');
          setTracks([]);
        } else {
          setTracks(data.tracks || []);
        }
      } catch {
        setError('Music catalog unavailable.');
      } finally {
        setLoading(false);
      }
    },
    [spotifyStatus.connected]
  );

  useEffect(() => {
    void loadCatalog(source, query);
  }, [source, spotifyStatus.connected]);

  const handleConnectSpotify = async () => {
    setError(null);
    setConnectingSpotify(true);
    try {
      const res = await fetch('/api/auth/spotify/url', { credentials: 'include' });
      const data = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !data.url) {
        setConnectingSpotify(false);
        setError(data.error || 'Spotify OAuth is not configured yet.');
        return;
      }

      const popup = window.open(data.url, 'oauth_popup', 'width=600,height=720');
      if (!popup) {
        setConnectingSpotify(false);
        setError('Please allow popups for this site to connect Spotify.');
        return;
      }

      popupRef.current = popup;
      stopPolling();
      pollTimerRef.current = window.setInterval(async () => {
        if (!popup.closed) return;
        stopPolling();
        popupRef.current = null;
        setConnectingSpotify(false);
        await fetchSpotifyStatus();
      }, 500);
    } catch {
      setConnectingSpotify(false);
      setError('Failed to start Spotify authorization.');
    }
  };

  const handleDisconnectSpotify = async () => {
    try {
      await fetch('/api/auth/spotify/logout', {
        method: 'POST',
        credentials: 'include',
      });
      setSpotifyStatus((prev) => ({ ...prev, connected: false, profile: undefined }));
      setTracks([]);
    } catch {
      // Ignore logout failure
    }
  };

  const handleSelectTrack = async (track: CatalogTrack, playNow: boolean) => {
    if (!canControl) {
      setError('Playback and queue edits are locked by the host.');
      return;
    }
    setError(null);

    let resolvedUrl = track.streamUrl;
    let resolvedDuration = track.durationSec;

    if (track.source === 'spotify') {
      setResolvingId(track.id);
      try {
        const res = await fetch('/api/spotify/resolve-stream', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: track.title,
            artist: track.artist,
            previewUrl: track.streamUrl,
          }),
        });
        const data = (await res.json()) as { streamUrl?: string; durationSec?: number; error?: string };
        if (!res.ok || !data.streamUrl) {
          setError(data.error || 'No playable audio stream found for this Spotify track.');
          return;
        }
        resolvedUrl = data.streamUrl;
        resolvedDuration = data.durationSec || track.durationSec;
      } catch {
        setError('Failed to prepare Spotify track audio.');
        return;
      } finally {
        setResolvingId(null);
      }
    }

    const mediaItem: MediaItem = {
      id: `${track.id}-${Date.now()}`,
      title: track.title,
      subtitle: `${track.artist}${track.album ? ` · ${track.album}` : ''}`,
      kind: 'audio',
      sourceType: track.source === 'spotify' ? 'spotify' : 'catalog',
      streamUrl: resolvedUrl,
      artworkUrl: track.artworkUrl,
      mimeType: track.source === 'itunes' ? 'audio/mp4' : 'audio/mpeg',
      durationSec: resolvedDuration,
      addedBy: userName,
      addedAt: Date.now(),
    };

    onAddAndPlay(mediaItem, playNow);
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setActiveGenre('');
    void loadCatalog(source, query);
  };

  const callbackUrlDisplay =
    networkInfo?.recommendedSpotifyCallbackUrl ||
    (typeof window !== 'undefined' ? `${window.location.origin}/auth/callback` : '/auth/callback');
  const isLocalhostHost =
    typeof window !== 'undefined' && window.location.hostname === 'localhost';
  const loopbackSwitchUrl =
    typeof window !== 'undefined'
      ? `http://127.0.0.1:${window.location.port || '3000'}${window.location.pathname}${window.location.search}`
      : '';

  return (
    <div className="flex flex-col gap-4">
      {liveSlot}
      {/* Source Tabs */}
      <div className="grid grid-cols-3 gap-1 rounded-xl border border-white/8 bg-[#0B0C0F] p-1">
        <button
          type="button"
          onClick={() => setSource('audius')}
          className={`rounded-lg py-2 text-xs font-medium transition whitespace-nowrap ${
            source === 'audius' ? 'bg-[#1D212A] text-amber-300' : 'text-[#9CA3AF] hover:text-white'
          }`}
        >
          Full Tracks
        </button>
        <button
          type="button"
          onClick={() => setSource('itunes')}
          className={`rounded-lg py-2 text-xs font-medium transition whitespace-nowrap ${
            source === 'itunes' ? 'bg-[#1D212A] text-amber-300' : 'text-[#9CA3AF] hover:text-white'
          }`}
        >
          Top Previews
        </button>
        <button
          type="button"
          onClick={() => setSource('spotify')}
          className={`rounded-lg py-2 text-xs font-medium transition whitespace-nowrap ${
            source === 'spotify' ? 'bg-[#1D212A] text-emerald-400' : 'text-[#9CA3AF] hover:text-white'
          }`}
        >
          Spotify
        </button>
      </div>

      {/* Spotify Connection Card when on Spotify tab */}
      {source === 'spotify' && (
        <div className="rounded-xl border border-white/8 bg-[#0B0C0F] p-3.5">
          {spotifyStatus.connected && spotifyStatus.profile ? (
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate text-xs font-semibold text-emerald-400">
                  Connected as {spotifyStatus.profile.displayName}
                </p>
                <p className="text-[11px] text-[#9CA3AF]">
                  Search Spotify tracks below to queue into your synced room
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  void handleDisconnectSpotify();
                }}
                aria-label="Disconnect Spotify"
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-2.5 py-1.5 text-xs text-[#D1D5DB] hover:bg-white/5 shrink-0"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span>Sign out</span>
              </button>
            </div>
          ) : spotifyStatus.configured ? (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-[#F4F4F6]">Spotify Account</p>
                  <p className="text-[11px] text-[#9CA3AF]">
                    {isLocalhostHost
                      ? 'Spotify requires 127.0.0.1 instead of localhost for local sign-in'
                      : 'Sign in to search and share Spotify catalog tracks'}
                  </p>
                </div>
                {isLocalhostHost ? (
                  <a
                    href={loopbackSwitchUrl}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3.5 py-2 text-xs font-semibold text-neutral-950 transition hover:bg-amber-400 whitespace-nowrap shrink-0 min-h-[38px]"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    <span>Open 127.0.0.1</span>
                  </a>
                ) : (
                  <button
                    type="button"
                    disabled={connectingSpotify}
                    onClick={() => {
                      void handleConnectSpotify();
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-neutral-950 transition hover:bg-emerald-400 disabled:opacity-60 whitespace-nowrap shrink-0 min-h-[38px]"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    <span>{connectingSpotify ? 'Connecting...' : 'Connect Spotify'}</span>
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-2 text-xs">
              <p className="font-medium text-[#F4F4F6]">Spotify OAuth Setup Needed</p>
              <p className="text-[#9CA3AF] leading-relaxed">
                Add <span className="font-mono-tabular text-[#D1D5DB]">SPOTIFY_CLIENT_ID</span> and{' '}
                <span className="font-mono-tabular text-[#D1D5DB]">SPOTIFY_CLIENT_SECRET</span> in your local{' '}
                <span className="font-mono-tabular text-[#D1D5DB]">.env</span> file (or Settings &gt; Secrets), and add this Redirect URI in your Spotify Developer Dashboard:
              </p>
              <div className="flex items-center gap-1.5">
                <p className="font-mono-tabular flex-1 break-all rounded-lg border border-white/8 bg-[#111318] px-2.5 py-1.5 text-[11px] text-amber-300">
                  {callbackUrlDisplay}
                </p>
                <button
                  type="button"
                  aria-label="Copy Spotify Redirect URI"
                  onClick={() => {
                    void navigator.clipboard.writeText(callbackUrlDisplay).then(() => {
                      setCopiedCallback(true);
                      window.setTimeout(() => setCopiedCallback(false), 1800);
                    });
                  }}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-[#171A21] text-[#D1D5DB] hover:text-white"
                >
                  {copiedCallback ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Search Form */}
      {(source !== 'spotify' || spotifyStatus.connected) && (
        <form onSubmit={handleSearchSubmit} className="flex gap-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B7280]" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={
                source === 'spotify'
                  ? 'Search Spotify songs or artists...'
                  : 'Search songs, artists, or vibes...'
              }
              className="w-full rounded-xl border border-white/10 bg-[#0B0C0F] py-2.5 pl-9 pr-3 text-sm text-[#F4F4F6] placeholder-[#6B7280] focus:border-amber-500 focus:outline-none min-h-[42px]"
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="rounded-xl bg-amber-500 px-3.5 text-xs font-semibold text-neutral-950 transition hover:bg-amber-400 disabled:opacity-50 whitespace-nowrap shrink-0 min-h-[42px]"
          >
            Search
          </button>
        </form>
      )}

      {/* Genre Quick Filter Tabs (for Audius / iTunes) */}
      {source !== 'spotify' && (
        <div className="flex flex-wrap gap-1.5">
          {GENRE_FILTERS.map((genre) => {
            const isSelected = activeGenre === genre;
            return (
              <button
                key={genre}
                type="button"
                onClick={() => {
                  setActiveGenre(genre);
                  const nextQuery = genre === 'Trending' ? '' : genre;
                  setQuery(nextQuery);
                  void loadCatalog(source, nextQuery);
                }}
                className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
                  isSelected
                    ? 'bg-[#1D212A] text-amber-300 border border-amber-500/40'
                    : 'bg-[#0B0C0F] text-[#9CA3AF] border border-white/8 hover:text-white'
                }`}
              >
                {genre}
              </button>
            );
          })}
        </div>
      )}

      {error && (
        <p role="alert" className="text-xs font-medium text-rose-400">
          {error}
        </p>
      )}

      {/* Track Results List */}
      <div className="max-h-[360px] overflow-y-auto rounded-xl border border-white/8 bg-[#0B0C0F]">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-xs text-[#9CA3AF]">
            <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
            <span>Loading streaming catalog...</span>
          </div>
        ) : tracks.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-4 py-10 text-center">
            <Disc3 className="h-6 w-6 text-[#6B7280]" />
            <p className="mt-2 text-xs text-[#9CA3AF]">
              {source === 'spotify'
                ? spotifyStatus.connected
                  ? 'Enter a song or artist name to search Spotify.'
                  : 'Use Full Tracks or Top Previews right now, or connect Spotify above.'
                : 'No matching tracks found. Try another search term.'}
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-white/8">
            {tracks.map((track) => {
              const isBusy = resolvingId === track.id;
              return (
                <li key={track.id} className="flex items-center gap-3 p-2.5 hover:bg-white/[0.02]">
                  <div className="relative h-11 w-11 shrink-0 overflow-hidden rounded-lg border border-white/10 bg-[#171A21] flex items-center justify-center">
                    {track.artworkUrl ? (
                      <img
                        src={track.artworkUrl}
                        alt={track.title}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <Music2 className="h-4 w-4 text-amber-400" />
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-[#F4F4F6]">{track.title}</p>
                    <p className="truncate text-xs text-[#9CA3AF]">
                      {track.artist} · <span className="font-mono-tabular">{formatDuration(track.durationSec)}</span>
                    </p>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={!canControl || isBusy}
                      onClick={() => {
                        void handleSelectTrack(track, false);
                      }}
                      title="Add to queue"
                      aria-label={`Add ${track.title} to queue`}
                      className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 bg-[#171A21] text-[#D1D5DB] transition hover:bg-white/10 hover:text-white disabled:opacity-40"
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      disabled={!canControl || isBusy}
                      onClick={() => {
                        void handleSelectTrack(track, true);
                      }}
                      title="Play now across room"
                      aria-label={`Play ${track.title} now`}
                      className="flex h-9 w-9 items-center justify-center rounded-lg bg-amber-500 text-neutral-950 transition hover:bg-amber-400 disabled:opacity-40"
                    >
                      {isBusy ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Play className="h-4 w-4 fill-current translate-x-0.5" />
                      )}
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
};
