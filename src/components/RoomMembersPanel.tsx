import React, { useEffect, useRef, useState } from 'react';
import { Check, Copy, Crown, Laptop, Lock, QrCode, Send, Smartphone, Unlock } from 'lucide-react';
import type { ChatMessage, Participant } from '../types';
import { PWAInstallButton } from './PWAInstallButton';

interface RoomMembersPanelProps {
  roomCode: string;
  participants: Participant[];
  messages: ChatMessage[];
  clientId: string;
  isHost: boolean;
  hostLocked: boolean;
  onToggleLock: (locked: boolean) => void;
  onTransferHost: (targetClientId: string) => void;
  onSendChat: (text: string, kind?: 'chat' | 'reaction') => void;
  onOpenQrInvite?: () => void;
}

export const RoomMembersPanel: React.FC<RoomMembersPanelProps> = ({
  roomCode,
  participants,
  messages,
  clientId,
  isHost,
  hostLocked,
  onToggleLock,
  onTransferHost,
  onSendChat,
  onOpenQrInvite,
}) => {
  const [chatText, setChatText] = useState('');
  const [copied, setCopied] = useState(false);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  const handleCopyInvite = async () => {
    const shareUrl = `${window.location.origin}/?room=${roomCode}`;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback selection copy
    }
  };

  const handleSubmitChat = (e: React.FormEvent) => {
    e.preventDefault();
    if (!chatText.trim()) return;
    onSendChat(chatText.trim(), 'chat');
    setChatText('');
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Room Invite & Host Lock Governance */}
      <div className="rounded-xl border border-white/8 bg-[#0B0C0F] p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <p className="text-xs text-[#9CA3AF]">Room Invite Code</p>
            <p className="font-mono-tabular mt-0.5 text-lg font-semibold tracking-widest text-amber-400">
              {roomCode}
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            {onOpenQrInvite && (
              <button
                type="button"
                onClick={onOpenQrInvite}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-2 text-xs font-medium text-amber-300 transition hover:bg-amber-500/20 min-h-[40px]"
              >
                <QrCode className="h-3.5 w-3.5" />
                <span>QR / LAN</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                void handleCopyInvite();
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/12 bg-[#171A21] px-3 py-2 text-xs font-medium text-[#F4F4F6] transition hover:bg-white/10 min-h-[40px]"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-white/8 pt-3">
          <div className="min-w-0">
            <p className="text-xs font-medium text-[#F4F4F6]">Playback Control Mode</p>
            <p className="text-xs text-[#9CA3AF]">
              {hostLocked ? 'Host-only playback & queue' : 'Collaborative across all devices'}
            </p>
          </div>
          {isHost ? (
            <button
              type="button"
              onClick={() => onToggleLock(!hostLocked)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition whitespace-nowrap shrink-0 min-h-[40px] ${
                hostLocked
                  ? 'bg-amber-500 text-neutral-950'
                  : 'border border-white/12 bg-[#171A21] text-[#F4F4F6] hover:bg-white/10'
              }`}
            >
              {hostLocked ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
              <span>{hostLocked ? 'Locked' : 'Host Lock'}</span>
            </button>
          ) : (
            <span className="text-xs font-medium text-[#9CA3AF]">
              {hostLocked ? 'Locked' : 'Open'}
            </span>
          )}
        </div>
      </div>

      {/* Connected Devices List */}
      <div>
        <div className="flex items-center justify-between text-xs text-[#9CA3AF]">
          <span className="font-medium text-[#F4F4F6]">Connected Devices</span>
          <span className="font-mono-tabular">{participants.length} active</span>
        </div>

        <ul className="mt-2.5 divide-y divide-white/8 rounded-xl border border-white/8 bg-[#0B0C0F]">
          {participants.map((p) => {
            const isMobile = p.platform === 'Android' || p.platform === 'iOS';
            const isSelf = p.clientId === clientId;
            return (
              <li key={p.clientId} className="flex items-center justify-between gap-2 px-3 py-2.5">
                <div className="flex min-w-0 items-center gap-2.5">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#171A21] text-[#9CA3AF]">
                    {isMobile ? (
                      <Smartphone className="h-4 w-4 text-amber-400" />
                    ) : (
                      <Laptop className="h-4 w-4 text-amber-400" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-[#F4F4F6]">
                      {p.name}
                      {isSelf ? ' (You)' : ''}
                    </p>
                    <p className="truncate text-xs text-[#9CA3AF]">
                      {p.platform}
                      {p.isHost ? ' · Host' : ''}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <span className="font-mono-tabular text-xs text-[#9CA3AF]">
                    {p.latencyMs}ms
                  </span>
                  {isHost && !isSelf && (
                    <button
                      type="button"
                      onClick={() => onTransferHost(p.clientId)}
                      title="Promote to host"
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-[#6B7280] hover:bg-white/5 hover:text-amber-400"
                    >
                      <Crown className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </div>

      {/* Live Room Chat */}
      <div className="flex flex-col border-t border-white/8 pt-4">
        <span className="text-xs font-medium text-[#F4F4F6]">Room Chat</span>
        <div className="mt-2 h-44 overflow-y-auto rounded-xl border border-white/8 bg-[#0B0C0F] p-3 space-y-2">
          {messages.length === 0 ? (
            <p className="text-center text-xs text-[#6B7280] py-10">
              Say hello or drop a timestamp note for the room.
            </p>
          ) : (
            messages.map((m) => (
              <div key={m.id} className="text-xs leading-relaxed">
                {m.kind === 'system' ? (
                  <p className="text-[#6B7280]">{m.text}</p>
                ) : (
                  <p className="text-[#D1D5DB]">
                    <span className="font-semibold text-amber-300">{m.senderName}: </span>
                    <span>{m.text}</span>
                  </p>
                )}
              </div>
            ))
          )}
          <div ref={chatEndRef} />
        </div>

        <form onSubmit={handleSubmitChat} className="mt-2.5 flex gap-2">
          <input
            type="text"
            maxLength={400}
            value={chatText}
            onChange={(e) => setChatText(e.target.value)}
            placeholder="Message room..."
            className="flex-1 rounded-xl border border-white/10 bg-[#0B0C0F] px-3 py-2 text-sm text-[#F4F4F6] placeholder-[#6B7280] focus:border-amber-500 focus:outline-none min-h-[42px]"
          />
          <button
            type="submit"
            disabled={!chatText.trim()}
            aria-label="Send message"
            className="flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-xl bg-amber-500 text-neutral-950 transition hover:bg-amber-400 disabled:opacity-40"
          >
            <Send className="h-4 w-4" />
          </button>
        </form>
      </div>

      {/* Mobile / Desktop App Install Action */}
      <div className="border-t border-white/8 pt-4">
        <PWAInstallButton variant="panel" />
      </div>
    </div>
  );
};
