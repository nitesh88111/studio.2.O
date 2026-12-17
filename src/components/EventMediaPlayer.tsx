import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronUp,
  Disc3,
  FolderOpen,
  Link2,
  Loader2,
  LogOut,
  Music,
  Pause,
  Play,
  Plus,
  Radio,
  Repeat,
  Repeat1,
  RotateCcw,
  Settings2,
  Shuffle,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import { SOUND_PRESETS, formatPlayerTime } from '../audio/useEventMediaPlayer';
import type { RoomRole } from '../audio/useEventMediaPlayer';
import type {
  PlayerSoundSettings,
  PlayerTrack,
  RepeatMode,
  RoomCommandAction,
  RoomRequest,
  RoomState,
  SoundPresetId,
} from '../types/audio';
import { MiniPlayerBar } from './MiniPlayerBar';

interface EventMediaPlayerProps {
  tracks: PlayerTrack[];
  currentIndex: number;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  repeatMode: RepeatMode;
  sound: PlayerSoundSettings;
  playerError: string | null;
  isLoadingFiles: boolean;
  isFullScreen: boolean;
  roomRole: RoomRole;
  roomState: RoomState | null;
  roomError: string | null;
  isReconnecting: boolean;
  requestNotice: string | null;
  isSyncingCommand: boolean;
  onBack: () => void;
  onMinimizeToQueue: () => void;
  onExpandFullScreen: () => void;
  onAddFiles: (files: FileList) => void;
  onPickFolder: (fallbackTrigger: () => void) => void;
  onSelectTrack: (index: number) => void;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeek: (timeSec: number) => void;
  onCycleRepeat: () => void;
  onRemoveTrack: (index: number) => void;
  onMoveTrack: (fromIndex: number, toIndex: number) => void;
  onApplyPreset: (presetId: Exclude<SoundPresetId, 'custom'>) => void;
  onUpdateSound: (patch: Partial<PlayerSoundSettings>) => void;
  onResetSound: () => void;
  // Group Remote controls
  onCreateGroupFromPlayer: (name: string, password: string) => Promise<void>;
  onOpenGroupHub: () => void;
  onLeaveRoom: () => void;
  onToggleControlMode: () => void;
  onRespondToRequest: (req: RoomRequest, approved: boolean) => void;
  onMemberAction: (
    action: RoomCommandAction,
    options?: { index?: number; trackName?: string; repeatMode?: RepeatMode }
  ) => void;
}

function describeRequest(req: RoomRequest): string {
  if (req.trackName) return req.trackName;
  switch (req.action) {
    case 'play':
      return 'Play Audio';
    case 'pause':
      return 'Pause Audio';
    case 'next':
      return 'Next Song';
    case 'prev':
      return 'Previous Song';
    case 'repeat':
      return 'Change Repeat Mode';
    case 'select':
      return typeof req.index === 'number' ? `Track #${req.index + 1}` : 'Select Song';
    default:
      return 'Playback Change';
  }
}

const PRESET_ORDER: Exclude<SoundPresetId, 'custom'>[] = [
  'flat',
  'deep-bass',
  'stage-live',
  'vocal-clear',
  'club',
];

