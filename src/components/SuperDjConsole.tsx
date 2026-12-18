import { useRef } from 'react';
import { Disc3, Flame, RotateCcw, Sliders, Sparkles, Volume2, Waves, X } from 'lucide-react';
import { formatPlayerTime } from '../audio/useEventMediaPlayer';
import type {
  AiVibeLevel,
  ClubPumpLevel,
  LiveEditMode,
  SuperDjMode,
  SuperDjState,
} from '../types/audio';

interface SuperDjConsoleProps {
  superDj: SuperDjState;
  isPlaying: boolean;
  activeDeckId: 'A' | 'B';
  activeTrackName: string;
  aiInsight: string;
  activeHotCues: [number | null, number | null, number | null, number | null];
  onChangeMode: (mode: SuperDjMode) => void;
  onChangeCrossfader: (value: number) => void;
  onChangeLiveEdit: (mode: LiveEditMode) => void;
  onChangeAiVibe: (vibe: AiVibeLevel) => void;
  onChangeClubPump: (pump: ClubPumpLevel) => void;
  onTriggerHotCue: (padIndex: number) => void;
  onClearHotCue: (padIndex: number) => void;
  onChangeFx: (x: number, y: number) => void;
  onResetFx: () => void;
}

const LIVE_EDIT_OPTIONS: { id: Exclude<LiveEditMode, 'normal'>; label: string }[] = [
  { id: 'slowed-reverb', label: 'Slowed + Reverb' },
  { id: 'nightcore', label: 'Nightcore' },
  { id: '8d-spin', label: '8D Spin' },
  { id: 'stage-hall', label: 'Stage Hall' },
];

const AI_VIBE_OPTIONS: { id: AiVibeLevel; label: string }[] = [
  { id: 'chill', label: 'Chill' },
  { id: 'smooth', label: 'Smooth' },
  { id: 'hype', label: 'Hype' },
  { id: 'max', label: 'Max' },
];

const CLUB_PUMP_OPTIONS: { id: ClubPumpLevel; label: string }[] = [
  { id: 'off', label: 'Off' },
  { id: 'soft', label: 'Soft' },
  { id: 'club', label: 'Club' },
  { id: 'heavy', label: 'Heavy' },
];

