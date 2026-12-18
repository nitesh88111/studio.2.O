import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  ChevronRight,
  Clock,
  ListMusic,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Sun,
  X,
} from 'lucide-react';
import { SOUND_PRESETS } from '../audio/useEventMediaPlayer';
import type { AutoDjSettings, PlayerSoundSettings } from '../types/audio';

interface PlayerSettingsModalProps {
  isOpen: boolean;
  savedSessionCount: number;
  autoNext: boolean;
  screenStayAwake: boolean;
  sound?: PlayerSoundSettings;
  autoDj?: AutoDjSettings;
  onClose: () => void;
  onOpenHistory: () => void;
  onToggleAutoNext: (nextVal: boolean) => void;
  onToggleScreenStayAwake: (nextVal: boolean) => void;
  onUpdateSound?: (patch: Partial<PlayerSoundSettings>) => void;
  onUpdateAutoDj?: (patch: Partial<AutoDjSettings>) => void;
  onResetSound?: () => void;
}

export function PlayerSettingsModal({
  isOpen,
  savedSessionCount,
  autoNext,
  screenStayAwake,
  sound,
  autoDj,
  onClose,
  onOpenHistory,
  onToggleAutoNext,
  onToggleScreenStayAwake,
  onUpdateSound,
  onUpdateAutoDj,
  onResetSound,
}: PlayerSettingsModalProps) {
  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const wakeLockSupported =
    typeof navigator !== 'undefined' && 'wakeLock' in navigator;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="player-settings-title"
      className="fixed inset-0 z-[71] flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md max-h-[88vh] overflow-y-auto rounded-3xl border border-[#D4AF37]/35 bg-[#121216] p-6 text-[#F5F3EE] shadow-[0_24px_80px_rgba(0,0,0,0.9)] space-y-4">
        <div className="flex items-start justify-between gap-3 pb-3.5 border-b border-white/10">
          <div>
            <h2
              id="player-settings-title"
              className="font-display text-lg font-bold text-[#F5F3EE]"
            >
              Player Settings
            </h2>
            <p className="mt-0.5 text-xs text-[#9E988E]">
              Playback behavior, audio defaults, display lock & saved history
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-white/15 bg-white/5 text-[#C8C2B6] hover:text-white cursor-pointer shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3">
          {/* 1. History (Saved Sessions) */}
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenHistory();
            }}
            className="w-full flex items-center justify-between gap-3 rounded-2xl border border-[#D4AF37]/30 bg-[#070709] px-4 py-3.5 text-left hover:border-[#E5C158] hover:bg-[#D4AF37]/10 transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0">
              <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[#D4AF37]/35 bg-[#D4AF37]/12 text-[#E5C158] shrink-0">
                <Clock className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <div className="text-sm font-semibold text-[#F5F3EE]">History</div>
                <div className="text-xs text-[#9E988E] truncate">
                  {savedSessionCount > 0
                    ? `${savedSessionCount} saved ${savedSessionCount === 1 ? 'session' : 'sessions'} · Playlists & EQ`
                    : 'Zero-copy saved playlists & EQ'}
                </div>
              </div>
            </div>
            <ChevronRight className="h-4 w-4 text-[#E5C158] shrink-0" />
          </button>

          {/* 2. Auto-Next (Autoplay) */}
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-[#070709] px-4 py-3.5">
            <div className="flex items-center gap-3 min-w-0">
              <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-[#121216] text-[#E5C158] shrink-0">
                <ListMusic className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <div className="text-sm font-semibold text-[#F5F3EE]">
                  Auto-Next (Autoplay)
                </div>
                <div className="text-xs text-[#9E988E]">
                  Automatically play the next track when one finishes
                </div>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={autoNext}
              onClick={() => onToggleAutoNext(!autoNext)}
              className={`min-h-[34px] min-w-[64px] rounded-xl border px-3 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                autoNext
                  ? 'border-[#E5C158]/65 bg-[#D4AF37]/25 text-[#F4D97B]'
                  : 'border-white/15 bg-[#121216] text-[#9E988E] hover:text-white'
              }`}
            >
              {autoNext ? 'On' : 'Off'}
            </button>
          </div>

          {/* 3. Screen Stay Awake */}
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-[#070709] px-4 py-3.5">
            <div className="flex items-center gap-3 min-w-0">
              <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-[#121216] text-[#E5C158] shrink-0">
                <Sun className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <div className="text-sm font-semibold text-[#F5F3EE]">
                  Screen Stay Awake
                </div>
                <div className="text-xs text-[#9E988E]">
                  {wakeLockSupported
                    ? 'Keep display awake while playing or hosting'
                    : 'Not supported by this browser'}
                </div>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={screenStayAwake}
              onClick={() => onToggleScreenStayAwake(!screenStayAwake)}
              className={`min-h-[34px] min-w-[64px] rounded-xl border px-3 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                screenStayAwake
                  ? 'border-[#E5C158]/65 bg-[#D4AF37]/25 text-[#F4D97B]'
                  : 'border-white/15 bg-[#121216] text-[#9E988E] hover:text-white'
              }`}
            >
              {screenStayAwake ? 'On' : 'Off'}
            </button>
          </div>

          {/* 4. Saved Audio & Auto-DJ Defaults */}
          {sound && autoDj && (
            <div className="rounded-2xl border border-white/10 bg-[#070709] p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-[#E5C158]">
                  Saved Audio & DJ Defaults
                </span>
                {onResetSound && (
                  <button
                    type="button"
                    onClick={onResetSound}
                    className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-[#121216] px-2.5 py-1 text-[11px] text-[#C8C2B6] hover:border-[#E5C158]/50 hover:text-white cursor-pointer whitespace-nowrap"
                  >
                    <RotateCcw className="h-3 w-3" />
                    <span>Reset EQ</span>
                  </button>
                )}
              </div>

              {onUpdateAutoDj && (
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Sparkles className="h-4 w-4 text-[#E5C158] shrink-0" />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[#F5F3EE]">
                        Auto-DJ Smart Mixing
                      </div>
                      <div className="text-[11px] text-[#9E988E]">
                        Saved across sessions ({autoDj.durationSec}s · {autoDj.style})
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={autoDj.enabled}
                    onClick={() => onUpdateAutoDj({ enabled: !autoDj.enabled })}
                    className={`min-h-[30px] min-w-[56px] rounded-xl border px-2.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      autoDj.enabled
                        ? 'border-[#E5C158]/65 bg-[#D4AF37]/25 text-[#F4D97B]'
                        : 'border-white/15 bg-[#121216] text-[#9E988E] hover:text-white'
                    }`}
                  >
                    {autoDj.enabled ? 'On' : 'Off'}
                  </button>
                </div>
              )}

              {onUpdateSound && (
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <SlidersHorizontal className="h-4 w-4 text-[#E5C158] shrink-0" />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[#F5F3EE]">
                        5-Band Equalizer
                      </div>
                      <div className="text-[11px] text-[#9E988E]">
                        {sound.preset === 'custom'
                          ? 'Custom curve'
                          : SOUND_PRESETS[sound.preset].label}{' '}
                        · {sound.speed.toFixed(2)}x speed
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={sound.eqEnabled}
                    onClick={() => onUpdateSound({ eqEnabled: !sound.eqEnabled })}
                    className={`min-h-[30px] min-w-[56px] rounded-xl border px-2.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      sound.eqEnabled
                        ? 'border-[#E5C158]/65 bg-[#D4AF37]/25 text-[#F4D97B]'
                        : 'border-white/15 bg-[#121216] text-[#9E988E] hover:text-white'
                    }`}
                  >
                    {sound.eqEnabled ? 'On' : 'Bypass'}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
