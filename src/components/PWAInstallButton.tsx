import React, { useState } from 'react';
import { Download, MonitorSmartphone, WifiOff, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';

export const PWAInstallButton: React.FC<{ variant?: 'header' | 'panel' }> = ({
  variant = 'header',
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => {
          void install();
        }}
        className={
          variant === 'header'
            ? 'inline-flex items-center gap-2 rounded-lg bg-amber-500 px-4 py-2 text-sm font-medium text-neutral-950 transition hover:bg-amber-400 active:scale-[0.98] whitespace-nowrap shrink-0 min-h-[40px]'
            : 'inline-flex w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 py-3 text-sm font-semibold text-neutral-950 transition hover:bg-amber-400 active:scale-[0.98] min-h-[44px]'
        }
      >
        <Download className="h-4 w-4 shrink-0" />
        <span>Install App</span>
      </button>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setShowGuide(true)}
        className={
          variant === 'header'
            ? 'inline-flex items-center gap-2 rounded-lg border border-white/15 bg-white/5 px-4 py-2 text-sm font-medium text-[#F4F4F6] transition hover:bg-white/10 whitespace-nowrap shrink-0 min-h-[40px]'
            : 'inline-flex w-full items-center justify-center gap-2 rounded-xl border border-white/12 bg-white/5 px-4 py-3 text-sm font-medium text-[#F4F4F6] transition hover:bg-white/10 min-h-[44px]'
        }
      >
        <MonitorSmartphone className="h-4 w-4 shrink-0 text-amber-400" />
        <span>{isIOS ? 'Install on iOS' : 'Android & Windows App'}</span>
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-guide-title"
        >
          <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#171A21] p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 id="pwa-guide-title" className="font-display text-lg font-semibold text-[#F4F4F6]">
                  Install Resonance Jam
                </h3>
                <p className="mt-1 text-sm text-[#9CA3AF]">
                  Run as a standalone studio app on Windows or Android with full background media controls.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Close install instructions"
                className="flex h-10 w-10 items-center justify-center rounded-lg text-[#9CA3AF] hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-5 space-y-4 border-t border-white/8 pt-4 text-sm text-[#D1D5DB]">
              {isIOS ? (
                <div className="space-y-2">
                  <p className="font-medium text-white">iPhone &amp; iPad (Safari)</p>
                  <p className="text-[#9CA3AF]">
                    1. Tap the Share button in the Safari toolbar.
                  </p>
                  <p className="text-[#9CA3AF]">
                    2. Scroll down and select Add to Home Screen.
                  </p>
                </div>
              ) : (
                <>
                  <div className="space-y-1">
                    <p className="font-medium text-white">Android (Chrome / Edge)</p>
                    <p className="text-[#9CA3AF]">
                      Open the browser menu and tap Install app or Add to Home screen for full-screen standalone playback.
                    </p>
                  </div>
                  <div className="space-y-1">
                    <p className="font-medium text-white">Windows 10 / 11 (Edge / Chrome)</p>
                    <p className="text-[#9CA3AF]">
                      Click the App Available icon in the address bar or open Browser Menu &gt; Apps &gt; Install Resonance Jam.
                    </p>
                  </div>
                </>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="mt-6 w-full rounded-xl bg-amber-500 py-2.5 text-sm font-semibold text-neutral-950 transition hover:bg-amber-400 min-h-[44px]"
            >
              Done
            </button>
          </div>
        </div>
      )}
    </>
  );
};

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div className="fixed bottom-20 left-4 z-50 flex items-center gap-2 rounded-xl border border-amber-500/30 bg-[#171A21]/95 px-3.5 py-2 text-xs font-medium text-amber-200 shadow-lg backdrop-blur-md lg:bottom-4">
      <WifiOff className="h-3.5 w-3.5 text-amber-400" />
      <span>Offline Mode — Reconnecting when network returns</span>
    </div>
  );
};