export function SuperDjConsole({
  superDj,
  isPlaying,
  activeDeckId,
  activeTrackName,
  aiInsight,
  activeHotCues,
  onChangeMode,
  onChangeCrossfader,
  onChangeLiveEdit,
  onChangeAiVibe,
  onChangeClubPump,
  onTriggerHotCue,
  onClearHotCue,
  onChangeFx,
  onResetFx,
}: SuperDjConsoleProps) {
  const padRef = useRef<HTMLDivElement | null>(null);
  const draggingPadRef = useRef(false);

  if (!superDj.enabled) return null;

  const updatePadFromPointer = (clientX: number, clientY: number) => {
    const el = padRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const normX = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const normY = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
    const x = normX * 2 - 1; // -1 (LPF) to +1 (HPF)
    const y = 1 - normY; // 0 bottom to 1 top (Echo)
    onChangeFx(x, y);
  };

  const filterLabel =
    Math.abs(superDj.fxFilterX) < 0.08
      ? 'Flat'
      : superDj.fxFilterX < 0
        ? `LPF ${Math.round(Math.abs(superDj.fxFilterX) * 100)}%`
        : `HPF ${Math.round(superDj.fxFilterX * 100)}%`;
  const echoPct = Math.round(superDj.fxEchoY * 100);

  const reticleLeftPct = ((superDj.fxFilterX + 1) / 2) * 100;
  const reticleTopPct = (1 - superDj.fxEchoY) * 100;

  // Accurate Crossfader Percentage Readout
  const pctB = Math.round(((superDj.crossfader + 1) / 2) * 100);
  const pctA = 100 - pctB;
  const crossfaderPositionLabel =
    pctA >= 98
      ? '100% A'
      : pctB >= 98
        ? '100% B'
        : Math.abs(pctA - pctB) <= 4
          ? 'Center 50/50'
          : `${pctA}% A · ${pctB}% B`;
  const isCentered = Math.abs(superDj.crossfader) <= 0.04;

  const hasAnyCue = activeHotCues.some((v) => v !== null);

  return (
    <div className="rounded-2xl border border-[#D4AF37]/40 bg-[#0A0A0D] p-3.5 sm:p-4 space-y-3.5 shadow-[inset_0_1px_0_rgba(229,193,88,0.12)]">
      {/* Console Header: Spinning Turntable Indicator + Mode Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/10">
        <div className="flex items-center gap-3 min-w-0">
          <div className="relative flex h-11 w-11 items-center justify-center rounded-full border border-[#D4AF37]/50 bg-[#121216] shrink-0">
            <div className="absolute inset-1.5 rounded-full border border-white/10" />
            <Disc3
              className={`h-6 w-6 text-[#E5C158] ${isPlaying ? 'animate-spin' : 'opacity-80'}`}
              style={isPlaying ? { animationDuration: '2.6s' } : undefined}
              aria-hidden="true"
            />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#F5F3EE]">
              <span>Super DJ Console</span>
              <span className="text-[#9E988E]" aria-hidden="true">·</span>
              <span className="font-mono text-[#E5C158]">Deck {activeDeckId}</span>
            </div>
            <div className="text-[11px] text-[#9E988E] truncate max-w-[260px] sm:max-w-[340px]">
              {superDj.mode === 'ai-auto' ? aiInsight : activeTrackName || 'Manual mixer active'}
            </div>
          </div>
        </div>

        {/* Two Modes: AI Auto | Manual */}
        <div className="inline-flex items-center rounded-xl border border-white/10 bg-[#121216] p-1 shrink-0">
          <button
            type="button"
            onClick={() => onChangeMode('ai-auto')}
            className={`min-h-[34px] rounded-lg px-3 py-1 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              superDj.mode === 'ai-auto'
                ? 'bg-[#D4AF37]/25 text-[#F4D97B] border border-[#D4AF37]/55'
                : 'text-[#9E988E] hover:text-white border border-transparent'
            }`}
          >
            AI Auto
          </button>
          <button
            type="button"
            onClick={() => onChangeMode('manual')}
            className={`min-h-[34px] rounded-lg px-3 py-1 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              superDj.mode === 'manual'
                ? 'bg-[#D4AF37]/25 text-[#F4D97B] border border-[#D4AF37]/55'
                : 'text-[#9E988E] hover:text-white border border-transparent'
            }`}
          >
            Manual
          </button>
        </div>
      </div>

      {/* Console Grid: Left (Live Edit + AI Vibe + Crossfader) | Right (Hot Cues + Club Pump + XY FX Pad) */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        <div className="space-y-3">
          {/* a) Live Edit Modes */}
          <div className="rounded-xl border border-white/10 bg-[#121216] p-3 space-y-2">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="inline-flex items-center gap-1.5 font-medium text-[#C8C2B6]">
                <Waves className="h-3.5 w-3.5 text-[#E5C158]" />
                <span>Live Edit Modes</span>
              </span>
              <span className="font-mono text-[#E5C158]">
                {superDj.liveEdit === 'normal'
                  ? 'Normal'
                  : LIVE_EDIT_OPTIONS.find((o) => o.id === superDj.liveEdit)?.label}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {LIVE_EDIT_OPTIONS.map((opt) => {
                const active = superDj.liveEdit === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onChangeLiveEdit(opt.id)}
                    aria-pressed={active}
                    className={`min-h-[36px] rounded-xl border px-2.5 py-1 text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
                      active
                        ? 'border-[#E5C158] bg-[#D4AF37]/28 text-[#F4D97B] shadow-[0_0_16px_rgba(229,193,88,0.22)]'
                        : 'border-white/12 bg-[#070709] text-[#D8D3C8] hover:border-[#D4AF37]/45 hover:text-[#F4D97B]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* b) AI Vibe Dial */}
          <div className="rounded-xl border border-white/10 bg-[#121216] p-3 space-y-2">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="inline-flex items-center gap-1.5 font-medium text-[#C8C2B6]">
                <Sparkles className="h-3.5 w-3.5 text-[#E5C158]" />
                <span>AI Vibe Dial</span>
              </span>
              <span className="text-[10px] text-[#8C867C]">Mix energy & sweep depth</span>
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              {AI_VIBE_OPTIONS.map((vibe) => {
                const active = superDj.aiVibe === vibe.id;
                return (
                  <button
                    key={vibe.id}
                    type="button"
                    onClick={() => onChangeAiVibe(vibe.id)}
                    aria-pressed={active}
                    className={`min-h-[34px] rounded-xl border px-2 py-1 text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
                      active
                        ? 'border-[#E5C158] bg-[#D4AF37]/25 text-[#F4D97B]'
                        : 'border-white/12 bg-[#070709] text-[#D8D3C8] hover:border-[#D4AF37]/45 hover:text-[#F4D97B]'
                    }`}
                  >
                    {vibe.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Live Crossfader Deck A <-> Deck B (Accurate Position Readout) */}
          <div className="rounded-xl border border-white/10 bg-[#121216] p-3 space-y-2">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="inline-flex items-center gap-1.5 font-medium text-[#C8C2B6]">
                <Sliders className="h-3.5 w-3.5 text-[#E5C158]" />
                <span>Deck Crossfader</span>
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <span className="font-mono text-[11px] tabular-nums font-semibold text-[#E5C158]">
                  {crossfaderPositionLabel}
                </span>
                {!isCentered && (
                  <button
                    type="button"
                    onClick={() => onChangeCrossfader(0)}
                    className="rounded-md border border-white/15 bg-[#070709] px-2 py-0.5 text-[10px] font-medium text-[#C8C2B6] hover:border-[#E5C158]/50 hover:text-white cursor-pointer whitespace-nowrap"
                  >
                    Center
                  </button>
                )}
              </div>
            </div>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => onChangeCrossfader(-1)}
                title="Jump to 100% Deck A"
                className={`font-mono text-xs font-bold cursor-pointer ${
                  pctA >= 55 ? 'text-[#E5C158]' : 'text-[#8C867C] hover:text-[#D8D3C8]'
                }`}
              >
                A
              </button>
              <input
                type="range"
                min={-1}
                max={1}
                step={0.02}
                value={superDj.crossfader}
                onChange={(e) => onChangeCrossfader(Number(e.target.value))}
                aria-label="Deck A to Deck B Crossfader"
                className="studio-slider flex-1"
              />
              <button
                type="button"
                onClick={() => onChangeCrossfader(1)}
                title="Jump to 100% Deck B"
                className={`font-mono text-xs font-bold cursor-pointer ${
                  pctB >= 55 ? 'text-[#E5C158]' : 'text-[#8C867C] hover:text-[#D8D3C8]'
                }`}
              >
                B
              </button>
            </div>
          </div>
        </div>

        <div className="space-y-3 flex flex-col justify-between">
          {/* c) 4 Jump-to-Moment Hot Cue Pads */}
          <div className="rounded-xl border border-white/10 bg-[#121216] p-3 space-y-2">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="inline-flex items-center gap-1.5 font-medium text-[#C8C2B6]">
                <Flame className="h-3.5 w-3.5 text-[#E5C158]" />
                <span>Hot Cue Moments</span>
              </span>
              {hasAnyCue ? (
                <button
                  type="button"
                  onClick={() => {
                    for (let i = 0; i < 4; i++) onClearHotCue(i);
                  }}
                  className="text-[10px] font-medium text-[#9E988E] hover:text-[#E5C158] cursor-pointer"
                >
                  Clear All
                </button>
              ) : (
                <span className="text-[10px] text-[#8C867C]">Tap pad to save spot</span>
              )}
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              {activeHotCues.map((cueSec, idx) => {
                const isSaved = cueSec !== null;
                return (
                  <div key={idx} className="relative">
                    <button
                      type="button"
                      onClick={() => onTriggerHotCue(idx)}
                      onContextMenu={(e) => {
                        if (isSaved) {
                          e.preventDefault();
                          onClearHotCue(idx);
                        }
                      }}
                      title={
                        isSaved
                          ? `Jump to ${formatPlayerTime(cueSec)} (right-click to clear)`
                          : `Save current timestamp to Point ${idx + 1}`
                      }
                      className={`w-full min-h-[44px] rounded-xl border px-1.5 py-1.5 flex flex-col items-center justify-center transition-all cursor-pointer ${
                        isSaved
                          ? 'border-[#E5C158]/70 bg-[#D4AF37]/22 text-[#F4D97B] shadow-[0_0_12px_rgba(229,193,88,0.16)]'
                          : 'border-white/12 bg-[#070709] text-[#B8B2A6] hover:border-[#D4AF37]/45 hover:text-[#F4D97B]'
                      }`}
                    >
                      <span className="text-[10px] font-semibold leading-tight whitespace-nowrap">
                        Point {idx + 1}
                      </span>
                      <span className="font-mono text-[10px] tabular-nums opacity-90">
                        {isSaved ? formatPlayerTime(cueSec) : 'Set'}
                      </span>
                    </button>
                    {isSaved && (
                      <button
                        type="button"
                        onClick={() => onClearHotCue(idx)}
                        aria-label={`Clear Point ${idx + 1}`}
                        title={`Clear Point ${idx + 1}`}
                        className="absolute -top-1.5 -right-1.5 inline-flex h-4 w-4 items-center justify-center rounded-full border border-white/25 bg-[#121216] text-[#C8C2B6] hover:border-red-400 hover:text-red-300 cursor-pointer"
                      >
                        <X className="h-2.5 w-2.5" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* d) Club Pump / Sidechain Bounce */}
          <div className="rounded-xl border border-white/10 bg-[#121216] p-3 space-y-2">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="inline-flex items-center gap-1.5 font-medium text-[#C8C2B6]">
                <Volume2 className="h-3.5 w-3.5 text-[#E5C158]" />
                <span>Club Pump Bounce</span>
              </span>
              <span className="font-mono text-[10px] text-[#8C867C]">BPM sidechain duck</span>
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              {CLUB_PUMP_OPTIONS.map((pump) => {
                const active = superDj.clubPump === pump.id;
                return (
                  <button
                    key={pump.id}
                    type="button"
                    onClick={() => onChangeClubPump(pump.id)}
                    aria-pressed={active}
                    className={`min-h-[34px] rounded-xl border px-2 py-1 text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
                      active
                        ? 'border-[#E5C158] bg-[#D4AF37]/25 text-[#F4D97B]'
                        : 'border-white/12 bg-[#070709] text-[#D8D3C8] hover:border-[#D4AF37]/45 hover:text-[#F4D97B]'
                    }`}
                  >
                    {pump.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Interactive X/Y FX Filter / Echo Pad */}
          <div className="rounded-xl border border-white/10 bg-[#121216] p-3 flex flex-col justify-between gap-2">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <div className="min-w-0 truncate">
                <span className="font-medium text-[#C8C2B6]">FX Filter / Echo Pad</span>
                <span className="text-[#8C867C] ml-2 font-mono tabular-nums">
                  {filterLabel} · Echo {echoPct}%
                </span>
              </div>
              <button
                type="button"
                onClick={onResetFx}
                className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-[#070709] px-2 py-1 text-[11px] text-[#C8C2B6] hover:border-[#E5C158]/50 hover:text-white cursor-pointer shrink-0 whitespace-nowrap"
              >
                <RotateCcw className="h-3 w-3" />
                <span>FX Off</span>
              </button>
            </div>

            <div
              ref={padRef}
              role="application"
              aria-label="Interactive FX Filter and Echo Pad"
              onPointerDown={(e) => {
                draggingPadRef.current = true;
                (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
                updatePadFromPointer(e.clientX, e.clientY);
              }}
              onPointerMove={(e) => {
                if (!draggingPadRef.current) return;
                updatePadFromPointer(e.clientX, e.clientY);
              }}
              onPointerUp={(e) => {
                draggingPadRef.current = false;
                try {
                  (e.currentTarget as HTMLDivElement).releasePointerCapture(e.pointerId);
                } catch {
                  // ignore
                }
              }}
              onPointerCancel={() => {
                draggingPadRef.current = false;
              }}
              className="relative h-24 sm:h-28 w-full rounded-xl border border-[#D4AF37]/30 bg-gradient-to-t from-[#070709] via-[#0E0E12] to-[#1A160B] overflow-hidden touch-none select-none cursor-crosshair"
            >
              <div className="pointer-events-none absolute inset-y-0 left-1/2 w-px bg-white/10" />
              <div className="pointer-events-none absolute inset-x-0 top-1/2 h-px bg-white/10" />

              <span className="pointer-events-none absolute left-2 top-1.5 text-[10px] font-mono text-[#8C867C]">
                Echo Max
              </span>
              <span className="pointer-events-none absolute left-2 bottom-1.5 text-[10px] font-mono text-[#8C867C]">
                Low-Pass
              </span>
              <span className="pointer-events-none absolute right-2 bottom-1.5 text-[10px] font-mono text-[#8C867C]">
                High-Pass
              </span>

              <div
                className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 h-5 w-5 rounded-full border-2 border-[#E5C158] bg-[#D4AF37]/30 shadow-[0_0_16px_rgba(229,193,88,0.45)]"
                style={{
                  left: `${reticleLeftPct}%`,
                  top: `${reticleTopPct}%`,
                }}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
