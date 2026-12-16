import React, { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import { Check, Copy, Globe, QrCode, Wifi, X } from 'lucide-react';
import type { NetworkInfo } from '../types';

interface QrInviteModalProps {
  roomCode: string;
  isOpen: boolean;
  onClose: () => void;
  onCopied?: (message: string) => void;
}

export const QrInviteModal: React.FC<QrInviteModalProps> = ({
  roomCode,
  isOpen,
  onClose,
  onCopied,
}) => {
  const [networkInfo, setNetworkInfo] = useState<NetworkInfo | null>(null);
  const [mode, setMode] = useState<'lan' | 'current'>('lan');
  const [selectedLanIndex, setSelectedLanIndex] = useState(0);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    fetch('/api/network-info')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: NetworkInfo | null) => {
        if (!active || !data) return;
        setNetworkInfo(data);
        const host = window.location.hostname;
        const isLoopback = host === 'localhost' || host === '127.0.0.1';
        if (isLoopback && data.lanUrls.length > 0) {
          setMode('lan');
        } else {
          setMode('current');
        }
      })
      .catch(() => {
        // Fallback to window.location.origin
      });
    return () => {
      active = false;
    };
  }, [isOpen]);

  const currentJoinUrl = useMemo(
    () => `${typeof window !== 'undefined' ? window.location.origin : ''}/?room=${roomCode}`,
    [roomCode]
  );

  const lanJoinUrls = useMemo(() => {
    if (!networkInfo?.lanUrls?.length) return [];
    return networkInfo.lanUrls.map((base) => `${base}/?room=${roomCode}`);
  }, [networkInfo, roomCode]);

  const activeUrl =
    mode === 'lan' && lanJoinUrls.length > 0
      ? lanJoinUrls[Math.min(selectedLanIndex, lanJoinUrls.length - 1)]
      : currentJoinUrl;

  useEffect(() => {
    if (!isOpen || !activeUrl) return;
    let cancelled = false;
    QRCode.toDataURL(activeUrl, {
      width: 240,
      margin: 2,
      color: {
        dark: '#0B0C0F',
        light: '#F4F4F6',
      },
    })
      .then((dataUrl) => {
        if (!cancelled) setQrDataUrl(dataUrl);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl('');
      });
    return () => {
      cancelled = true;
    };
  }, [activeUrl, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(activeUrl);
      setCopied(true);
      onCopied?.('Invite link copied to clipboard');
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      onCopied?.(`Room code: ${roomCode}`);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="qr-invite-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#111318] p-5 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-medium text-amber-400">
              <QrCode className="h-3.5 w-3.5" />
              <span>Multi-Device Room Invite</span>
            </div>
            <h2 id="qr-invite-title" className="mt-1 font-display text-lg font-semibold text-[#F4F4F6]">
              Join Room <span className="font-mono-tabular text-amber-400">{roomCode}</span>
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close invite dialog"
            className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/10 bg-[#0B0C0F] text-[#9CA3AF] transition hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* LAN vs Current / Tunnel Switcher */}
        <div className="mt-4 grid grid-cols-2 gap-1 rounded-xl border border-white/8 bg-[#0B0C0F] p-1">
          <button
            type="button"
            disabled={lanJoinUrls.length === 0}
            onClick={() => setMode('lan')}
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-medium transition min-h-[40px] disabled:opacity-40 ${
              mode === 'lan' ? 'bg-[#1D212A] text-amber-300' : 'text-[#9CA3AF] hover:text-white'
            }`}
          >
            <Wifi className="h-3.5 w-3.5" />
            <span>Same Wi-Fi (LAN)</span>
          </button>
          <button
            type="button"
            onClick={() => setMode('current')}
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-medium transition min-h-[40px] ${
              mode === 'current' ? 'bg-[#1D212A] text-amber-300' : 'text-[#9CA3AF] hover:text-white'
            }`}
          >
            <Globe className="h-3.5 w-3.5" />
            <span>Current / Tunnel</span>
          </button>
        </div>

        {mode === 'lan' && lanJoinUrls.length > 1 && (
          <div className="mt-3">
            <label htmlFor="lan-adapter-select" className="block text-[11px] text-[#9CA3AF]">
              Local Network Adapter
            </label>
            <select
              id="lan-adapter-select"
              value={selectedLanIndex}
              onChange={(e) => setSelectedLanIndex(Number(e.target.value))}
              className="mt-1 w-full rounded-xl border border-white/10 bg-[#0B0C0F] px-3 py-2 text-xs text-[#F4F4F6] focus:border-amber-500 focus:outline-none"
            >
              {networkInfo?.lanIps.map((ip, idx) => (
                <option key={ip} value={idx}>
                  {ip} (Port {networkInfo.port})
                </option>
              ))}
            </select>
          </div>
        )}

        {/* QR Code Plate */}
        <div className="mt-4 flex flex-col items-center rounded-xl border border-white/8 bg-[#0B0C0F] p-5">
          {qrDataUrl ? (
            <div className="overflow-hidden rounded-xl bg-[#F4F4F6] p-2.5 shadow-lg">
              <img
                src={qrDataUrl}
                alt={`QR code to join room ${roomCode}`}
                className="h-44 w-44 block"
              />
            </div>
          ) : (
            <div className="flex h-44 w-44 items-center justify-center rounded-xl bg-[#171A21] text-xs text-[#9CA3AF]">
              Generating QR...
            </div>
          )}

          <p className="mt-3 text-center text-xs text-[#9CA3AF]">
            {mode === 'lan'
              ? 'Scan with your Android or iOS camera on the same Wi-Fi network.'
              : 'Share your active tunnel or browser URL for remote devices.'}
          </p>
        </div>

        {/* Copyable Link Bar */}
        <div className="mt-4 flex gap-2">
          <input
            type="text"
            readOnly
            value={activeUrl}
            aria-label="Invite link"
            onFocus={(e) => e.currentTarget.select()}
            className="font-mono-tabular min-w-0 flex-1 rounded-xl border border-white/10 bg-[#0B0C0F] px-3 py-2.5 text-xs text-[#D1D5DB] focus:border-amber-500 focus:outline-none"
          />
          <button
            type="button"
            onClick={() => {
              void handleCopy();
            }}
            className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2.5 text-xs font-semibold text-neutral-950 transition hover:bg-amber-400 whitespace-nowrap shrink-0 min-h-[44px]"
          >
            {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>
        </div>

        {mode === 'current' && currentJoinUrl.includes('localhost') && (
          <p className="mt-3 text-[11px] leading-relaxed text-[#9CA3AF]">
            Running locally? Use <span className="text-[#F4F4F6]">Same Wi-Fi (LAN)</span> for phones at home, or expose port{' '}
            <span className="font-mono-tabular text-[#D1D5DB]">{networkInfo?.port || 3000}</span> with{' '}
            <span className="font-mono-tabular text-[#D1D5DB]">ngrok</span> / <span className="font-mono-tabular text-[#D1D5DB]">cloudflared</span> for remote guests.
          </p>
        )}
      </div>
    </div>
  );
};
