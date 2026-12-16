export type RoomMode = 'music' | 'movie';
export type MediaKind = 'audio' | 'video';
export type MediaSourceType = 'upload' | 'url' | 'sample' | 'catalog' | 'spotify';
export type DevicePlatform = 'Windows' | 'Android' | 'macOS' | 'iOS' | 'Linux' | 'Web';

export interface CatalogTrack {
  id: string;
  title: string;
  artist: string;
  album?: string;
  artworkUrl?: string;
  durationSec: number;
  streamUrl: string;
  source: 'audius' | 'itunes' | 'spotify';
  genre?: string;
  spotifyUri?: string;
}

export interface SpotifyAuthStatus {
  configured: boolean;
  connected: boolean;
  profile?: {
    displayName: string;
    product?: string;
    avatarUrl?: string;
  };
}

export type SpatialPreset = 'studio' | 'cinema' | 'lounge' | 'bypass';

export interface SpatialSettings {
  enabled: boolean;
  preset: SpatialPreset;
  azimuthDeg: number; // -180 to 180
  elevationDeg: number; // -45 to 45
  distance: number; // 0.6 to 3.0
  reverbMix: number; // 0 to 0.75
  bassBoostDb: number; // -6 to 10
  vocalPresenceDb: number; // -4 to 8
}

export interface MediaItem {
  id: string;
  title: string;
  subtitle: string;
  kind: MediaKind;
  sourceType: MediaSourceType;
  streamUrl: string;
  artworkUrl?: string;
  mimeType: string;
  durationSec?: number;
  addedBy: string;
  addedAt: number;
  sizeBytes?: number;
}

export interface PlaybackState {
  activeMediaId: string | null;
  isPlaying: boolean;
  anchorMediaTime: number;
  anchorServerTime: number;
  playbackRate: number;
  sequence: number;
}

export interface Participant {
  clientId: string;
  name: string;
  platform: DevicePlatform;
  isHost: boolean;
  latencyMs: number;
  clockOffsetMs: number;
  joinedAt: number;
}

export interface ChatMessage {
  id: string;
  clientId: string;
  senderName: string;
  text: string;
  timestamp: number;
  kind: 'chat' | 'system' | 'reaction';
}

export interface LiveBroadcastState {
  broadcasterClientId: string;
  broadcasterName: string;
  broadcasterPlatform: DevicePlatform;
  sourceKind: 'system' | 'mic';
  sourceLabel: string;
  startedAt: number;
}

export interface RoomSnapshot {
  code: string;
  name: string;
  mode: RoomMode;
  hostClientId: string;
  hostLocked: boolean;
  queue: MediaItem[];
  playback: PlaybackState;
  participants: Participant[];
  messages: ChatMessage[];
  liveBroadcast?: LiveBroadcastState | null;
  createdAt: number;
}

export type LiveSignalType = 'offer' | 'answer' | 'ice';

export interface LiveSignalPayload {
  sdp?: { type: 'offer' | 'answer' | 'pranswer' | 'rollback'; sdp?: string };
  candidate?: {
    candidate?: string;
    sdpMid?: string | null;
    sdpMLineIndex?: number | null;
    usernameFragment?: string | null;
  };
}

export type ClientToServerMessage =
  | { type: 'clock:ping'; t0: number }
  | { type: 'client:telemetry'; latencyMs: number; clockOffsetMs: number }
  | {
      type: 'room:join';
      code: string;
      clientId: string;
      name: string;
      platform: DevicePlatform;
    }
  | { type: 'room:toggle-lock'; hostLocked: boolean }
  | { type: 'room:transfer-host'; targetClientId: string }
  | {
      type: 'playback:command';
      action: 'play' | 'pause' | 'seek' | 'rate' | 'select';
      mediaId?: string;
      timeSec?: number;
      playbackRate?: number;
    }
  | { type: 'queue:add'; item: MediaItem }
  | { type: 'queue:remove'; mediaId: string }
  | { type: 'chat:send'; text: string; kind?: 'chat' | 'reaction' }
  | { type: 'live:start'; sourceKind: 'system' | 'mic'; sourceLabel: string }
  | { type: 'live:stop' }
  | {
      type: 'live:signal';
      targetClientId: string;
      signalType: LiveSignalType;
      sdp?: LiveSignalPayload['sdp'];
      candidate?: LiveSignalPayload['candidate'];
    };

export type ServerToClientMessage =
  | { type: 'clock:pong'; t0: number; serverTime: number }
  | { type: 'room:state'; room: RoomSnapshot }
  | { type: 'room:participants'; participants: Participant[]; hostClientId: string }
  | { type: 'room:lock-changed'; hostLocked: boolean; changedBy: string }
  | { type: 'playback:state'; playback: PlaybackState; actorName?: string }
  | { type: 'queue:updated'; queue: MediaItem[]; activeMediaId: string | null }
  | { type: 'chat:message'; message: ChatMessage }
  | { type: 'live:state'; liveBroadcast: LiveBroadcastState | null }
  | {
      type: 'live:signal';
      fromClientId: string;
      signalType: LiveSignalType;
      sdp?: LiveSignalPayload['sdp'];
      candidate?: LiveSignalPayload['candidate'];
    }
  | { type: 'room:error'; message: string };

export interface NetworkInfo {
  port: number;
  lanIps: string[];
  lanUrls: string[];
  currentOrigin: string;
  isLocalRequest: boolean;
  isHttps: boolean;
  spotifyCallbackUrl: string;
  recommendedSpotifyCallbackUrl: string;
}

