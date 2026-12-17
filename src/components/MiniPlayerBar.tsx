import { useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronUp, Pause, Play, Radio, SkipForward, X } from 'lucide-react';
import { formatPlayerTime } from '../audio/useEventMediaPlayer';
import type { RoomRole } from '../audio/useEventMediaPlayer';
import type { PlayerTrack, RoomState } from '../types/audio';

interface MiniPlayerBarProps {
  currentTrack: PlayerTrack | null;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  roomRole: RoomRole;
  roomState: RoomState | null;
  onTogglePlay: () => void;
  onNext: () => void;
  onOpenPlayer: () => void;
  onDismiss?: () => void;
}

export function MiniPlayerBar({
  currentTrack,
  isPlaying,
  currentTime,
  duration,
  roomRole,
  roomState,
  onTogglePlay,
  onNext,
  onOpenPlayer,
  onDismiss,
}: MiniPlayerBarProps) {
  const [showConfirmStop, setShowConfirmStop] = useState(false);

  const isMember = roomRole === 'member' && roomState !== null;
  const activeTitle = isMember
    ? roomState.tracks[roomState.currentIndex]?.name || `${roomState.name} (Remote)`
    : currentTrack?.name || roomState?.name || 'Event Media Player';

  const activeIsPlaying = isMember ? roomState.isPlaying : isPlaying;
  const hasPlayableTrack = Boolean(currentTrack) || (isMember && roomState.tracks.length > 0);

  return (
    <>
      <div className="fixed bottom-3 left-1/2 -translate-x-1/2 z-[55] w-[calc(100%-1.5rem)] max-w-2xl">
        <div className="flex items-center justify-between gap-2 rounded-2xl border border-[#D4AF37]/40 bg-[#121216]/96 backdrop-blur-xl px-3.5 py-2 shadow-[0_14px_45px_rgba(0,0,0,0.88)]">
          {/* Tappable Track Info -> Re-opens Full-Screen Now Playing */}
          <button
            type="button"
            onClick={onOpenPlayer}
            className="flex-1 min-w-0 flex items-center gap-2.5 text-left py-1 cursor-pointer group"
          >
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#E5C158]/40 bg-[#D4AF37]/15 text-[#E5C158]">
              {roomRole !== 'none' ? (
                <Radio className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Play className="h-4 w-4 translate-x-[1px]" aria-hidden="true" />
              )}
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-xs sm:text-sm font-semibold text-[#F5F3EE] truncate group-hover:text-[#F4D97B] transition-colors">
                {activeTitle}
              </div>
              <div className="text-[11px] text-[#9E988E] font-mono tabular-nums truncate">
                {isMember && roomState
                  ? `Group: ${roomState.name} · ${formatPlayerTime(currentTime)}${
                      duration > 0 ? ` / ${formatPlayerTime(duration)}` : ''
                    }`
                  : `${formatPlayerTime(currentTime)} / ${formatPlayerTime(duration)}`}
              </div>
            </div>
          </button>

          {/* Transport + Expand + Optional Dismiss */}
          <div className="flex items-center gap-1.5 shrink-0">
            {hasPlayableTrack && (
              <>
                <button
                  type="button"
                  onClick={onTogglePlay}
                  aria-label={activeIsPlaying ? 'Pause' : 'Play'}
                  className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-[#E5C158]/50 bg-[#D4AF37]/20 text-[#F4D97B] hover:bg-[#D4AF37]/30 transition-colors cursor-pointer"
                >
                  {activeIsPlaying ? (
                    <Pause className="h-4 w-4" />
                  ) : (
                    <Play className="h-4 w-4 translate-x-[1px]" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={onNext}
                  aria-label="Next track"
                  title="Next track"
                  className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-white/15 bg-white/5 text-[#F5F3EE] hover:border-[#E5C158]/50 hover:text-[#F4D97B] transition-colors cursor-pointer"
                >
                  <SkipForward className="h-4 w-4" />
                </button>
              </>
            )}

            <button
              type="button"
              onClick={onOpenPlayer}
              aria-label="Expand Full-Screen Player"
              title="Expand Full-Screen Player"
              className="inline-flex h-10 items-center gap-1 rounded-xl border border-white/15 bg-white/5 px-2.5 text-xs font-medium text-[#D8D3C8] hover:border-[#E5C158]/45 hover:text-[#F5F3EE] transition-colors cursor-pointer whitespace-nowrap"
            >
              <ChevronUp className="h-4 w-4 text-[#E5C158]" />
              <span className="hidden sm:inline">Expand</span>
            </button>

            {onDismiss && (
              <button
                type="button"
                onClick={() => setShowConfirmStop(true)}
                aria-label="Stop and close mini player"
                className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-[#9E988E] hover:text-white hover:border-white/25 transition-colors cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Centered Confirmation Dialog Before Stopping Playback */}
      {showConfirmStop &&
        onDismiss &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="stop-mini-player-title"
            className="fixed inset-0 z-[70] flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
            onClick={() => setShowConfirmStop(false)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-xs sm:max-w-sm rounded-2xl border border-[#D4AF37]/40 bg-[#121216] p-5 shadow-[0_24px_80px_rgba(0,0,0,0.88)] space-y-4 text-center"
            >
              <p
                id="stop-mini-player-title"
                className="text-sm sm:text-base font-semibold text-[#F5F3EE]"
              >
                Are you sure you want to stop playback?
              </p>

              <div className="flex items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => setShowConfirmStop(false)}
                  className="min-h-[40px] flex-1 rounded-xl border border-white/15 bg-white/5 px-4 py-2 text-sm font-medium text-[#D8D3C8] hover:text-white hover:border-white/30 transition-colors cursor-pointer"
                >
                  No
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowConfirmStop(false);
                    onDismiss();
                  }}
                  className="min-h-[40px] flex-1 rounded-xl border border-[#E5C158]/60 bg-[#D4AF37]/25 px-4 py-2 text-sm font-semibold text-[#F4D97B] hover:bg-[#D4AF37]/35 transition-colors cursor-pointer"
                >
                  Yes
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
