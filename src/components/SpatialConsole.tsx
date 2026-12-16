import React, { useRef, useState } from 'react';
import { Headphones, RotateCcw } from 'lucide-react';
import { DEFAULT_SPATIAL_SETTINGS, SPATIAL_PRESETS } from '../audio/spatialEngine';
import type { SpatialPreset, SpatialSettings } from '../types';

interface SpatialConsoleProps {
  settings: SpatialSettings;
  spatialReady: boolean;
  onChange: (next: SpatialSettings) => void;
}

export const SpatialConsole: React.FC<SpatialConsoleProps> = ({
  settings,
  spatialReady,
  onChange,
}) => {
  const padRef = useRef<HTMLDivElement | null>(null);
  const [dragging, setDragging] = useState(false);

  const updateFromPointer = (clientX: number, clientY: number) => {
    const pad = padRef.current;
    if (!pad) return;
    const rect = pad.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const maxR = rect.width / 2 - 14;
    const dx = clientX - cx;
    const dy = clientY - cy;

    // 0 deg = straight ahead (top), +90 = right, -90 = left, +-180 = behind
    const rad = Math.atan2(dx, -dy);
    const azimuthDeg = Math.round((rad * 180) / Math.PI);
    const normDist = Math.min(1, Math.hypot(dx, dy) / Math.max(1, maxR));
    const distance = Number((0.6 + normDist * 2.2).toFixed(2));

    onChange({
      ...settings,
      enabled: true,
      azimuthDeg,
      distance,
    });
  };

  const applyPreset = (preset: SpatialPreset) => {
    onChange({
      enabled: preset !== 'bypass',
      preset,
      ...SPATIAL_PRESETS[preset],
    });
  };

  // Convert azimuthDeg & distance to radar XY %
  const normR = Math.min(1, Math.max(0, (settings.distance - 0.6) / 2.2));
  const rad = (settings.azimuthDeg * Math.PI) / 180;
  const dotX = 50 + Math.sin(rad) * normR * 40;
  const dotY = 50 - Math.cos(rad) * normR * 40;

  return (
    <div className="flex flex-col gap-5">
      {/* Header + Master Spatial Toggle */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Headphones className="h-4 w-4 text-amber-400" />
          <div>
            <p className="text-sm font-medium text-[#F4F4F6]">HRTF 3D Soundstage</p>
            <p className="text-xs text-[#9CA3AF]">
              {spatialReady
                ? 'Local binaural processor active'
                : 'Activates automatically on playback'}
            </p>
          </div>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={settings.enabled}
          onClick={() => onChange({ ...settings, enabled: !settings.enabled })}
          className={`inline-flex items-center rounded-lg px-3 py-1.5 text-xs font-semibold transition min-h-[36px] ${
            settings.enabled
              ? 'bg-amber-500 text-neutral-950'
              : 'border border-white/12 bg-[#0B0C0F] text-[#9CA3AF]'
          }`}
        >
          {settings.enabled ? 'Active' : 'Bypassed'}
        </button>
      </div>

      {/* Room Acoustic Presets */}
      <div className="grid grid-cols-4 gap-1.5 rounded-xl border border-white/8 bg-[#0B0C0F] p-1">
        {(['studio', 'cinema', 'lounge', 'bypass'] as SpatialPreset[]).map((preset) => {
          const isSelected = settings.preset === preset && (preset === 'bypass' ? !settings.enabled : settings.enabled);
          return (
            <button
              key={preset}
              type="button"
              onClick={() => applyPreset(preset)}
              className={`rounded-lg py-2 text-xs font-medium capitalize transition min-h-[38px] ${
                isSelected
                  ? 'bg-[#1D212A] text-amber-300 shadow-sm'
                  : 'text-[#9CA3AF] hover:text-white'
              }`}
            >
              {preset}
            </button>
          );
        })}
      </div>

      {/* Interactive 2D Circular Soundstage Radar */}
      <div className="flex flex-col items-center">
        <div
          ref={padRef}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            setDragging(true);
            updateFromPointer(e.clientX, e.clientY);
          }}
          onPointerMove={(e) => {
            if (dragging) updateFromPointer(e.clientX, e.clientY);
          }}
          onPointerUp={() => setDragging(false)}
          onPointerCancel={() => setDragging(false)}
          className="relative h-48 w-48 touch-none select-none rounded-full border border-white/10 bg-[#0B0C0F] cursor-crosshair"
          aria-label="Drag virtual audio source around listener head"
        >
          {/* Concentric Acoustic Rings */}
          <div className="pointer-events-none absolute inset-6 rounded-full border border-white/6" />
          <div className="pointer-events-none absolute inset-12 rounded-full border border-white/6" />
          <div className="pointer-events-none absolute left-1/2 top-2 -translate-x-1/2 text-[10px] text-[#6B7280]">
            Front
          </div>
          <div className="pointer-events-none absolute bottom-2 left-1/2 -translate-x-1/2 text-[10px] text-[#6B7280]">
            Rear
          </div>

          {/* Center Listener Head Node */}
          <div className="pointer-events-none absolute left-1/2 top-1/2 flex h-7 w-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-white/15 bg-[#171A21] text-[10px] font-medium text-[#D1D5DB]">
            You
          </div>

          {/* Draggable Virtual Source Marker */}
          <div
            className="pointer-events-none absolute h-5 w-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[#0B0C0F] bg-amber-500 shadow-[0_0_16px_rgba(245,158,11,0.55)]"
            style={{ left: `${dotX}%`, top: `${dotY}%` }}
          />
        </div>

        <div className="mt-2.5 flex items-center gap-3 text-xs text-[#9CA3AF]">
          <span className="font-mono-tabular">Azimuth {settings.azimuthDeg}°</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono-tabular">Dist {settings.distance.toFixed(1)}m</span>
        </div>
      </div>

      {/* Fine Acoustic Sliders */}
      <div className="space-y-3.5 border-t border-white/8 pt-4">
        <div>
          <div className="flex justify-between text-xs">
            <span className="text-[#9CA3AF]">Elevation Angle</span>
            <span className="font-mono-tabular text-[#F4F4F6]">{settings.elevationDeg}°</span>
          </div>
          <input
            type="range"
            min={-45}
            max={45}
            step={1}
            value={settings.elevationDeg}
            onChange={(e) => onChange({ ...settings, elevationDeg: Number(e.target.value) })}
            className="studio-slider mt-1.5 w-full"
          />
        </div>

        <div>
          <div className="flex justify-between text-xs">
            <span className="text-[#9CA3AF]">Room Ambience Reverb</span>
            <span className="font-mono-tabular text-[#F4F4F6]">
              {Math.round(settings.reverbMix * 100)}%
            </span>
          </div>
          <input
            type="range"
            min={0}
            max={0.75}
            step={0.01}
            value={settings.reverbMix}
            onChange={(e) => onChange({ ...settings, reverbMix: Number(e.target.value) })}
            className="studio-slider mt-1.5 w-full"
          />
        </div>

        <div>
          <div className="flex justify-between text-xs">
            <span className="text-[#9CA3AF]">Cinema Sub Warmth (110 Hz)</span>
            <span className="font-mono-tabular text-[#F4F4F6]">
              {settings.bassBoostDb > 0 ? `+${settings.bassBoostDb}` : settings.bassBoostDb} dB
            </span>
          </div>
          <input
            type="range"
            min={-6}
            max={10}
            step={0.5}
            value={settings.bassBoostDb}
            onChange={(e) => onChange({ ...settings, bassBoostDb: Number(e.target.value) })}
            className="studio-slider mt-1.5 w-full"
          />
        </div>

        <div>
          <div className="flex justify-between text-xs">
            <span className="text-[#9CA3AF]">Dialogue &amp; Vocal Clarity</span>
            <span className="font-mono-tabular text-[#F4F4F6]">
              {settings.vocalPresenceDb > 0
                ? `+${settings.vocalPresenceDb}`
                : settings.vocalPresenceDb}{' '}
              dB
            </span>
          </div>
          <input
            type="range"
            min={-4}
            max={8}
            step={0.5}
            value={settings.vocalPresenceDb}
            onChange={(e) => onChange({ ...settings, vocalPresenceDb: Number(e.target.value) })}
            className="studio-slider mt-1.5 w-full"
          />
        </div>
      </div>

      <button
        type="button"
        onClick={() => onChange(DEFAULT_SPATIAL_SETTINGS)}
        className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/10 bg-[#0B0C0F] py-2 text-xs font-medium text-[#D1D5DB] transition hover:bg-white/5 min-h-[40px]"
      >
        <RotateCcw className="h-3.5 w-3.5" />
        <span>Reset Soundstage</span>
      </button>
    </div>
  );
};
