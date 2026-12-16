import React, { useState } from 'react';
import { ArrowRight, Film, Headphones, Music, Radio, ShieldCheck, Smartphone } from 'lucide-react';
import type { RoomMode } from '../types';

interface LobbyViewProps {
  defaultUserName: string;
  initialJoinCode?: string;
  onCreateRoom: (params: { roomName: string; mode: RoomMode; userName: string }) => Promise<void>;
  onJoinRoom: (params: { code: string; userName: string }) => Promise<void>;
  lobbyError: string | null;
  isSubmitting: boolean;
}

export const LobbyView: React.FC<LobbyViewProps> = ({
  defaultUserName,
  initialJoinCode = '',
  onCreateRoom,
  onJoinRoom,
  lobbyError,
  isSubmitting,
}) => {
  const [activeTab, setActiveTab] = useState<'create' | 'join'>(initialJoinCode ? 'join' : 'create');
  const [userName, setUserName] = useState(defaultUserName);
  const [roomName, setRoomName] = useState('Friday Vinyl & Cinema');
  const [mode, setMode] = useState<RoomMode>('music');
  const [joinCode, setJoinCode] = useState(initialJoinCode);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = userName.trim() || 'Listener';
    if (activeTab === 'create') {
      void onCreateRoom({ roomName: roomName.trim() || 'Acoustic Jam', mode, userName: cleanName });
    } else {
      void onJoinRoom({ code: joinCode.trim().toUpperCase(), userName: cleanName });
    }
  };

  return (
    <main className="mx-auto w-full max-w-[1440px] px-4 py-8 sm:px-8 lg:py-12">
      {/* Asymmetric 2-column Studio Hero Split */}
      <section className="grid grid-cols-1 items-stretch gap-8 lg:grid-cols-12">
        <div className="flex flex-col justify-between rounded-2xl border border-white/8 bg-[#111318] p-6 sm:p-8 lg:col-span-6">
          <div>
            <p className="text-xs font-medium tracking-wider text-amber-400">
              Synchronized Audio &amp; Cinema Studio
            </p>
            <h1
              className="mt-3 font-display text-3xl font-bold leading-[1.12] tracking-tight text-[#F4F4F6] sm:text-4xl lg:text-5xl"
              style={{ textWrap: 'balance' }}
            >
              Listen together and watch in lockstep across every screen.
            </h1>
            <p className="mt-4 max-w-xl text-base leading-relaxed text-[#9CA3AF]">
              Stream local music files, movies, or direct media URLs with millisecond clock alignment, personal 3D HRTF spatial soundstage, and real-time shared controls across Windows and Android.
            </p>
          </div>

          <div className="mt-8 border-t border-white/8 pt-6">
            {/* Segmented Mode Switch: Create vs Join */}
            <div className="inline-flex rounded-xl bg-[#0B0C0F] p-1 border border-white/8" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'create'}
                onClick={() => setActiveTab('create')}
                className={`rounded-lg px-4 py-2 text-sm font-medium transition whitespace-nowrap shrink-0 min-h-[40px] ${
                  activeTab === 'create'
                    ? 'bg-[#1D212A] text-[#F4F4F6] shadow-sm'
                    : 'text-[#9CA3AF] hover:text-[#F4F4F6]'
                }`}
              >
                Create JAM Room
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'join'}
                onClick={() => setActiveTab('join')}
                className={`rounded-lg px-4 py-2 text-sm font-medium transition whitespace-nowrap shrink-0 min-h-[40px] ${
                  activeTab === 'join'
                    ? 'bg-[#1D212A] text-[#F4F4F6] shadow-sm'
                    : 'text-[#9CA3AF] hover:text-[#F4F4F6]'
                }`}
              >
                Join with Code
              </button>
            </div>

            <form onSubmit={handleSubmit} className="mt-5 space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="display-name" className="block text-xs font-medium text-[#9CA3AF]">
                    Your Name
                  </label>
                  <input
                    id="display-name"
                    type="text"
                    required
                    maxLength={28}
                    value={userName}
                    onChange={(e) => setUserName(e.target.value)}
                    placeholder="Alex"
                    className="mt-1.5 w-full rounded-xl border border-white/10 bg-[#0B0C0F] px-3.5 py-2.5 text-sm text-[#F4F4F6] placeholder-[#6B7280] focus:border-amber-500 focus:outline-none min-h-[44px]"
                  />
                </div>

                {activeTab === 'create' ? (
                  <div>
                    <label htmlFor="room-name" className="block text-xs font-medium text-[#9CA3AF]">
                      Session Title
                    </label>
                    <input
                      id="room-name"
                      type="text"
                      maxLength={48}
                      value={roomName}
                      onChange={(e) => setRoomName(e.target.value)}
                      placeholder="Friday Vinyl & Cinema"
                      className="mt-1.5 w-full rounded-xl border border-white/10 bg-[#0B0C0F] px-3.5 py-2.5 text-sm text-[#F4F4F6] placeholder-[#6B7280] focus:border-amber-500 focus:outline-none min-h-[44px]"
                    />
                  </div>
                ) : (
                  <div>
                    <label htmlFor="join-code" className="block text-xs font-medium text-[#9CA3AF]">
                      6-Character Room Code
                    </label>
                    <input
                      id="join-code"
                      type="text"
                      required
                      maxLength={6}
                      value={joinCode}
                      onChange={(e) => setJoinCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
                      placeholder="JAM482"
                      className="font-mono-tabular mt-1.5 w-full rounded-xl border border-white/10 bg-[#0B0C0F] px-3.5 py-2.5 text-sm uppercase tracking-widest text-[#F4F4F6] placeholder-[#6B7280] focus:border-amber-500 focus:outline-none min-h-[44px]"
                    />
                  </div>
                )}
              </div>

              {activeTab === 'create' && (
                <div>
                  <span className="block text-xs font-medium text-[#9CA3AF]">Session Format</span>
                  <div className="mt-1.5 grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => setMode('music')}
                      className={`flex items-center justify-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-medium transition min-h-[44px] ${
                        mode === 'music'
                          ? 'border-amber-500/60 bg-amber-500/12 text-amber-300'
                          : 'border-white/8 bg-[#0B0C0F] text-[#9CA3AF] hover:text-white'
                      }`}
                    >
                      <Music className="h-4 w-4 shrink-0" />
                      <span>Music Listening</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setMode('movie')}
                      className={`flex items-center justify-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-medium transition min-h-[44px] ${
                        mode === 'movie'
                          ? 'border-amber-500/60 bg-amber-500/12 text-amber-300'
                          : 'border-white/8 bg-[#0B0C0F] text-[#9CA3AF] hover:text-white'
                      }`}
                    >
                      <Film className="h-4 w-4 shrink-0" />
                      <span>Movie Watch Party</span>
                    </button>
                  </div>
                </div>
              )}

              {lobbyError && (
                <p role="alert" className="text-sm font-medium text-rose-400">
                  {lobbyError}
                </p>
              )}

              <button
                type="submit"
                disabled={isSubmitting}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-6 py-3 text-sm font-semibold text-neutral-950 transition hover:bg-amber-400 active:scale-[0.99] disabled:opacity-60 min-h-[48px]"
              >
                <span>
                  {isSubmitting
                    ? 'Connecting Studio...'
                    : activeTab === 'create'
                    ? 'Start Synced Session'
                    : 'Enter Room'}
                </span>
                <ArrowRight className="h-4 w-4 shrink-0" />
              </button>
            </form>
          </div>
        </div>

        {/* Right Hero Screening Room Visual */}
        <div className="relative overflow-hidden rounded-2xl border border-white/8 bg-[#111318] lg:col-span-6 min-h-[300px]">
          <img
            src="/src/assets/images/cinema_reel_poster_1797314776876.jpg"
            alt="Dark acoustic cinema screening studio with warm amber cove lighting"
            referrerPolicy="no-referrer"
            className="h-full w-full object-cover lg:absolute lg:inset-0"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#0B0C0F] via-[#0B0C0F]/45 to-transparent" />
          <div className="relative flex h-full flex-col justify-end p-6 sm:p-8 lg:min-h-[480px]">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#D1D5DB]">
              <span>NTP Clock Calibration</span>
              <span aria-hidden="true">·</span>
              <span>HRTF Binaural Audio</span>
              <span aria-hidden="true">·</span>
              <span>206 Byte-Range Streaming</span>
            </div>
            <h2 className="mt-2 font-display text-2xl font-semibold text-[#F4F4F6]">
              Built for shared speakers and headphones alike.
            </h2>
            <p className="mt-2 max-w-md text-sm text-[#9CA3AF]">
              Each listener tunes their own 3D spatial soundstage locally while play, pause, and timeline seeks stay tightly aligned across every Windows and Android device in the room.
            </p>
          </div>
        </div>
      </section>

      {/* Studio Capabilities Row */}
      <section
        id="capabilities"
        className="mt-10 grid grid-cols-1 gap-6 border-t border-white/8 pt-8 sm:grid-cols-2 lg:grid-cols-4"
      >
        <div className="space-y-2">
          <Radio className="h-5 w-5 text-amber-400" />
          <h3 className="font-display text-base font-semibold text-[#F4F4F6]">
            Sub-Frame Clock Alignment
          </h3>
          <p className="text-sm leading-relaxed text-[#9CA3AF]">
            Continuous round-trip ping calibration computes clock offset and smoothly nudges drift without jarring audio skips.
          </p>
        </div>

        <div className="space-y-2">
          <Headphones className="h-5 w-5 text-amber-400" />
          <h3 className="font-display text-base font-semibold text-[#F4F4F6]">
            Personal 3D Spatial Radar
          </h3>
          <p className="text-sm leading-relaxed text-[#9CA3AF]">
            Interactive Web Audio HRTF panning, virtual room acoustics, and cinema bass warmth tailored per listener.
          </p>
        </div>

        <div className="space-y-2">
          <ShieldCheck className="h-5 w-5 text-amber-400" />
          <h3 className="font-display text-base font-semibold text-[#F4F4F6]">
            Collaborative or Host Locked
          </h3>
          <p className="text-sm leading-relaxed text-[#9CA3AF]">
            Anyone in the room can queue tracks and scrub the timeline, or the host can lock controls with one click.
          </p>
        </div>

        <div className="space-y-2">
          <Smartphone className="h-5 w-5 text-amber-400" />
          <h3 className="font-display text-base font-semibold text-[#F4F4F6]">
            Android &amp; Windows PWA
          </h3>
          <p className="text-sm leading-relaxed text-[#9CA3AF]">
            Install directly from Chrome or Edge for a standalone desktop window, home-screen launch, and lock-screen media keys.
          </p>
        </div>
      </section>
    </main>
  );
};
