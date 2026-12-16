import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web';
import cookieParser from 'cookie-parser';
import express from 'express';
import multer from 'multer';
import { WebSocketServer, WebSocket } from 'ws';
import {
  SESSION_COOKIE_NAME,
  STATE_COOKIE_NAME,
  consumeOAuthState,
  createOAuthState,
  deleteSpotifySession,
  getCookieOptions,
  getEffectiveOrigin,
  getRedirectUri,
  getSpotifySession,
  isAllowedRequestOrigin,
  isRequestHttps,
  renderOAuthCallbackHtml,
  saveSpotifySession,
} from './server/oauthHelpers.ts';
import type {
  CatalogTrack,
  ChatMessage,
  ClientToServerMessage,
  DevicePlatform,
  MediaItem,
  MediaKind,
  NetworkInfo,
  Participant,
  PlaybackState,
  RoomMode,
  RoomSnapshot,
  ServerToClientMessage,
} from './src/types.ts';

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';
const ROOT_DIR = process.cwd();
const VAULT_DIR = path.resolve(ROOT_DIR, '.media-vault');
const ROOMS_STATE_FILE = path.resolve(VAULT_DIR, 'rooms-state.json');

if (!fs.existsSync(VAULT_DIR)) {
  fs.mkdirSync(VAULT_DIR, { recursive: true });
}

const DEMO_CATALOG: MediaItem[] = [
  {
    id: 'demo-amber-nocturne',
    title: 'Amber Nocturne (Stereo Spatial Master)',
    subtitle: 'Resonance Studio · 44.1 kHz Stereo',
    kind: 'audio',
    sourceType: 'sample',
    streamUrl: '/demo/amber-nocturne.mp3',
    artworkUrl: '/src/assets/images/studio_vinyl_cover_1797314776350.jpg',
    mimeType: 'audio/mpeg',
    durationSec: 32,
    addedBy: 'Studio Vault',
    addedAt: Date.now(),
  },
  {
    id: 'demo-tube-warmth',
    title: 'Vacuum Tube Harmonics',
    subtitle: 'Analog Console · Binaural Test',
    kind: 'audio',
    sourceType: 'sample',
    streamUrl: '/demo/tube-warmth.mp3',
    artworkUrl: '/src/assets/images/ambient_lounge_art_1797314776815.jpg',
    mimeType: 'audio/mpeg',
    durationSec: 28,
    addedBy: 'Studio Vault',
    addedAt: Date.now(),
  },
  {
    id: 'demo-cinema-reel',
    title: 'Screening Room 01 — Acoustic Reel',
    subtitle: '720p H.264 · Cinema Soundstage',
    kind: 'video',
    sourceType: 'sample',
    streamUrl: '/demo/cinema-reel.mp4',
    artworkUrl: '/src/assets/images/cinema_reel_poster_1797314776876.jpg',
    mimeType: 'video/mp4',
    durationSec: 18,
    addedBy: 'Studio Vault',
    addedAt: Date.now(),
  },
];

interface InternalRoom extends RoomSnapshot {
  sockets: Map<string, WebSocket>;
}

const rooms = new Map<string, InternalRoom>();

function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars[crypto.randomInt(0, chars.length)];
  }
  return rooms.has(code) ? generateRoomCode() : code;
}

function getCurrentMediaTime(playback: PlaybackState, now: number): number {
  if (!playback.isPlaying) {
    return playback.anchorMediaTime;
  }
  const elapsedMs = now - playback.anchorServerTime;
  if (elapsedMs <= 0) {
    return playback.anchorMediaTime;
  }
  return Math.max(0, playback.anchorMediaTime + (elapsedMs / 1000) * playback.playbackRate);
}

function createRoomRecord(options: {
  code?: string;
  name: string;
  mode: RoomMode;
  preloadDemo?: boolean;
}): InternalRoom {
  const code = (options.code || generateRoomCode()).toUpperCase();
  const initialQueue: MediaItem[] = options.preloadDemo
    ? options.mode === 'movie'
      ? [DEMO_CATALOG[2], DEMO_CATALOG[0]]
      : [DEMO_CATALOG[0], DEMO_CATALOG[1], DEMO_CATALOG[2]]
    : [];

  const room: InternalRoom = {
    code,
    name: options.name.trim().slice(0, 48) || (options.mode === 'movie' ? 'Screening Room' : 'Listening Room'),
    mode: options.mode,
    hostClientId: '',
    hostLocked: false,
    queue: initialQueue.map((item) => ({ ...item, addedAt: Date.now() })),
    playback: {
      activeMediaId: initialQueue[0]?.id ?? null,
      isPlaying: false,
      anchorMediaTime: 0,
      anchorServerTime: Date.now(),
      playbackRate: 1,
      sequence: 1,
    },
    participants: [],
    messages: [],
    liveBroadcast: null,
    createdAt: Date.now(),
    sockets: new Map(),
  };

  rooms.set(code, room);
  scheduleRoomsSave();
  return room;
}

const ROOM_EXPIRY_MS = 7 * 24 * 60 * 60 * 1000;
let saveRoomsTimer: ReturnType<typeof setTimeout> | null = null;