export function EventMediaPlayer({
  tracks,
  currentIndex,
  isPlaying,
  currentTime,
  duration,
  repeatMode,
  sound,
  playerError,
  isLoadingFiles,
  isFullScreen,
  roomRole,
  roomState,
  roomError,
  isReconnecting,
  requestNotice,
  isSyncingCommand,
  onBack,
  onMinimizeToQueue,
  onExpandFullScreen,
  onAddFiles,
  onPickFolder,
  onSelectTrack,
  onTogglePlay,
  onPrev,
  onNext,
  onSeek,
  onCycleRepeat,
  onRemoveTrack,
  onMoveTrack,
  onApplyPreset,
  onUpdateSound,
  onResetSound,
  onCreateGroupFromPlayer,
  onOpenGroupHub,
  onLeaveRoom,
  onToggleControlMode,
  onRespondToRequest,
  onMemberAction,
}: EventMediaPlayerProps) {
  const multiFileInputRef = useRef<HTMLInputElement>(null);
  const folderFallbackInputRef = useRef<HTMLInputElement>(null);

  const [showSoundPanel, setShowSoundPanel] = useState(false);
  const [showHostSettings, setShowHostSettings] = useState(false);

  // Quick inline "Turn Player into a Group" modal (true fixed full-screen portal)
  const [showCreateGroupModal, setShowCreateGroupModal] = useState(false);
  const [quickGroupName, setQuickGroupName] = useState('');
  const [quickGroupPass, setQuickGroupPass] = useState('');
  const [quickGroupErr, setQuickGroupErr] = useState<string | null>(null);
  const [isCreatingGroup, setIsCreatingGroup] = useState(false);

  const isMember = roomRole === 'member' && roomState !== null;
  const isHost = roomRole === 'host' && roomState !== null;
  const hasGroup = roomRole !== 'none' && roomState !== null;

  const displayTracks = isMember && roomState ? roomState.tracks : tracks;
  const activeIdx = isMember && roomState ? roomState.currentIndex : currentIndex;
  const activePlaying = isMember && roomState ? roomState.isPlaying : isPlaying;
  const activeRepeat = isMember && roomState ? roomState.repeatMode : repeatMode;
  const activeTitle =
    displayTracks[activeIdx]?.name ||
    (displayTracks.length > 0 ? 'Select a track' : 'No audio loaded');

  const triggerFolderFallback = () => {
    folderFallbackInputRef.current?.click();
  };

  const handleQuickGroupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isCreatingGroup) return;
    const name = quickGroupName.trim();
    const pass = quickGroupPass.trim();
    if (!name) {
      setQuickGroupErr('Enter a Group Name.');
      return;
    }
    if (!/^\d{4}$/.test(pass)) {
      setQuickGroupErr('Enter a 4-digit numeric password.');
      return;
    }

    setQuickGroupErr(null);
    setIsCreatingGroup(true);
    try {
      await onCreateGroupFromPlayer(name, pass);
      setShowCreateGroupModal(false);
      setQuickGroupName('');
      setQuickGroupPass('');
    } catch (err) {
      setQuickGroupErr(
        err instanceof Error ? err.message : 'Unable to create group right now.'
      );
    } finally {
      setIsCreatingGroup(false);
    }
  };

  const handleMemberRepeatClick = () => {
    const order: RepeatMode[] = ['off', 'one', 'all'];
    const nextMode = order[(order.indexOf(activeRepeat) + 1) % order.length];
    onMemberAction('repeat', { repeatMode: nextMode });
  };

  const openQuickGroupDialog = () => {
    setQuickGroupErr(null);
    setShowCreateGroupModal(true);
  };

  const renderGroupHeaderBadge = () =>
    hasGroup &&
    roomState && (
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex min-h-[38px] items-center gap-2 rounded-xl border border-[#D4AF37]/40 bg-[#121216] px-3 py-1.5 text-xs">
          <Radio className="h-3.5 w-3.5 text-[#E5C158] shrink-0" aria-hidden="true" />
          <span className="font-semibold text-[#F5F3EE] max-w-[120px] truncate">
            {roomState.name}
          </span>
          <span className="text-[#9E988E]" aria-hidden="true">·</span>
          <span className="font-mono tabular-nums text-[#E5C158]">#{roomState.code}</span>
          <span className="text-[#9E988E]" aria-hidden="true">·</span>
          <span className="font-mono tabular-nums text-[#C8C2B6]">
            {roomState.members}/{roomState.maxMembers}
          </span>
          {isReconnecting && (
            <span className="inline-flex items-center gap-1 rounded-full border border-[#E5C158]/40 bg-[#D4AF37]/15 px-2 py-0.5 text-[10px] font-medium text-[#F4D97B]">
              <Loader2 className="h-2.5 w-2.5 animate-spin" />
              <span>Reconnecting...</span>
            </span>
          )}
        </div>

        {isHost && (
          <button
            type="button"
            onClick={() => setShowHostSettings((v) => !v)}
            aria-expanded={showHostSettings}
            className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
              showHostSettings
                ? 'border-[#E5C158]/60 bg-[#D4AF37]/20 text-[#F4D97B]'
                : 'border-white/15 bg-white/5 text-[#D8D3C8] hover:border-[#D4AF37]/45'
            }`}
          >
            <Settings2 className="h-3.5 w-3.5 text-[#E5C158]" />
            <span className="hidden sm:inline">Settings</span>
          </button>
        )}

        <button
          type="button"
          onClick={onLeaveRoom}
          title="Leave group"
          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-medium text-[#C8C2B6] hover:border-red-400/40 hover:text-red-200 transition-colors cursor-pointer whitespace-nowrap"
        >
          <LogOut className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Leave</span>
        </button>
      </div>
    );

  const renderGroupBanners = () => (
    <>
      {isHost && roomState && showHostSettings && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#D4AF37]/30 bg-[#121216] px-4 py-3">
          <div>
            <div className="text-xs font-semibold text-[#F5F3EE]">Member Control Mode</div>
            <p className="text-[11px] text-[#9E988E]">
              {roomState.controlMode === 'approval'
                ? 'Approval Required: Play & Pause work anytime. Changing songs requires your approval.'
                : 'Direct Control: Members can play, pause, and switch tracks immediately.'}
            </p>
          </div>
          <div className="inline-flex items-center rounded-xl border border-white/10 bg-[#070709] p-1">
            <button
              type="button"
              onClick={() => {
                if (roomState.controlMode !== 'approval') onToggleControlMode();
              }}
              className={`min-h-[36px] rounded-lg px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                roomState.controlMode === 'approval'
                  ? 'bg-[#D4AF37]/25 text-[#F4D97B] border border-[#D4AF37]/50'
                  : 'text-[#9E988E] hover:text-[#F5F3EE]'
              }`}
            >
              Approval Required
            </button>
            <button
              type="button"
              onClick={() => {
                if (roomState.controlMode !== 'direct') onToggleControlMode();
              }}
              className={`min-h-[36px] rounded-lg px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                roomState.controlMode === 'direct'
                  ? 'bg-[#D4AF37]/25 text-[#F4D97B] border border-[#D4AF37]/50'
                  : 'text-[#9E988E] hover:text-[#F5F3EE]'
              }`}
            >
              Direct Control
            </button>
          </div>
        </div>
      )}

      {isHost && roomState && roomState.pendingRequests.length > 0 && (
        <div className="space-y-2">
          {roomState.pendingRequests.map((req) => (
            <div
              key={req.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E5C158]/45 bg-[#181610] px-4 py-3"
            >
              <div className="min-w-0">
                <div className="text-xs sm:text-sm font-medium text-[#F5F3EE]">
                  <span className="text-[#E5C158] font-semibold">{req.requestedBy}</span>{' '}
                  requested: <span className="text-[#F4D97B]">{describeRequest(req)}</span>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={isSyncingCommand}
                  onClick={() => onRespondToRequest(req, true)}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#E5C158]/60 bg-[#D4AF37]/25 px-3.5 py-1.5 text-xs font-semibold text-[#F4D97B] hover:bg-[#D4AF37]/35 disabled:opacity-50 cursor-pointer"
                >
                  <Check className="h-3.5 w-3.5" />
                  <span>Approve</span>
                </button>
                <button
                  type="button"
                  disabled={isSyncingCommand}
                  onClick={() => onRespondToRequest(req, false)}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3.5 py-1.5 text-xs font-medium text-[#C8C2B6] hover:border-red-400/40 hover:text-red-200 disabled:opacity-50 cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                  <span>Decline</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {isMember && roomState && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#121216] px-4 py-2.5 text-xs">
          <span className="text-[#B8B2A6]">
            {roomState.controlMode === 'approval'
              ? 'Play & Pause are instant · Changing songs sends a request to the Leader.'
              : 'Direct Control is active · Commands update playback on the Host device immediately.'}
          </span>
          {requestNotice && (
            <span className="font-medium text-[#E5C158]">{requestNotice}</span>
          )}
        </div>
      )}

      {(playerError || roomError) && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-red-500/40 bg-red-950/55 px-4 py-3 text-xs sm:text-sm text-red-200"
        >
          <AlertCircle className="h-4 w-4 shrink-0 text-red-400 mt-0.5" />
          <span>{playerError || roomError}</span>
        </div>
      )}
    </>
  );

  const renderSoundCustomizationPanel = () => (
    <div className="rounded-2xl border border-[#D4AF37]/25 bg-[#121216]/95 p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold text-[#F5F3EE]">
          <SlidersHorizontal className="h-4 w-4 text-[#E5C158]" />
          <span>Audio EQ & Effects</span>
        </div>
        <button
          type="button"
          onClick={onResetSound}
          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3 py-1 text-xs text-[#C8C2B6] hover:border-[#E5C158]/45 hover:text-white cursor-pointer"
        >
          <RotateCcw className="h-3 w-3" />
          <span>Reset</span>
        </button>
      </div>

      {/* Sound Presets */}
      <div className="flex flex-wrap items-center gap-1.5">
        {PRESET_ORDER.map((presetId) => {
          const active = sound.preset === presetId;
          return (
            <button
              key={presetId}
              type="button"
              onClick={() => onApplyPreset(presetId)}
              className={`min-h-[34px] rounded-lg border px-3 py-1 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                active
                  ? 'border-[#E5C158]/65 bg-[#D4AF37]/22 text-[#F4D97B]'
                  : 'border-white/10 bg-[#070709] text-[#B8B2A6] hover:border-white/25 hover:text-[#F5F3EE]'
              }`}
            >
              {SOUND_PRESETS[presetId].label}
            </button>
          );
        })}
      </div>

      {/* 3-Band EQ + Pitch-Preserved Playback Speed */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div>
          <div className="flex justify-between text-xs mb-1.5">
            <span className="text-[#C8C2B6]">Bass Boost (100 Hz)</span>
            <span className="font-mono tabular-nums text-[#E5C158]">
              +{sound.bassDb} dB
            </span>
          </div>
          <input
            type="range"
            min={0}
            max={15}
            step={0.5}
            value={sound.bassDb}
            onChange={(e) => onUpdateSound({ bassDb: Number(e.target.value) })}
            aria-label="Bass Boost"
            className="studio-slider w-full"
          />
        </div>

        <div>
          <div className="flex justify-between text-xs mb-1.5">
            <span className="text-[#C8C2B6]">Mid / Clarity (1 kHz)</span>
            <span className="font-mono tabular-nums text-[#E5C158]">
              {sound.midDb > 0 ? `+${sound.midDb}` : sound.midDb} dB
            </span>
          </div>
          <input
            type="range"
            min={-8}
            max={10}
            step={0.5}
            value={sound.midDb}
            onChange={(e) => onUpdateSound({ midDb: Number(e.target.value) })}
            aria-label="Mid Clarity"
            className="studio-slider w-full"
          />
        </div>

        <div>
          <div className="flex justify-between text-xs mb-1.5">
            <span className="text-[#C8C2B6]">Treble (4.5 kHz)</span>
            <span className="font-mono tabular-nums text-[#E5C158]">
              {sound.trebleDb > 0 ? `+${sound.trebleDb}` : sound.trebleDb} dB
            </span>
          </div>
          <input
            type="range"
            min={-8}
            max={12}
            step={0.5}
            value={sound.trebleDb}
            onChange={(e) => onUpdateSound({ trebleDb: Number(e.target.value) })}
            aria-label="Treble"
            className="studio-slider w-full"
          />
        </div>

        <div>
          <div className="flex justify-between text-xs mb-1.5">
            <span className="text-[#C8C2B6]">Playback Speed</span>
            <span className="font-mono tabular-nums text-[#E5C158]">
              {sound.speed.toFixed(2)}x
            </span>
          </div>
          <input
            type="range"
            min={0.5}
            max={2}
            step={0.05}
            value={sound.speed}
            onChange={(e) => onUpdateSound({ speed: Number(e.target.value) })}
            aria-label="Playback Speed"
            className="studio-slider w-full"
          />
        </div>
      </div>
    </div>
  );

  // True Fixed Full-Screen Portal for both Empty Loader, Full-Screen Now Playing, and Queue View
  return createPortal(
    <>
      {/* Hidden Multi-File Input */}
      <input
        ref={multiFileInputRef}
        type="file"
        multiple
        accept="audio/*,.mp3,.wav,.m4a,.aac,.ogg,.flac,.webm,.opus"
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            onAddFiles(e.target.files);
          }
          e.target.value = '';
        }}
      />

      {/* Hidden Folder Fallback Input (webkitdirectory) */}
      <input
        ref={folderFallbackInputRef}
        type="file"
        multiple
        {...({ webkitdirectory: '' } as React.InputHTMLAttributes<HTMLInputElement>)}
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            onAddFiles(e.target.files);
          }
          e.target.value = '';
        }}
      />

      {!isMember && tracks.length === 0 ? (
        /* Source Picker Empty State (Full-Screen Overlay) */
        <div className="fixed inset-0 z-50 overflow-y-auto bg-[#070709]/96 backdrop-blur-2xl flex items-start sm:items-center justify-center p-4">
          <div className="mx-auto w-full max-w-3xl my-auto rounded-3xl border border-[#D4AF37]/30 bg-[#121216] p-6 sm:p-8 shadow-[0_24px_80px_rgba(0,0,0,0.85)] space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-white/10">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={onBack}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-3.5 py-2 text-xs sm:text-sm font-medium text-[#D8D3C8] hover:border-[#E5C158]/50 hover:text-[#F5F3EE] transition-colors cursor-pointer"
                >
                  <ArrowLeft className="h-4 w-4 text-[#E5C158]" />
                  <span>Home</span>
                </button>
                <div>
                  <h1 className="font-display text-lg sm:text-2xl font-bold text-[#F5F3EE]">
                    Event Media Player
                  </h1>
                  <p className="text-xs text-[#9E988E]">
                    Choose files or link a folder from your device
                  </p>
                </div>
              </div>

              {!hasGroup ? (
                <button
                  type="button"
                  onClick={openQuickGroupDialog}
                  title="Create or join a Group Remote room"
                  aria-label="Start Group Remote"
                  className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-[#D4AF37]/40 bg-[#070709] text-[#E5C158] hover:border-[#E5C158] hover:bg-[#D4AF37]/15 transition-all cursor-pointer"
                >
                  <Link2 className="h-4 w-4" />
                </button>
              ) : (
                renderGroupHeaderBadge()
              )}
            </div>

            {renderGroupBanners()}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 py-2">
              <button
                type="button"
                disabled={isLoadingFiles}
                onClick={() => multiFileInputRef.current?.click()}
                className="group flex flex-col items-center justify-center gap-3 rounded-2xl border border-[#D4AF37]/35 bg-[#070709] p-7 text-center hover:border-[#E5C158] hover:bg-[#D4AF37]/10 transition-all cursor-pointer min-h-[164px]"
              >
                <span className="inline-flex h-12 w-12 items-center justify-center rounded-full border border-[#D4AF37]/40 bg-[#D4AF37]/15 text-[#E5C158] group-hover:scale-105 transition-transform">
                  <Music className="h-5 w-5" />
                </span>
                <div>
                  <div className="text-sm font-semibold text-[#F5F3EE]">Choose Audio Files</div>
                  <div className="mt-1 text-xs text-[#9E988E]">
                    Select one or multiple MP3, WAV, M4A, or FLAC files
                  </div>
                </div>
              </button>

              <button
                type="button"
                disabled={isLoadingFiles}
                onClick={() => onPickFolder(triggerFolderFallback)}
                className="group flex flex-col items-center justify-center gap-3 rounded-2xl border border-[#D4AF37]/35 bg-[#070709] p-7 text-center hover:border-[#E5C158] hover:bg-[#D4AF37]/10 transition-all cursor-pointer min-h-[164px]"
              >
                <span className="inline-flex h-12 w-12 items-center justify-center rounded-full border border-[#D4AF37]/40 bg-[#D4AF37]/15 text-[#E5C158] group-hover:scale-105 transition-transform">
                  {isLoadingFiles ? (
                    <Loader2 className="h-5 w-5 animate-spin" />
                  ) : (
                    <FolderOpen className="h-5 w-5" />
                  )}
                </span>
                <div>
                  <div className="text-sm font-semibold text-[#F5F3EE]">Choose Folder</div>
                  <div className="mt-1 text-xs text-[#9E988E]">
                    Link an entire music folder directly with zero copying lag
                  </div>
                </div>
              </button>
            </div>
          </div>
        </div>
      ) : isFullScreen ? (
        /* Full-Screen Now Playing View */
        <div className="fixed inset-0 z-50 bg-[#070709] text-[#F5F3EE] flex flex-col overflow-y-auto">
          <div className="mx-auto w-full max-w-4xl flex-1 flex flex-col justify-between px-4 sm:px-6 py-4 sm:py-6 gap-5">
            {/* Top Header Row */}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <button
                    type="button"
                    onClick={onBack}
                    className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-white/15 bg-[#121216] px-3.5 py-2 text-xs sm:text-sm font-medium text-[#D8D3C8] hover:border-[#E5C158]/50 hover:text-[#F5F3EE] transition-colors cursor-pointer shrink-0"
                  >
                    <ArrowLeft className="h-4 w-4 text-[#E5C158]" />
                    <span>Home</span>
                  </button>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold uppercase tracking-[0.14em] text-[#E5C158]">
                      {isMember ? 'Group Remote' : 'Now Playing'}
                    </div>
                    <div className="text-xs text-[#9E988E] font-mono tabular-nums truncate">
                      {displayTracks.length > 0
                        ? `Track ${String(Math.min(activeIdx + 1, displayTracks.length)).padStart(2, '0')} of ${String(displayTracks.length).padStart(2, '0')}`
                        : 'Waiting for tracks'}
                    </div>
                  </div>
                </div>

                {/* Top-Right Controls: Link + Minimize when NO group; ONLY Minimize (+ Group Badge/Settings) when group IS active */}
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {hasGroup ? (
                    <>
                      {renderGroupHeaderBadge()}
                      <button
                        type="button"
                        onClick={onMinimizeToQueue}
                        title="Minimize to Playlist Queue"
                        aria-label="Minimize to Queue"
                        className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-[#D4AF37]/40 bg-[#121216] text-[#E5C158] hover:border-[#E5C158] hover:bg-[#D4AF37]/15 transition-all cursor-pointer"
                      >
                        <ChevronDown className="h-5 w-5" />
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={openQuickGroupDialog}
                        title="Turn Player into a Group"
                        aria-label="Start Group Remote"
                        className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-[#D4AF37]/40 bg-[#121216] text-[#E5C158] hover:border-[#E5C158] hover:bg-[#D4AF37]/15 transition-all cursor-pointer"
                      >
                        <Link2 className="h-4 w-4" />
                      </button>

                      <button
                        type="button"
                        onClick={onMinimizeToQueue}
                        title="Minimize to All Tracks Queue"
                        aria-label="Minimize to Queue"
                        className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-[#D4AF37]/40 bg-[#121216] text-[#E5C158] hover:border-[#E5C158] hover:bg-[#D4AF37]/15 transition-all cursor-pointer"
                      >
                        <ChevronDown className="h-5 w-5" />
                      </button>
                    </>
                  )}
                </div>
              </div>

              {renderGroupBanners()}
            </div>

            {/* Center Now Playing Visual & Track Identity */}
            <div className="my-auto py-4 flex flex-col items-center text-center space-y-5">
              <div
                className={`relative flex h-44 w-44 sm:h-56 sm:w-56 items-center justify-center rounded-full border border-[#D4AF37]/35 bg-[#121216] shadow-[0_24px_80px_rgba(0,0,0,0.9)] ${
                  activePlaying ? 'ring-1 ring-[#E5C158]/35' : ''
                }`}
              >
                <div className="absolute inset-4 rounded-full border border-[#D4AF37]/20" />
                <div className="absolute inset-10 rounded-full border border-white/8" />
                <Disc3
                  className={`h-16 w-16 sm:h-20 sm:w-20 text-[#E5C158] ${
                    activePlaying ? 'animate-spin' : 'opacity-85'
                  }`}
                  style={activePlaying ? { animationDuration: '9s' } : undefined}
                  aria-hidden="true"
                />
              </div>

              <div className="max-w-xl px-2 space-y-1.5">
                <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#F5F3EE] text-balance break-words">
                  {activeTitle}
                </h1>
                <p className="text-xs sm:text-sm text-[#9E988E]">
                  {isMember
                    ? activePlaying
                      ? 'Playing live on Host device'
                      : 'Paused on Host device'
                    : sound.preset !== 'flat'
                      ? `EQ Preset: ${sound.preset === 'custom' ? 'Custom' : SOUND_PRESETS[sound.preset].label} · ${sound.speed.toFixed(2)}x`
                      : `Studio.2.O Event Deck · ${sound.speed.toFixed(2)}x`}
                </p>
              </div>
            </div>

            {/* Bottom Controls + Expandable EQ/Effects */}
            <div className="space-y-4">
              {!isMember && showSoundPanel && renderSoundCustomizationPanel()}

              <div className="rounded-3xl border border-[#D4AF37]/30 bg-[#121216] p-4 sm:p-6 space-y-4 shadow-[0_18px_60px_rgba(0,0,0,0.75)]">
                {/* Seek / Live Progress Bar */}
                {!isMember ? (
                  <div className="space-y-1.5">
                    <input
                      type="range"
                      min={0}
                      max={Math.max(1, duration)}
                      step={0.25}
                      value={Math.min(currentTime, Math.max(1, duration))}
                      disabled={tracks.length === 0 || duration <= 0}
                      onChange={(e) => onSeek(Number(e.target.value))}
                      aria-label="Seek track position"
                      className="studio-slider w-full"
                    />
                    <div className="flex items-center justify-between font-mono text-xs tabular-nums text-[#9E988E]">
                      <span>{formatPlayerTime(currentTime)}</span>
                      <span>{formatPlayerTime(duration)}</span>
                    </div>
                  </div>
                ) : (
                  (() => {
                    const safeDur = Math.max(0, duration);
                    const safeElapsed =
                      safeDur > 0
                        ? Math.min(safeDur, Math.max(0, currentTime))
                        : Math.max(0, currentTime);
                    const remaining = Math.max(0, safeDur - safeElapsed);
                    const progressPct =
                      safeDur > 0 ? Math.min(100, Math.max(0, (safeElapsed / safeDur) * 100)) : 0;

                    return (
                      <div className="space-y-1.5" aria-label="Live track progress">
                        <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-[#C59B27] to-[#E5C158] transition-[width] duration-200 ease-linear"
                            style={{ width: `${progressPct}%` }}
                          />
                        </div>
                        <div className="flex items-center justify-between font-mono text-xs tabular-nums text-[#9E988E]">
                          <span>{formatPlayerTime(safeElapsed)}</span>
                          <span>
                            {safeDur > 0 ? `-${formatPlayerTime(remaining)}` : '--:--'}
                          </span>
                        </div>
                      </div>
                    );
                  })()
                )}

                {/* Main Transport Controls */}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    {!isMember && (
                      <button
                        type="button"
                        onClick={() => onUpdateSound({ shuffle: !sound.shuffle })}
                        aria-label="Toggle Shuffle"
                        title={sound.shuffle ? 'Shuffle On' : 'Shuffle Off'}
                        className={`inline-flex h-10 w-10 items-center justify-center rounded-xl border transition-colors cursor-pointer ${
                          sound.shuffle
                            ? 'border-[#E5C158]/60 bg-[#D4AF37]/20 text-[#E5C158]'
                            : 'border-white/10 bg-[#070709] text-[#9E988E] hover:text-white'
                        }`}
                      >
                        <Shuffle className="h-4 w-4" />
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={displayTracks.length === 0 || isSyncingCommand}
                      onClick={() => {
                        if (isMember) {
                          handleMemberRepeatClick();
                        } else {
                          onCycleRepeat();
                        }
                      }}
                      aria-label={`Repeat mode: ${activeRepeat}`}
                      className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border px-3 text-xs font-medium transition-colors cursor-pointer disabled:opacity-45 ${
                        activeRepeat !== 'off'
                          ? 'border-[#E5C158]/60 bg-[#D4AF37]/20 text-[#E5C158]'
                          : 'border-white/10 bg-[#070709] text-[#9E988E] hover:text-white'
                      }`}
                    >
                      {activeRepeat === 'one' ? (
                        <Repeat1 className="h-4 w-4" />
                      ) : (
                        <Repeat className="h-4 w-4" />
                      )}
                      <span className="hidden sm:inline">
                        {activeRepeat === 'off'
                          ? 'Repeat Off'
                          : activeRepeat === 'one'
                            ? 'Repeat One'
                            : 'Repeat All'}
                      </span>
                    </button>
                  </div>

                  {/* Center Transport */}
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      disabled={displayTracks.length === 0 || isSyncingCommand}
                      onClick={() => (isMember ? onMemberAction('prev') : onPrev())}
                      aria-label="Previous track"
                      className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-white/15 bg-[#070709] text-[#F5F3EE] hover:border-[#E5C158]/50 hover:text-[#F4D97B] disabled:opacity-40 cursor-pointer transition-colors"
                    >
                      <SkipBack className="h-4 w-4" />
                    </button>

                    <button
                      type="button"
                      disabled={displayTracks.length === 0 || isSyncingCommand}
                      onClick={() => {
                        if (isMember) {
                          onMemberAction(activePlaying ? 'pause' : 'play', {
                            index: activeIdx,
                            trackName: activeTitle,
                          });
                        } else {
                          onTogglePlay();
                        }
                      }}
                      aria-label={activePlaying ? 'Pause' : 'Play'}
                      className="inline-flex h-14 w-14 items-center justify-center rounded-full border border-[#E5C158]/75 bg-[#D4AF37]/25 text-[#F4D97B] hover:bg-[#D4AF37]/35 shadow-[0_0_28px_rgba(212,175,55,0.22)] disabled:opacity-40 cursor-pointer transition-all"
                    >
                      {activePlaying ? (
                        <Pause className="h-6 w-6" />
                      ) : (
                        <Play className="h-6 w-6 translate-x-[1px]" />
                      )}
                    </button>

                    <button
                      type="button"
                      disabled={displayTracks.length === 0 || isSyncingCommand}
                      onClick={() => (isMember ? onMemberAction('next') : onNext())}
                      aria-label="Next track"
                      className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-white/15 bg-[#070709] text-[#F5F3EE] hover:border-[#E5C158]/50 hover:text-[#F4D97B] disabled:opacity-40 cursor-pointer transition-colors"
                    >
                      <SkipForward className="h-4 w-4" />
                    </button>
                  </div>

                  {/* Right: EQ Button + Volume Slider */}
                  {!isMember ? (
                    <div className="flex items-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => setShowSoundPanel((v) => !v)}
                        aria-expanded={showSoundPanel}
                        className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border px-3 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                          showSoundPanel
                            ? 'border-[#E5C158]/60 bg-[#D4AF37]/20 text-[#F4D97B]'
                            : 'border-white/10 bg-[#070709] text-[#C8C2B6] hover:border-[#D4AF37]/45'
                        }`}
                      >
                        <SlidersHorizontal className="h-3.5 w-3.5 text-[#E5C158]" />
                        <span>EQ</span>
                      </button>

                      <div className="hidden sm:flex items-center gap-2">
                        <Volume2 className="h-4 w-4 text-[#9E988E]" aria-hidden="true" />
                        <input
                          type="range"
                          min={0}
                          max={1}
                          step={0.02}
                          value={sound.volume}
                          onChange={(e) => onUpdateSound({ volume: Number(e.target.value) })}
                          aria-label="Master Volume"
                          className="studio-slider w-24"
                        />
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={onMinimizeToQueue}
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-white/15 bg-[#070709] px-3 text-xs font-medium text-[#D8D3C8] hover:border-[#E5C158]/50 cursor-pointer"
                    >
                      <span>Queue ({displayTracks.length})</span>
                    </button>
                  )}
                </div>

                {/* Mobile Volume Row */}
                {!isMember && (
                  <div className="flex sm:hidden items-center gap-2 pt-1 border-t border-white/8">
                    <Volume2 className="h-4 w-4 text-[#9E988E] shrink-0" aria-hidden="true" />
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.02}
                      value={sound.volume}
                      onChange={(e) => onUpdateSound({ volume: Number(e.target.value) })}
                      aria-label="Master Volume"
                      className="studio-slider flex-1"
                    />
                    <span className="font-mono text-[11px] tabular-nums text-[#9E988E] w-9 text-right">
                      {Math.round(sound.volume * 100)}%
                    </span>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      ) : (
        /* Minimized All Tracks / Queue View with Docked Bottom Mini-Player */
        <div className="fixed inset-0 z-50 bg-[#070709]/98 backdrop-blur-2xl text-[#F5F3EE] flex flex-col">
          <div className="mx-auto w-full max-w-5xl flex-1 flex flex-col min-h-0 px-4 pt-5 pb-24 space-y-4">
            {/* Queue Header */}
            <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-white/10 shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={onBack}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-white/15 bg-[#121216] px-3.5 py-2 text-xs sm:text-sm font-medium text-[#D8D3C8] hover:border-[#E5C158]/50 hover:text-[#F5F3EE] transition-colors cursor-pointer shrink-0"
                >
                  <ArrowLeft className="h-4 w-4 text-[#E5C158]" />
                  <span>Home</span>
                </button>
                <div className="min-w-0">
                  <h1 className="font-display text-lg sm:text-2xl font-bold text-[#F5F3EE] truncate">
                    All Tracks & Queue
                  </h1>
                  <p className="text-xs text-[#9E988E] tabular-nums truncate">
                    {displayTracks.length} {displayTracks.length === 1 ? 'track' : 'tracks'} · Tap any song to open player
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {!isMember && (
                  <>
                    <button
                      type="button"
                      onClick={() => multiFileInputRef.current?.click()}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-white/15 bg-[#121216] px-3 py-1.5 text-xs font-medium text-[#D8D3C8] hover:border-[#E5C158]/45 hover:text-[#F4D97B] transition-colors cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5 text-[#E5C158]" />
                      <span>Add Files</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onPickFolder(triggerFolderFallback)}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-white/15 bg-[#121216] px-3 py-1.5 text-xs font-medium text-[#D8D3C8] hover:border-[#E5C158]/45 hover:text-[#F4D97B] transition-colors cursor-pointer"
                    >
                      <FolderOpen className="h-3.5 w-3.5 text-[#E5C158]" />
                      <span>Add Folder</span>
                    </button>
                  </>
                )}

                {hasGroup ? (
                  renderGroupHeaderBadge()
                ) : (
                  <button
                    type="button"
                    onClick={openQuickGroupDialog}
                    title="Turn Player into a Group"
                    aria-label="Start Group Remote"
                    className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-[#D4AF37]/40 bg-[#121216] text-[#E5C158] hover:border-[#E5C158] hover:bg-[#D4AF37]/15 transition-all cursor-pointer"
                  >
                    <Link2 className="h-4 w-4" />
                  </button>
                )}

                <button
                  type="button"
                  onClick={onExpandFullScreen}
                  title="Expand Full-Screen Player"
                  aria-label="Expand Full-Screen Player"
                  className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-[#D4AF37]/40 bg-[#121216] text-[#E5C158] hover:border-[#E5C158] hover:bg-[#D4AF37]/15 transition-all cursor-pointer"
                >
                  <ChevronUp className="h-5 w-5" />
                </button>
              </div>
            </div>

            <div className="shrink-0 space-y-3">{renderGroupBanners()}</div>

            {/* Scrollable Tracklist */}
            {displayTracks.length === 0 ? (
              <div className="rounded-2xl border border-white/10 bg-[#121216] px-6 py-12 text-center">
                <Music className="mx-auto h-7 w-7 text-[#9E988E] mb-2.5" aria-hidden="true" />
                <p className="text-sm font-medium text-[#F5F3EE]">
                  Waiting for Host to load audio tracks
                </p>
                <p className="mt-1 text-xs text-[#9E988E]">
                  Once the Host picks audio files or a folder, the live playlist will appear here automatically.
                </p>
              </div>
            ) : (
              <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-white/8 rounded-2xl border border-[#D4AF37]/25 bg-[#121216]">
                {displayTracks.map((trk, idx) => {
                  const isCurrent = idx === activeIdx;
                  return (
                    <div
                      key={`${trk.id}-${idx}`}
                      className={`flex items-center gap-2 px-3 sm:px-5 min-h-[54px] transition-colors ${
                        isCurrent ? 'bg-[#D4AF37]/12' : 'hover:bg-white/[0.03]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          if (isMember) {
                            onMemberAction('select', { index: idx, trackName: trk.name });
                            onExpandFullScreen();
                          } else {
                            onSelectTrack(idx);
                            onExpandFullScreen();
                          }
                        }}
                        className="flex-1 min-w-0 flex items-center gap-3 py-3 text-left cursor-pointer"
                      >
                        <span
                          className={`w-7 font-mono text-xs tabular-nums shrink-0 ${
                            isCurrent ? 'text-[#E5C158] font-bold' : 'text-[#8C867C]'
                          }`}
                        >
                          {String(idx + 1).padStart(2, '0')}
                        </span>
                        <span
                          className={`flex-1 min-w-0 text-sm truncate ${
                            isCurrent ? 'font-semibold text-[#F4D97B]' : 'text-[#F5F3EE]'
                          }`}
                        >
                          {trk.name}
                        </span>
                        <span className="font-mono text-xs tabular-nums text-[#9E988E] shrink-0">
                          {trk.duration > 0 ? formatPlayerTime(trk.duration) : '--:--'}
                        </span>
                      </button>

                      {!isMember && (
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={idx === 0}
                            aria-label={`Move ${trk.name} up`}
                            title="Move Up"
                            onClick={() => onMoveTrack(idx, idx - 1)}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#9E988E] hover:bg-white/10 hover:text-[#E5C158] disabled:opacity-25 disabled:pointer-events-none transition-colors cursor-pointer"
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === displayTracks.length - 1}
                            aria-label={`Move ${trk.name} down`}
                            title="Move Down"
                            onClick={() => onMoveTrack(idx, idx + 1)}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#9E988E] hover:bg-white/10 hover:text-[#E5C158] disabled:opacity-25 disabled:pointer-events-none transition-colors cursor-pointer"
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            aria-label={`Remove ${trk.name}`}
                            title="Remove track"
                            onClick={() => onRemoveTrack(idx)}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#7E786E] hover:bg-red-500/15 hover:text-red-300 transition-colors cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Docked Compact Bottom Mini-Player Bar inside Queue View */}
          <MiniPlayerBar
            currentTrack={tracks[currentIndex] ?? null}
            isPlaying={isPlaying}
            currentTime={currentTime}
            duration={duration}
            roomRole={roomRole}
            roomState={roomState}
            onTogglePlay={() => {
              if (isMember && roomState) {
                onMemberAction(roomState.isPlaying ? 'pause' : 'play', {
                  index: roomState.currentIndex,
                  trackName: activeTitle,
                });
              } else {
                onTogglePlay();
              }
            }}
            onNext={() => {
              if (isMember) {
                onMemberAction('next');
              } else {
                onNext();
              }
            }}
            onOpenPlayer={onExpandFullScreen}
          />
        </div>
      )}

      {/* True Fixed Full-Screen Portal Modal: Turn Player into a Group */}
      {showCreateGroupModal &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="quick-group-title"
            className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
          >
            <div className="w-full max-w-md rounded-2xl border border-[#D4AF37]/40 bg-[#121216] p-6 shadow-[0_24px_80px_rgba(0,0,0,0.88)]">
              <div className="flex items-start justify-between gap-3 pb-4 border-b border-white/10">
                <div>
                  <h2
                    id="quick-group-title"
                    className="font-display text-lg font-bold text-[#F5F3EE]"
                  >
                    Turn Player into a Group
                  </h2>
                  <p className="mt-0.5 text-xs text-[#9E988E]">
                    Let up to 5 members connect and send playback requests.
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="Close"
                  onClick={() => setShowCreateGroupModal(false)}
                  className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-white/15 bg-white/5 text-[#C8C2B6] hover:text-white cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <form onSubmit={handleQuickGroupSubmit} className="mt-5 space-y-4">
                <div>
                  <label
                    htmlFor="quick-group-name"
                    className="block text-xs font-medium text-[#C8C2B6] mb-1.5"
                  >
                    Group Name
                  </label>
                  <input
                    id="quick-group-name"
                    type="text"
                    maxLength={48}
                    autoFocus
                    value={quickGroupName}
                    onChange={(e) => {
                      setQuickGroupName(e.target.value);
                      if (quickGroupErr) setQuickGroupErr(null);
                    }}
                    placeholder="e.g. Stage Crew"
                    className="w-full min-h-[44px] rounded-xl border border-[#D4AF37]/30 bg-[#070709] px-3.5 py-2 text-sm text-[#F5F3EE] placeholder:text-[#6E685F] focus:border-[#E5C158] focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="quick-group-pass"
                    className="block text-xs font-medium text-[#C8C2B6] mb-1.5"
                  >
                    4-Digit Numeric Password
                  </label>
                  <input
                    id="quick-group-pass"
                    type="password"
                    inputMode="numeric"
                    pattern="\d{4}"
                    maxLength={4}
                    value={quickGroupPass}
                    onChange={(e) => {
                      setQuickGroupPass(e.target.value.replace(/\D/g, '').slice(0, 4));
                      if (quickGroupErr) setQuickGroupErr(null);
                    }}
                    placeholder="e.g. 1234"
                    className="w-full min-h-[44px] rounded-xl border border-[#D4AF37]/30 bg-[#070709] px-3.5 py-2 font-mono text-sm tracking-[0.25em] text-[#F5F3EE] placeholder:tracking-normal placeholder:font-sans placeholder:text-[#6E685F] focus:border-[#E5C158] focus:outline-none"
                  />
                </div>

                {quickGroupErr && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-xl border border-red-500/40 bg-red-950/55 px-3 py-2 text-xs text-red-200"
                  >
                    <AlertCircle className="h-4 w-4 shrink-0 text-red-400 mt-0.5" />
                    <span>{quickGroupErr}</span>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      setShowCreateGroupModal(false);
                      onOpenGroupHub();
                    }}
                    className="text-xs font-medium text-[#E5C158] hover:underline cursor-pointer"
                  >
                    Browse active groups instead
                  </button>

                  <button
                    type="submit"
                    disabled={isCreatingGroup}
                    className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl border border-[#E5C158]/60 bg-[#D4AF37]/25 px-5 py-2 text-sm font-semibold text-[#F4D97B] hover:bg-[#D4AF37]/35 disabled:opacity-55 cursor-pointer"
                  >
                    {isCreatingGroup ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        <span>Starting...</span>
                      </>
                    ) : (
                      <span>Start Group</span>
                    )}
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body
        )}
    </>,
    document.body
  );
}