function saveRoomsNow(): void {
  if (saveRoomsTimer) {
    clearTimeout(saveRoomsTimer);
    saveRoomsTimer = null;
  }
  try {
    const now = Date.now();
    const persisted = Array.from(rooms.values())
      .filter((r) => now - r.createdAt < ROOM_EXPIRY_MS)
      .map((room) => ({
        code: room.code,
        name: room.name,
        mode: room.mode,
        hostClientId: room.hostClientId,
        hostLocked: room.hostLocked,
        queue: room.queue,
        playback: {
          ...room.playback,
          anchorMediaTime: getCurrentMediaTime(room.playback, now),
          anchorServerTime: now,
          isPlaying: false,
        },
        messages: room.messages.slice(-100),
        createdAt: room.createdAt,
      }));
    const tmpPath = `${ROOMS_STATE_FILE}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify({ rooms: persisted }, null, 2), 'utf8');
    fs.renameSync(tmpPath, ROOMS_STATE_FILE);
  } catch (err) {
    console.warn('Unable to persist room state:', err);
  }
}

function scheduleRoomsSave(): void {
  if (saveRoomsTimer) return;
  saveRoomsTimer = setTimeout(() => {
    saveRoomsTimer = null;
    saveRoomsNow();
  }, 250);
}

function loadPersistedRooms(): void {
  if (!fs.existsSync(ROOMS_STATE_FILE)) return;
  try {
    const raw = fs.readFileSync(ROOMS_STATE_FILE, 'utf8');
    const parsed = JSON.parse(raw) as { rooms?: Array<Omit<RoomSnapshot, 'participants'>> };
    const now = Date.now();
    for (const saved of parsed.rooms || []) {
      if (!saved?.code || now - (saved.createdAt || 0) > ROOM_EXPIRY_MS) continue;
      const validQueue = (saved.queue || []).filter((item) => {
        if (item.sourceType !== 'upload') return true;
        const fname = path.basename(item.streamUrl || '');
        const resolved = path.resolve(VAULT_DIR, fname);
        return resolved.startsWith(VAULT_DIR + path.sep) && fs.existsSync(resolved);
      });
      const activeStillExists = validQueue.some((q) => q.id === saved.playback?.activeMediaId);
      const room: InternalRoom = {
        code: saved.code.toUpperCase(),
        name: saved.name || 'Saved Jam Room',
        mode: saved.mode === 'movie' ? 'movie' : 'music',
        hostClientId: saved.hostClientId || '',
        hostLocked: Boolean(saved.hostLocked),
        queue: validQueue,
        playback: {
          activeMediaId: activeStillExists ? saved.playback.activeMediaId : validQueue[0]?.id ?? null,
          isPlaying: false,
          anchorMediaTime: activeStillExists ? Math.max(0, saved.playback?.anchorMediaTime || 0) : 0,
          anchorServerTime: now,
          playbackRate: saved.playback?.playbackRate || 1,
          sequence: (saved.playback?.sequence || 1) + 1,
        },
        participants: [],
        messages: Array.isArray(saved.messages) ? saved.messages.slice(-100) : [],
        liveBroadcast: null,
        createdAt: saved.createdAt || now,
        sockets: new Map(),
      };
      rooms.set(room.code, room);
    }
  } catch (err) {
    console.warn('Could not load saved rooms:', err);
  }
}

function getLanIPv4Addresses(): string[] {
  const interfaces = os.networkInterfaces();
  const candidates: string[] = [];
  for (const entries of Object.values(interfaces)) {
    if (!entries) continue;
    for (const info of entries) {
      if (info.family === 'IPv4' && !info.internal && info.address) {
        if (!info.address.startsWith('169.254.')) {
          candidates.push(info.address);
        }
      }
    }
  }
  const rank = (ip: string): number => {
    if (ip.startsWith('192.168.')) return 0;
    if (ip.startsWith('10.')) return 1;
    if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(ip)) return 2;
    return 3;
  };
  return Array.from(new Set(candidates)).sort((a, b) => rank(a) - rank(b));
}

function toRoomSnapshot(room: InternalRoom): RoomSnapshot {
  return {
    code: room.code,
    name: room.name,
    mode: room.mode,
    hostClientId: room.hostClientId,
    hostLocked: room.hostLocked,
    queue: room.queue,
    playback: room.playback,
    participants: room.participants,
    messages: room.messages,
    liveBroadcast: room.liveBroadcast || null,
    createdAt: room.createdAt,
  };
}

function sendJson(ws: WebSocket, payload: ServerToClientMessage): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function broadcastRoom(room: InternalRoom, payload: ServerToClientMessage, excludeClientId?: string): void {
  const encoded = JSON.stringify(payload);
  for (const [cid, socket] of room.sockets.entries()) {
    if (excludeClientId && cid === excludeClientId) continue;
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(encoded);
    }
  }
}

function appendSystemMessage(room: InternalRoom, text: string): ChatMessage {
  const msg: ChatMessage = {
    id: crypto.randomUUID(),
    clientId: 'system',
    senderName: 'Studio',
    text,
    timestamp: Date.now(),
    kind: 'system',
  };
  room.messages = [...room.messages.slice(-99), msg];
  return msg;
}

// Validate external & local LAN media URLs while blocking cloud metadata and self-recursion
function isSafeMediaHttpUrl(rawUrl: string): { url: URL; isPrivateLan: boolean } | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    const targetPort = Number(parsed.port || (parsed.protocol === 'https:' ? 443 : 80));

    // Block unspecified, cloud metadata, and link-local hosts
    if (
      host === '0.0.0.0' ||
      host === '::' ||
      host === 'metadata.google.internal' ||
      host.endsWith('.internal') ||
      host.startsWith('fe80') ||
      /^169\.254\./.test(host)
    ) {
      return null;
    }

    const isLoopback = host === 'localhost' || host === '::1' || /^127\./.test(host);
    if (isLoopback && targetPort === PORT) {
      const isReadOnlyMediaPath =
        parsed.pathname.startsWith('/demo/') || parsed.pathname.startsWith('/api/media/stream/');
      if (!isReadOnlyMediaPath) {
        return null;
      }
    }

    const isPrivateLan =
      isLoopback ||
      host.endsWith('.local') ||
      host.startsWith('fc') ||
      host.startsWith('fd') ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host);

    return { url: parsed, isPrivateLan };
  } catch {
    return null;
  }
}

const ALLOWED_EXT_MIME: Record<string, { mime: string; kind: MediaKind }> = {
  '.mp3': { mime: 'audio/mpeg', kind: 'audio' },
  '.wav': { mime: 'audio/wav', kind: 'audio' },
  '.ogg': { mime: 'audio/ogg', kind: 'audio' },
  '.opus': { mime: 'audio/opus', kind: 'audio' },
  '.m4a': { mime: 'audio/mp4', kind: 'audio' },
  '.aac': { mime: 'audio/aac', kind: 'audio' },
  '.flac': { mime: 'audio/flac', kind: 'audio' },
  '.mp4': { mime: 'video/mp4', kind: 'video' },
  '.webm': { mime: 'video/webm', kind: 'video' },
  '.weba': { mime: 'audio/webm', kind: 'audio' },
  '.mov': { mime: 'video/quicktime', kind: 'video' },
  '.mkv': { mime: 'video/x-matroska', kind: 'video' },
};

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, VAULT_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const safeExt = ALLOWED_EXT_MIME[ext] ? ext : '.bin';
    cb(null, `${crypto.randomUUID()}${safeExt}`);
  },
});

const upload = multer({
  storage,
  limits: {
    fileSize: 500 * 1024 * 1024, // 500 MB max for local movie & lossless audio files
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const mimeOk = file.mimetype.startsWith('audio/') || file.mimetype.startsWith('video/');
    const extOk = Boolean(ALLOWED_EXT_MIME[ext]);
    if (mimeOk || extOk) {
      cb(null, true);
    } else {
      cb(new Error('Unsupported media format. Upload MP3, WAV, FLAC, M4A, OGG, MP4, or WebM.'));
    }
  },
});

// Cleanup orphaned media vault files older than 24 hours (preserving room state and queued uploads)
setInterval(() => {
  try {
    const activeStreamFiles = new Set<string>(['rooms-state.json', 'rooms-state.json.tmp']);
    for (const room of rooms.values()) {
      for (const item of room.queue) {
        if (item.sourceType === 'upload') {
          activeStreamFiles.add(path.basename(item.streamUrl));
        }
      }
    }
    const now = Date.now();
    for (const entry of fs.readdirSync(VAULT_DIR)) {
      if (activeStreamFiles.has(entry)) continue;
      const full = path.resolve(VAULT_DIR, entry);
      if (!full.startsWith(VAULT_DIR + path.sep)) continue;
      const stat = fs.statSync(full);
      if (now - stat.mtimeMs > 24 * 60 * 60 * 1000) {
        fs.unlinkSync(full);
      }
    }
  } catch {
    // Ignore transient cleanup issues
  }
}, 30 * 60 * 1000).unref();

const SPOTIFY_AUTHORIZE_URL = 'https://accounts.spotify.com/authorize';
const SPOTIFY_TOKEN_URL = 'https://accounts.spotify.com/api/token';
const SPOTIFY_SCOPES =
  'user-read-email user-read-private playlist-read-private playlist-read-collaborative';

async function getValidSpotifyToken(sessionId: string | undefined): Promise<string | null> {
  const session = getSpotifySession(sessionId);
  if (!session) return null;
  if (Date.now() < session.tokenExpiresAt - 60_000) {
    return session.accessToken;
  }
  const clientId = process.env['SPOTIFY_CLIENT_ID'] || '';
  const clientSecret = process.env['SPOTIFY_CLIENT_SECRET'] || '';
  if (!session.refreshToken || !clientId || !clientSecret) {
    return session.accessToken;
  }
  try {
    const basic = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
    const resp = await fetch(SPOTIFY_TOKEN_URL, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basic}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: session.refreshToken,
      }),
    });
    const data = (await resp.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
    };
    if (resp.ok && data.access_token && sessionId) {
      saveSpotifySession(sessionId, {
        accessToken: data.access_token,
        refreshToken: data.refresh_token || session.refreshToken,
        tokenExpiresAt: Date.now() + (data.expires_in || 3600) * 1000,
      });
      return data.access_token;
    }
  } catch {
    // Fall back to existing token
  }
  return session.accessToken;
}

async function searchAudiusTracks(query?: string, limit = 16): Promise<CatalogTrack[]> {
  const endpoint = query
    ? `https://api.audius.co/v1/tracks/search?query=${encodeURIComponent(query)}&limit=${limit}&app_name=ResonanceJam`
    : `https://api.audius.co/v1/tracks/trending?limit=${limit}&app_name=ResonanceJam`;
  const resp = await fetch(endpoint, { signal: AbortSignal.timeout(7000) });
  if (!resp.ok) return [];
  const json = (await resp.json()) as {
    data?: Array<{
      id: string;
      title: string;
      duration?: number;
      genre?: string;
      artwork?: { '150x150'?: string; '480x480'?: string };
      user?: { name?: string };
    }>;
  };
  return (json.data || [])
    .filter((t) => Boolean(t.id && t.title))
    .map((t) => ({
      id: `audius-${t.id}`,
      title: t.title,
      artist: t.user?.name || 'Independent Artist',
      artworkUrl: t.artwork?.['480x480'] || t.artwork?.['150x150'],
      durationSec: Math.max(1, Math.round(t.duration || 180)),
      streamUrl: `/api/music/audius-stream/${encodeURIComponent(t.id)}`,
      source: 'audius' as const,
      genre: t.genre,
    }));
}

async function searchItunesTracks(query: string, limit = 16): Promise<CatalogTrack[]> {
  const term = query.trim() || 'top hits electronic';
  const resp = await fetch(
    `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&media=music&entity=song&limit=${limit}`,
    { signal: AbortSignal.timeout(7000) }
  );
  if (!resp.ok) return [];
  const json = (await resp.json()) as {
    results?: Array<{
      trackId: number;
      trackName?: string;
      artistName?: string;
      collectionName?: string;
      artworkUrl100?: string;
      previewUrl?: string;
      primaryGenreName?: string;
    }>;
  };
  return (json.results || [])
    .filter((r) => Boolean(r.previewUrl && r.trackName))
    .map((r) => ({
      id: `itunes-${r.trackId}`,
      title: r.trackName || 'Track',
      artist: r.artistName || 'Artist',
      album: r.collectionName,
      artworkUrl: r.artworkUrl100?.replace('100x100bb', '400x400bb'),
      durationSec: 30,
      streamUrl: `/api/music/itunes-stream?url=${encodeURIComponent(r.previewUrl!)}`,
      source: 'itunes' as const,
      genre: r.primaryGenreName,
    }));
}

async function startServer(): Promise<void> {
  loadPersistedRooms();

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, serverTime: Date.now(), activeRooms: rooms.size });
  });

  app.get('/api/network-info', (req, res) => {
    const lanIps = getLanIPv4Addresses();
    const lanUrls = lanIps.map((ip) => `http://${ip}:${PORT}`);
    const currentOrigin = getEffectiveOrigin(req);
    const https = isRequestHttps(req);
    const parsed = new URL(currentOrigin);
    const isLocalRequest =
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1' ||
      /^192\.168\.|^10\.|^172\.(1[6-9]|2\d|3[0-1])\./.test(parsed.hostname);
    const spotifyCallbackUrl = `${currentOrigin}/auth/callback`;
    const recommendedSpotifyCallbackUrl =
      parsed.hostname === 'localhost'
        ? `http://127.0.0.1:${parsed.port || PORT}/auth/callback`
        : spotifyCallbackUrl;

    const payload: NetworkInfo = {
      port: PORT,
      lanIps,
      lanUrls,
      currentOrigin,
      isLocalRequest,
      isHttps: https,
      spotifyCallbackUrl,
      recommendedSpotifyCallbackUrl,
    };
    res.json(payload);
  });

  app.get('/api/demo-catalog', (_req, res) => {
    res.json({ items: DEMO_CATALOG });
  });

  app.post('/api/rooms', (req, res) => {
    const body = req.body as { name?: string; mode?: RoomMode; preloadDemo?: boolean };
    const mode: RoomMode = body.mode === 'movie' ? 'movie' : 'music';
    const room = createRoomRecord({
      name: typeof body.name === 'string' ? body.name : mode === 'movie' ? 'Cinema Watch Party' : 'Vinyl Listening Jam',
      mode,
      preloadDemo: body.preloadDemo !== false,
    });
    res.status(201).json({
      code: room.code,
      name: room.name,
      mode: room.mode,
    });
  });

  app.get('/api/rooms/:code', (req, res) => {
    const code = String(req.params.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const room = rooms.get(code);
    if (!room) {
      res.status(404).json({ error: 'Room not found. Check the 6-character code or create a new JAM room.' });
      return;
    }
    res.json({
      code: room.code,
      name: room.name,
      mode: room.mode,
      participantCount: room.participants.length,
      hostLocked: room.hostLocked,
    });
  });

  app.post('/api/media/validate-url', (req, res) => {
    const body = req.body as { url?: string; title?: string; kind?: MediaKind; addedBy?: string };
    const validated = typeof body.url === 'string' ? isSafeMediaHttpUrl(body.url) : null;
    if (!validated) {
      res.status(400).json({ error: 'Enter a valid http:// or https:// media stream URL.' });
      return;
    }
    const { url: parsed, isPrivateLan } = validated;
    const ext = path.extname(parsed.pathname).toLowerCase();
    const mapped = ALLOWED_EXT_MIME[ext];
    const inferredKind: MediaKind =
      body.kind === 'video' || body.kind === 'audio'
        ? body.kind
        : mapped?.kind || (parsed.pathname.toLowerCase().includes('video') ? 'video' : 'audio');

    const fallbackTitle = decodeURIComponent(path.basename(parsed.pathname) || parsed.hostname).replace(/\.[^.]+$/, '');
    const item: MediaItem = {
      id: `url-${crypto.randomUUID()}`,
      title: (typeof body.title === 'string' && body.title.trim()) || fallbackTitle || 'Direct Stream',
      subtitle: `${parsed.hostname} · ${isPrivateLan ? 'Local Network Stream' : 'Direct Stream'}`,
      kind: inferredKind,
      sourceType: 'url',
      streamUrl: parsed.toString(),
      mimeType: mapped?.mime || (inferredKind === 'video' ? 'video/mp4' : 'audio/mpeg'),
      addedBy: typeof body.addedBy === 'string' && body.addedBy.trim() ? body.addedBy.trim() : 'Guest',
      addedAt: Date.now(),
    };
    res.json({ item, isPrivateLan });
  });

  app.post('/api/media/upload', (req, res) => {
    upload.single('file')(req, res, (err) => {
      if (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Upload failed.' });
        return;
      }
      if (!req.file) {
        res.status(400).json({ error: 'No media file received.' });
        return;
      }
      const ext = path.extname(req.file.filename).toLowerCase();
      const mapped = ALLOWED_EXT_MIME[ext];
      const requestedAudio = req.body?.kind === 'audio' || req.file.mimetype.startsWith('audio/');
      const kind: MediaKind = requestedAudio
        ? 'audio'
        : mapped?.kind || (req.file.mimetype.startsWith('video/') ? 'video' : 'audio');
      const mimeType =
        (requestedAudio && req.file.mimetype.startsWith('audio/') ? req.file.mimetype : undefined) ||
        mapped?.mime ||
        req.file.mimetype ||
        (kind === 'video' ? 'video/mp4' : 'audio/mpeg');
      const cleanName = path
        .basename(req.file.originalname, path.extname(req.file.originalname))
        .replace(/[_-]+/g, ' ')
        .trim();
      const addedBy = typeof req.body?.addedBy === 'string' && req.body.addedBy.trim() ? req.body.addedBy.trim() : 'Host';
      const parsedDuration = Number(req.body?.durationSec);
      const durationSec =
        Number.isFinite(parsedDuration) && parsedDuration > 0 ? Math.round(parsedDuration) : undefined;

      const item: MediaItem = {
        id: `up-${crypto.randomUUID()}`,
        title: cleanName || 'Uploaded Track',
        subtitle: `${(req.file.size / (1024 * 1024)).toFixed(1)} MB · ${kind === 'video' ? 'Cinema File' : 'Lossless / Audio'}`,
        kind,
        sourceType: 'upload',
        streamUrl: `/api/media/stream/${req.file.filename}`,
        mimeType,
        durationSec,
        addedBy,
        addedAt: Date.now(),
        sizeBytes: req.file.size,
      };
      res.status(201).json({ item });
    });
  });

  // HTTP 206 Partial Content Range streaming for instant multi-device seeking
  app.get('/api/media/stream/:fileId', (req, res) => {
    const fileId = String(req.params.fileId || '');
    if (!/^[a-f0-9-]+\.[a-z0-9]+$/i.test(fileId)) {
      res.status(400).json({ error: 'Invalid media identifier.' });
      return;
    }
    const resolved = path.resolve(VAULT_DIR, fileId);
    if (!resolved.startsWith(VAULT_DIR + path.sep) || !fs.existsSync(resolved)) {
      res.status(404).json({ error: 'Media file not found.' });
      return;
    }

    const stat = fs.statSync(resolved);
    const totalSize = stat.size;
    const ext = path.extname(fileId).toLowerCase();
    const contentType = ALLOWED_EXT_MIME[ext]?.mime || 'application/octet-stream';
    const range = req.headers.range;

    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'public, max-age=3600');

    if (!range) {
      res.setHeader('Content-Length', totalSize);
      fs.createReadStream(resolved).pipe(res);
      return;
    }

    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!match) {
      res.status(416).setHeader('Content-Range', `bytes */${totalSize}`).end();
      return;
    }

    const start = match[1] ? Number(match[1]) : 0;
    const end = match[2] ? Math.min(Number(match[2]), totalSize - 1) : totalSize - 1;

    if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= totalSize) {
      res.status(416).setHeader('Content-Range', `bytes */${totalSize}`).end();
      return;
    }

    const chunkSize = end - start + 1;
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
    res.setHeader('Content-Length', chunkSize);
    fs.createReadStream(resolved, { start, end }).pipe(res);
  });

  // --- Streaming Music Catalog (Audius Full Tracks + iTunes Previews) ---
  app.get('/api/music/trending', async (_req, res) => {
    try {
      const tracks = await searchAudiusTracks(undefined, 16);
      res.json({ tracks });
    } catch {
      res.json({ tracks: [] });
    }
  });

  app.get('/api/music/search', async (req, res) => {
    const q = typeof req.query['q'] === 'string' ? req.query['q'].trim() : '';
    const source = req.query['source'] === 'itunes' ? 'itunes' : 'audius';
    try {
      const tracks =
        source === 'itunes'
          ? await searchItunesTracks(q, 16)
          : await searchAudiusTracks(q || undefined, 16);
      res.json({ tracks });
    } catch {
      res.status(502).json({ error: 'Music catalog search is temporarily unavailable.' });
    }
  });

  app.get('/api/music/audius-stream/:trackId', async (req, res) => {
    const trackId = String(req.params.trackId || '');
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(trackId)) {
      res.status(400).json({ error: 'Invalid track identifier.' });
      return;
    }
    try {
      const streamEndpoint = `https://api.audius.co/v1/tracks/${encodeURIComponent(trackId)}/stream?app_name=ResonanceJam`;
      const upstreamHeaders: Record<string, string> = {};
      if (typeof req.headers.range === 'string') {
        upstreamHeaders['Range'] = req.headers.range;
      }
      let upstream = await fetch(streamEndpoint, { headers: upstreamHeaders, redirect: 'follow' });
      if (upstream.status === 400 && upstreamHeaders['Range']) {
        upstream = await fetch(streamEndpoint, { redirect: 'follow' });
      }
      if (!upstream.ok && upstream.status !== 206) {
        res.status(upstream.status).json({ error: 'Failed to stream track.' });
        return;
      }
      res.status(upstream.status);
      for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
        const val = upstream.headers.get(h);
        if (val) res.setHeader(h, val);
      }
      if (!upstream.headers.get('accept-ranges')) {
        res.setHeader('Accept-Ranges', 'bytes');
      }
      if (!upstream.body) {
        res.end();
        return;
      }
      Readable.fromWeb(upstream.body as unknown as NodeWebReadableStream).pipe(res);
    } catch {
      res.status(500).json({ error: 'Stream connection failed.' });
    }
  });

  app.get('/api/music/itunes-stream', async (req, res) => {
    const rawUrl = typeof req.query['url'] === 'string' ? req.query['url'] : '';
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      res.status(400).json({ error: 'Invalid preview URL.' });
      return;
    }
    const allowedAppleHost =
      parsed.hostname.endsWith('itunes.apple.com') || parsed.hostname.endsWith('mzstatic.com');
    if (parsed.protocol !== 'https:' || !allowedAppleHost) {
      res.status(400).json({ error: 'Unsupported preview host.' });
      return;
    }
    try {
      const upstreamHeaders: Record<string, string> = {};
      if (typeof req.headers.range === 'string') {
        upstreamHeaders['Range'] = req.headers.range;
      }
      let upstream = await fetch(parsed.toString(), { headers: upstreamHeaders });
      if (upstream.status === 400 && upstreamHeaders['Range']) {
        upstream = await fetch(parsed.toString());
      }
      if (!upstream.ok && upstream.status !== 206) {
        res.status(upstream.status).end();
        return;
      }
      res.status(upstream.status);
      for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
        const val = upstream.headers.get(h);
        if (val) res.setHeader(h, val);
      }
      if (!upstream.body) {
        res.end();
        return;
      }
      Readable.fromWeb(upstream.body as unknown as NodeWebReadableStream).pipe(res);
    } catch {
      res.status(500).json({ error: 'Preview stream failed.' });
    }
  });

  // --- Spotify OAuth 2.0 & API Routes ---
  app.get('/api/auth/spotify/url', (req, res) => {
    const clientId = process.env['SPOTIFY_CLIENT_ID'];
    const clientSecret = process.env['SPOTIFY_CLIENT_SECRET'];
    if (!clientId || !clientSecret) {
      res.status(400).json({
        configured: false,
        error: 'Add SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET to your local .env (or Settings > Secrets).',
      });
      return;
    }

    const redirectUri = getRedirectUri(req, '/auth/callback');
    const { state, nonce } = createOAuthState(redirectUri);
    res.cookie(STATE_COOKIE_NAME, nonce, {
      ...getCookieOptions(req, '/auth/callback'),
      maxAge: 10 * 60 * 1000,
    });

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: SPOTIFY_SCOPES,
      state,
    });
    res.json({ url: `${SPOTIFY_AUTHORIZE_URL}?${params.toString()}`, redirectUri });
  });

  app.get(['/auth/callback', '/auth/callback/'], async (req, res) => {
    const error = typeof req.query['error'] === 'string' ? req.query['error'] : undefined;
    const code = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
    const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
    const stateNonce = req.cookies?.[STATE_COOKIE_NAME] as string | undefined;

    res.clearCookie(STATE_COOKIE_NAME, getCookieOptions(req, '/auth/callback'));

    const stateCheck = consumeOAuthState(state, stateNonce);
    if (error || !code || !stateCheck.valid) {
      console.warn('Spotify OAuth callback rejected:', {
        hasError: Boolean(error),
        hasCode: Boolean(code),
        hasState: Boolean(state),
        hasNonceCookie: Boolean(stateNonce),
      });
      res.status(400).type('html').send(renderOAuthCallbackHtml(false, error || 'Invalid OAuth state'));
      return;
    }

    const clientId = process.env['SPOTIFY_CLIENT_ID'] || '';
    const clientSecret = process.env['SPOTIFY_CLIENT_SECRET'] || '';
    if (!clientId || !clientSecret) {
      res.status(500).type('html').send(renderOAuthCallbackHtml(false, 'Spotify credentials not configured'));
      return;
    }

    try {
      const basic = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
      const tokenResp = await fetch(SPOTIFY_TOKEN_URL, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${basic}`,
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          redirect_uri: stateCheck.redirectUri || getRedirectUri(req, '/auth/callback'),
        }),
      });

      const tokenData = (await tokenResp.json()) as {
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
        error_description?: string;
        error?: string;
      };
      if (!tokenResp.ok || !tokenData.access_token) {
        throw new Error(tokenData.error_description || tokenData.error || 'Token exchange failed');
      }

      const sessionId = crypto.randomBytes(32).toString('hex');
      saveSpotifySession(sessionId, {
        accessToken: tokenData.access_token,
        refreshToken: tokenData.refresh_token,
        tokenExpiresAt: Date.now() + (tokenData.expires_in || 3600) * 1000,
      });

      res.cookie(SESSION_COOKIE_NAME, sessionId, {
        ...getCookieOptions(req, '/'),
        maxAge: 7 * 24 * 60 * 60 * 1000,
      });
      res.type('html').send(renderOAuthCallbackHtml(true));
    } catch (err) {
      console.error('Spotify OAuth callback error:', err);
      res.status(500).type('html').send(renderOAuthCallbackHtml(false, 'Spotify token exchange failed'));
    }
  });

  app.get('/api/auth/spotify/status', async (req, res) => {
    const configured = Boolean(process.env['SPOTIFY_CLIENT_ID'] && process.env['SPOTIFY_CLIENT_SECRET']);
    const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
    const token = await getValidSpotifyToken(sid);
    if (!token) {
      res.json({ configured, connected: false });
      return;
    }

    try {
      const meResp = await fetch('https://api.spotify.com/v1/me', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!meResp.ok) {
        res.json({ configured, connected: false });
        return;
      }
      const me = (await meResp.json()) as {
        display_name?: string;
        product?: string;
        images?: Array<{ url: string }>;
      };
      res.json({
        configured,
        connected: true,
        profile: {
          displayName: me.display_name || 'Spotify Listener',
          product: me.product,
          avatarUrl: me.images?.[0]?.url,
        },
      });
    } catch {
      res.json({ configured, connected: false });
    }
  });

  app.post('/api/auth/spotify/logout', (req, res) => {
    if (!isAllowedRequestOrigin(req)) {
      res.status(403).json({ error: 'Forbidden origin' });
      return;
    }
    const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
    deleteSpotifySession(sid);
    res.clearCookie(SESSION_COOKIE_NAME, getCookieOptions(req, '/'));
    res.json({ ok: true });
  });

  app.get('/api/spotify/search', async (req, res) => {
    const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
    const token = await getValidSpotifyToken(sid);
    if (!token) {
      res.status(401).json({ error: 'Connect Spotify first.' });
      return;
    }
    const q = typeof req.query['q'] === 'string' ? req.query['q'].trim() : '';
    if (!q) {
      res.json({ tracks: [] });
      return;
    }
    try {
      const spResp = await fetch(
        `https://api.spotify.com/v1/search?q=${encodeURIComponent(q)}&type=track&limit=10`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (!spResp.ok) {
        const errBody = (await spResp.json().catch(() => ({}))) as {
          error?: { message?: string };
        };
        const msg = errBody?.error?.message || 'Spotify search failed.';
        console.warn('Spotify /v1/search error:', spResp.status, msg);
        res.status(spResp.status).json({ error: msg });
        return;
      }
      const data = (await spResp.json()) as {
        tracks?: {
          items?: Array<{
            id: string;
            uri: string;
            name: string;
            duration_ms: number;
            preview_url: string | null;
            artists: Array<{ name: string }>;
            album: { name: string; images: Array<{ url: string }> };
          }>;
        };
      };
      const tracks: CatalogTrack[] = (data.tracks?.items || []).map((t) => ({
        id: `spotify-${t.id}`,
        title: t.name,
        artist: t.artists.map((a) => a.name).join(', '),
        album: t.album.name,
        artworkUrl: t.album.images?.[0]?.url,
        durationSec: t.preview_url ? 30 : Math.round((t.duration_ms || 30000) / 1000),
        streamUrl: t.preview_url || '',
        source: 'spotify',
        spotifyUri: t.uri,
      }));
      res.json({ tracks });
    } catch {
      res.status(502).json({ error: 'Unable to reach Spotify API.' });
    }
  });

  app.post('/api/spotify/resolve-stream', async (req, res) => {
    const body = req.body as { title?: string; artist?: string; previewUrl?: string };
    if (typeof body.previewUrl === 'string' && body.previewUrl.startsWith('https://p.scdn.co/')) {
      res.json({ streamUrl: body.previewUrl, durationSec: 30 });
      return;
    }
    const query = `${body.title || ''} ${body.artist || ''}`.trim();
    if (!query) {
      res.status(400).json({ error: 'Missing track info.' });
      return;
    }
    try {
      const audiusMatches = await searchAudiusTracks(query, 1);
      if (audiusMatches[0]) {
        res.json({ streamUrl: audiusMatches[0].streamUrl, durationSec: audiusMatches[0].durationSec });
        return;
      }
      const itunesMatches = await searchItunesTracks(query, 1);
      if (itunesMatches[0]) {
        res.json({ streamUrl: itunesMatches[0].streamUrl, durationSec: itunesMatches[0].durationSec });
        return;
      }
      res.status(404).json({ error: 'No playable audio preview was available for this Spotify track.' });
    } catch {
      res.status(502).json({ error: 'Failed to resolve playable stream.' });
    }
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(ROOT_DIR, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws) => {
    let boundRoomCode: string | null = null;
    let boundClientId: string | null = null;

    ws.on('message', (rawData) => {
      let msg: ClientToServerMessage;
      try {
        msg = JSON.parse(String(rawData)) as ClientToServerMessage;
      } catch {
        return;
      }

      if (msg.type === 'clock:ping') {
        sendJson(ws, {
          type: 'clock:pong',
          t0: msg.t0,
          serverTime: Date.now(),
        });
        return;
      }

      if (msg.type === 'room:join') {
        const code = msg.code.toUpperCase().replace(/[^A-Z0-9]/g, '');
        let room = rooms.get(code);
        if (!room) {
          sendJson(ws, { type: 'room:error', message: `Room ${code} was not found.` });
          return;
        }

        // Remove previous socket binding if reconnecting
        if (boundRoomCode && boundClientId) {
          const prev = rooms.get(boundRoomCode);
          if (prev) {
            prev.sockets.delete(boundClientId);
          }
        }

        boundRoomCode = code;
        boundClientId = msg.clientId;
        room.sockets.set(msg.clientId, ws);

        if (!room.hostClientId || !room.participants.some((p) => p.clientId === room.hostClientId)) {
          room.hostClientId = msg.clientId;
        }

        const existingIdx = room.participants.findIndex((p) => p.clientId === msg.clientId);
        const cleanName = msg.name.trim().slice(0, 28) || 'Listener';
        const platform: DevicePlatform = msg.platform || 'Web';
        const participant: Participant = {
          clientId: msg.clientId,
          name: cleanName,
          platform,
          isHost: room.hostClientId === msg.clientId,
          latencyMs: 0,
          clockOffsetMs: 0,
          joinedAt: existingIdx >= 0 ? room.participants[existingIdx].joinedAt : Date.now(),
        };

        if (existingIdx >= 0) {
          room.participants[existingIdx] = participant;
        } else {
          room.participants.push(participant);
          const sysMsg = appendSystemMessage(room, `${cleanName} joined from ${platform}`);
          broadcastRoom(room, { type: 'chat:message', message: sysMsg }, msg.clientId);
        }

        sendJson(ws, { type: 'room:state', room: toRoomSnapshot(room) });
        broadcastRoom(room, {
          type: 'room:participants',
          participants: room.participants,
          hostClientId: room.hostClientId,
        });
        return;
      }

      if (!boundRoomCode || !boundClientId) return;
      const room = rooms.get(boundRoomCode);
      if (!room) return;

      const actor = room.participants.find((p) => p.clientId === boundClientId);
      const actorName = actor?.name || 'Listener';

      if (msg.type === 'client:telemetry') {
        if (actor) {
          actor.latencyMs = Math.max(0, Math.min(9999, Math.round(msg.latencyMs)));
          actor.clockOffsetMs = Math.round(msg.clockOffsetMs);
          broadcastRoom(room, {
            type: 'room:participants',
            participants: room.participants,
            hostClientId: room.hostClientId,
          });
        }
        return;
      }

      if (msg.type === 'room:toggle-lock') {
        if (boundClientId !== room.hostClientId) {
          sendJson(ws, { type: 'room:error', message: 'Only the room host can toggle control lock.' });
          return;
        }
        room.hostLocked = Boolean(msg.hostLocked);
        broadcastRoom(room, {
          type: 'room:lock-changed',
          hostLocked: room.hostLocked,
          changedBy: actorName,
        });
        const sysMsg = appendSystemMessage(
          room,
          room.hostLocked ? `${actorName} enabled Host Lock` : `${actorName} opened collaborative controls`
        );
        broadcastRoom(room, { type: 'chat:message', message: sysMsg });
        scheduleRoomsSave();
        return;
      }

      if (msg.type === 'room:transfer-host') {
        if (boundClientId !== room.hostClientId) return;
        const target = room.participants.find((p) => p.clientId === msg.targetClientId);
        if (!target) return;
        room.hostClientId = target.clientId;
        room.participants = room.participants.map((p) => ({
          ...p,
          isHost: p.clientId === target.clientId,
        }));
        broadcastRoom(room, {
          type: 'room:participants',
          participants: room.participants,
          hostClientId: room.hostClientId,
        });
        const sysMsg = appendSystemMessage(room, `${target.name} is now room host`);
        broadcastRoom(room, { type: 'chat:message', message: sysMsg });
        scheduleRoomsSave();
        return;
      }

      if (msg.type === 'playback:command') {
        if (room.hostLocked && boundClientId !== room.hostClientId) {
          sendJson(ws, { type: 'room:error', message: 'Playback controls are locked by the host.' });
          return;
        }

        const now = Date.now();
        const currentPos = getCurrentMediaTime(room.playback, now);

        if (msg.action === 'select' && msg.mediaId) {
          const exists = room.queue.some((item) => item.id === msg.mediaId);
          if (!exists) return;
          room.playback = {
            activeMediaId: msg.mediaId,
            isPlaying: true,
            anchorMediaTime: 0,
            anchorServerTime: now + 260,
            playbackRate: room.playback.playbackRate || 1,
            sequence: room.playback.sequence + 1,
          };
        } else if (msg.action === 'play') {
          const startPos = typeof msg.timeSec === 'number' ? Math.max(0, msg.timeSec) : currentPos;
          room.playback = {
            ...room.playback,
            isPlaying: true,
            anchorMediaTime: startPos,
            anchorServerTime: now + 180,
            sequence: room.playback.sequence + 1,
          };
        } else if (msg.action === 'pause') {
          const pausePos = typeof msg.timeSec === 'number' ? Math.max(0, msg.timeSec) : currentPos;
          room.playback = {
            ...room.playback,
            isPlaying: false,
            anchorMediaTime: pausePos,
            anchorServerTime: now,
            sequence: room.playback.sequence + 1,
          };
        } else if (msg.action === 'seek') {
          const targetPos = typeof msg.timeSec === 'number' ? Math.max(0, msg.timeSec) : currentPos;
          room.playback = {
            ...room.playback,
            anchorMediaTime: targetPos,
            anchorServerTime: room.playback.isPlaying ? now + 180 : now,
            sequence: room.playback.sequence + 1,
          };
        } else if (msg.action === 'rate') {
          const nextRate = Math.max(0.5, Math.min(2, Number(msg.playbackRate) || 1));
          room.playback = {
            ...room.playback,
            anchorMediaTime: currentPos,
            anchorServerTime: now,
            playbackRate: nextRate,
            sequence: room.playback.sequence + 1,
          };
        }

        broadcastRoom(room, {
          type: 'playback:state',
          playback: room.playback,
          actorName,
        });
        scheduleRoomsSave();
        return;
      }

      if (msg.type === 'queue:add') {
        if (room.hostLocked && boundClientId !== room.hostClientId) {
          sendJson(ws, { type: 'room:error', message: 'Queue editing is locked by the host.' });
          return;
        }
        const incoming = msg.item;
        if (!incoming || !incoming.id || !incoming.streamUrl) return;
        // Idempotent guard against duplicate additions
        if (room.queue.some((q) => q.id === incoming.id)) return;

        room.queue.push(incoming);
        const shouldAutoSelect = !room.playback.activeMediaId;
        if (shouldAutoSelect) {
          room.playback = {
            activeMediaId: incoming.id,
            isPlaying: false,
            anchorMediaTime: 0,
            anchorServerTime: Date.now(),
            playbackRate: 1,
            sequence: room.playback.sequence + 1,
          };
        }

        broadcastRoom(room, {
          type: 'queue:updated',
          queue: room.queue,
          activeMediaId: room.playback.activeMediaId,
        });
        if (shouldAutoSelect) {
          broadcastRoom(room, { type: 'playback:state', playback: room.playback, actorName });
        }
        scheduleRoomsSave();
        return;
      }

      if (msg.type === 'queue:remove') {
        if (room.hostLocked && boundClientId !== room.hostClientId) {
          sendJson(ws, { type: 'room:error', message: 'Queue editing is locked by the host.' });
          return;
        }
        const idx = room.queue.findIndex((q) => q.id === msg.mediaId);
        if (idx === -1) return;
        room.queue.splice(idx, 1);

        let playbackChanged = false;
        if (room.playback.activeMediaId === msg.mediaId) {
          const nextItem = room.queue[idx] || room.queue[0] || null;
          room.playback = {
            activeMediaId: nextItem ? nextItem.id : null,
            isPlaying: false,
            anchorMediaTime: 0,
            anchorServerTime: Date.now(),
            playbackRate: 1,
            sequence: room.playback.sequence + 1,
          };
          playbackChanged = true;
        }

        broadcastRoom(room, {
          type: 'queue:updated',
          queue: room.queue,
          activeMediaId: room.playback.activeMediaId,
        });
        if (playbackChanged) {
          broadcastRoom(room, { type: 'playback:state', playback: room.playback, actorName });
        }
        scheduleRoomsSave();
        return;
      }

      if (msg.type === 'chat:send') {
        const cleanText = msg.text.trim().slice(0, 400);
        if (!cleanText) return;
        const chatMsg: ChatMessage = {
          id: crypto.randomUUID(),
          clientId: boundClientId,
          senderName: actorName,
          text: cleanText,
          timestamp: Date.now(),
          kind: msg.kind === 'reaction' ? 'reaction' : 'chat',
        };
        room.messages = [...room.messages.slice(-99), chatMsg];
        broadcastRoom(room, { type: 'chat:message', message: chatMsg });
        scheduleRoomsSave();
        return;
      }

      if (msg.type === 'live:start') {
        if (room.hostLocked && boundClientId !== room.hostClientId) {
          sendJson(ws, { type: 'room:error', message: 'Live streaming is locked by the host.' });
          return;
        }
        const now = Date.now();
        // Pause active queued playback so live stream takes stage cleanly
        if (room.playback.isPlaying) {
          room.playback = {
            ...room.playback,
            anchorMediaTime: getCurrentMediaTime(room.playback, now),
            anchorServerTime: now,
            isPlaying: false,
            sequence: room.playback.sequence + 1,
          };
          broadcastRoom(room, { type: 'playback:state', playback: room.playback, actorName });
        }

        const cleanLabel =
          (typeof msg.sourceLabel === 'string' && msg.sourceLabel.trim().slice(0, 48)) ||
          (msg.sourceKind === 'system' ? 'PC System Audio' : 'Device Audio');

        room.liveBroadcast = {
          broadcasterClientId: boundClientId,
          broadcasterName: actorName,
          broadcasterPlatform: actor?.platform || 'Web',
          sourceKind: msg.sourceKind === 'system' ? 'system' : 'mic',
          sourceLabel: cleanLabel,
          startedAt: now,
        };
        broadcastRoom(room, { type: 'live:state', liveBroadcast: room.liveBroadcast });
        const sysMsg = appendSystemMessage(room, `${actorName} started streaming ${cleanLabel}`);
        broadcastRoom(room, { type: 'chat:message', message: sysMsg });
        return;
      }

      if (msg.type === 'live:stop') {
        if (!room.liveBroadcast) return;
        if (
          room.liveBroadcast.broadcasterClientId !== boundClientId &&
          boundClientId !== room.hostClientId
        ) {
          return;
        }
        room.liveBroadcast = null;
        broadcastRoom(room, { type: 'live:state', liveBroadcast: null });
        const sysMsg = appendSystemMessage(room, `${actorName} ended live audio stream`);
        broadcastRoom(room, { type: 'chat:message', message: sysMsg });
        return;
      }

      if (msg.type === 'live:signal') {
        const targetId = typeof msg.targetClientId === 'string' ? msg.targetClientId : '';
        if (!targetId || targetId === boundClientId) return;
        const targetSocket = room.sockets.get(targetId);
        if (!targetSocket) return;
        sendJson(targetSocket, {
          type: 'live:signal',
          fromClientId: boundClientId,
          signalType: msg.signalType,
          sdp: msg.sdp,
          candidate: msg.candidate,
        });
      }
    });

    ws.on('close', () => {
      if (!boundRoomCode || !boundClientId) return;
      const room = rooms.get(boundRoomCode);
      if (!room) return;

      const currentSocket = room.sockets.get(boundClientId);
      if (currentSocket === ws) {
        room.sockets.delete(boundClientId);
        const departed = room.participants.find((p) => p.clientId === boundClientId);
        room.participants = room.participants.filter((p) => p.clientId !== boundClientId);

        if (room.liveBroadcast?.broadcasterClientId === boundClientId) {
          room.liveBroadcast = null;
          broadcastRoom(room, { type: 'live:state', liveBroadcast: null });
        }

        if (room.hostClientId === boundClientId && room.participants.length > 0) {
          room.hostClientId = room.participants[0].clientId;
          room.participants[0].isHost = true;
          const promoteMsg = appendSystemMessage(room, `${room.participants[0].name} assumed host control`);
          broadcastRoom(room, { type: 'chat:message', message: promoteMsg });
        }

        if (departed) {
          const leaveMsg = appendSystemMessage(room, `${departed.name} disconnected`);
          broadcastRoom(room, { type: 'chat:message', message: leaveMsg });
        }

        broadcastRoom(room, {
          type: 'room:participants',
          participants: room.participants,
          hostClientId: room.hostClientId,
        });
      }
    });
  });

  server.listen(PORT, '0.0.0.0', () => {
    const lanIps = getLanIPv4Addresses();
    console.log(`Resonance Jam studio server listening on http://localhost:${PORT} (127.0.0.1:${PORT})`);
    if (lanIps.length > 0) {
      console.log(`Wi-Fi LAN devices: ${lanIps.map((ip) => `http://${ip}:${PORT}`).join(', ')}`);
    }
  });

  const handleShutdown = () => {
    saveRoomsNow();
    process.exit(0);
  };
  process.once('SIGINT', handleShutdown);
  process.once('SIGTERM', handleShutdown);
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
