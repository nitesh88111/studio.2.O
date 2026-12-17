import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  ArrowLeft,
  Link2,
  Loader2,
  Lock,
  Radio,
  RefreshCw,
  Users,
  X,
} from 'lucide-react';
import { listRooms } from '../services/roomApi';
import type { RoomSummary } from '../types/audio';

interface GroupRemoteHubProps {
  onBack: () => void;
  onCreateGroup: (name: string, password: string) => Promise<void>;
  onJoinGroup: (code: string, password: string, nickname: string) => Promise<void>;
}

export function GroupRemoteHub({
  onBack,
  onCreateGroup,
  onJoinGroup,
}: GroupRemoteHubProps) {
  // Create Group (Host) state
  const [groupName, setGroupName] = useState('');
  const [groupPassword, setGroupPassword] = useState('');
  const [isCreating, setIsCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // Active Groups List state (sticky across refreshes & hiccups)
  const [rooms, setRooms] = useState<RoomSummary[]>([]);
  const [hasLoadedRoomsOnce, setHasLoadedRoomsOnce] = useState(false);
  const [isLoadingRooms, setIsLoadingRooms] = useState(true);
  const [listError, setListError] = useState<string | null>(null);

  // Join Modal state
  const [selectedRoom, setSelectedRoom] = useState<RoomSummary | null>(null);
  const [joinPassword, setJoinPassword] = useState('');
  const [joinNickname, setJoinNickname] = useState('');
  const [isJoining, setIsJoining] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);

  const fetchRooms = useCallback(async (silent = false) => {
    if (!silent) {
      setIsLoadingRooms(true);
    }
    try {
      const data = await listRooms();
      setRooms(data);
      setHasLoadedRoomsOnce(true);
      setListError(null);
    } catch (err) {
      // Never clear previously loaded rooms on a single poll/refresh hiccup
      if (!silent) {
        setListError(
          err instanceof Error
            ? err.message
            : 'Unable to fetch active groups. The server may still be waking up.'
        );
      }
    } finally {
      if (!silent) {
        setIsLoadingRooms(false);
      }
    }
  }, []);

  useEffect(() => {
    void fetchRooms(false);
    const id = window.setInterval(() => {
      void fetchRooms(true);
    }, 5000);
    return () => window.clearInterval(id);
  }, [fetchRooms]);

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isCreating) return;
    const trimmedName = groupName.trim();
    const trimmedPass = groupPassword.trim();

    if (!trimmedName) {
      setCreateError('Please enter a Group Name (for example, "Football players").');
      return;
    }
    if (!/^\d{4}$/.test(trimmedPass)) {
      setCreateError('Please enter a 4-digit numeric password (e.g. 1234).');
      return;
    }

    setCreateError(null);
    setIsCreating(true);
    try {
      await onCreateGroup(trimmedName, trimmedPass);
    } catch (err) {
      setCreateError(
        err instanceof Error ? err.message : 'Unable to create group right now.'
      );
    } finally {
      setIsCreating(false);
    }
  };

  const handleJoinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRoom || isJoining) return;
    const trimmedPass = joinPassword.trim();
    if (!/^\d{4}$/.test(trimmedPass)) {
      setJoinError('Enter the 4-digit numeric password.');
      return;
    }

    setJoinError(null);
    setIsJoining(true);
    try {
      await onJoinGroup(selectedRoom.code, trimmedPass, joinNickname.trim() || 'Member');
      setSelectedRoom(null);
      setJoinPassword('');
    } catch (err) {
      setJoinError(
        err instanceof Error ? err.message : 'Incorrect password or group is full (max 5).'
      );
    } finally {
      setIsJoining(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-50 overflow-y-auto bg-[#070709]/95 backdrop-blur-2xl flex items-start sm:items-center justify-center p-4">
      <div className="mx-auto w-full max-w-5xl my-auto">
        <div className="rounded-3xl border border-[#D4AF37]/30 bg-[#121216]/95 p-6 sm:p-8 shadow-[0_24px_80px_rgba(0,0,0,0.85)]">
        {/* Top Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 pb-6 border-b border-white/10">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onBack}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-3.5 py-2 text-xs sm:text-sm font-medium text-[#D8D3C8] hover:border-[#E5C158]/50 hover:text-[#F5F3EE] transition-colors cursor-pointer"
            >
              <ArrowLeft className="h-4 w-4 text-[#E5C158]" />
              <span>Back</span>
            </button>
            <div>
              <h1 className="font-display text-xl sm:text-2xl font-bold text-[#F5F3EE] text-balance">
                Group Remote
              </h1>
              <p className="text-xs sm:text-sm text-[#9E988E]">
                Host a shared event deck or join a live group to control playback remotely (up to 5 people).
              </p>
            </div>
          </div>
        </div>

        {/* Two Main Sections: Create a Group vs Active Groups List */}
        <div className="mt-7 grid grid-cols-1 lg:grid-cols-2 gap-8 items-start">
          {/* Section 1: Create a Group (Host) */}
          <section aria-labelledby="create-group-heading" className="space-y-5">
            <div>
              <div className="flex items-center gap-2">
                <Link2 className="h-4 w-4 text-[#E5C158]" aria-hidden="true" />
                <h2
                  id="create-group-heading"
                  className="font-display text-lg font-semibold text-[#F5F3EE]"
                >
                  Create a Group (Host)
                </h2>
              </div>
              <p className="mt-1 text-xs text-[#9E988E] leading-relaxed">
                Choose a Group Name and 4-digit password. New rooms start in Approval Required mode so you stay in control of stage playback.
              </p>
            </div>

            <form onSubmit={handleCreateSubmit} className="space-y-4">
              <div>
                <label
                  htmlFor="create-group-name"
                  className="block text-xs font-medium text-[#C8C2B6] mb-1.5"
                >
                  Group Name
                </label>
                <input
                  id="create-group-name"
                  type="text"
                  maxLength={48}
                  value={groupName}
                  onChange={(e) => {
                    setGroupName(e.target.value);
                    if (createError) setCreateError(null);
                  }}
                  placeholder="e.g. Football players"
                  className="w-full min-h-[46px] rounded-xl border border-[#D4AF37]/30 bg-[#070709]/90 px-4 py-2.5 text-sm text-[#F5F3EE] placeholder:text-[#6E685F] focus:border-[#E5C158] focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="create-group-password"
                  className="block text-xs font-medium text-[#C8C2B6] mb-1.5"
                >
                  4-Digit Numeric Password
                </label>
                <input
                  id="create-group-password"
                  type="password"
                  inputMode="numeric"
                  pattern="\d{4}"
                  maxLength={4}
                  value={groupPassword}
                  onChange={(e) => {
                    const digits = e.target.value.replace(/\D/g, '').slice(0, 4);
                    setGroupPassword(digits);
                    if (createError) setCreateError(null);
                  }}
                  placeholder="e.g. 1234"
                  className="w-full min-h-[46px] rounded-xl border border-[#D4AF37]/30 bg-[#070709]/90 px-4 py-2.5 font-mono text-sm tracking-[0.25em] text-[#F5F3EE] placeholder:tracking-normal placeholder:font-sans placeholder:text-[#6E685F] focus:border-[#E5C158] focus:outline-none"
                />
              </div>

              {createError && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-xl border border-red-500/40 bg-red-950/55 px-3.5 py-2.5 text-xs text-red-200"
                >
                  <AlertCircle className="h-4 w-4 shrink-0 text-red-400 mt-0.5" />
                  <span>{createError}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={isCreating}
                className="inline-flex w-full min-h-[46px] items-center justify-center gap-2 rounded-xl border border-[#E5C158]/60 bg-[#D4AF37]/20 px-5 py-2.5 text-sm font-semibold text-[#F4D97B] hover:bg-[#D4AF37]/30 hover:border-[#E5C158] active:scale-[0.99] transition-all disabled:opacity-55 cursor-pointer"
              >
                {isCreating ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Creating Group...</span>
                  </>
                ) : (
                  <span>Create Group & Open Player</span>
                )}
              </button>
            </form>
          </section>

          {/* Section 2: Active Groups List (Join as Remote Member) */}
          <section
            aria-labelledby="active-groups-heading"
            className="space-y-4 lg:border-l lg:border-white/10 lg:pl-8"
          >
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <Radio className="h-4 w-4 text-[#E5C158]" aria-hidden="true" />
                  <h2
                    id="active-groups-heading"
                    className="font-display text-lg font-semibold text-[#F5F3EE]"
                  >
                    Active Groups
                  </h2>
                </div>
                <p className="mt-1 text-xs text-[#9E988E]">
                  Select any active group below and enter its 4-digit password to join.
                </p>
              </div>

              <button
                type="button"
                onClick={() => void fetchRooms(false)}
                disabled={isLoadingRooms}
                aria-label="Refresh active groups"
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-medium text-[#D8D3C8] hover:border-[#E5C158]/45 hover:text-[#F4D97B] transition-colors disabled:opacity-50 cursor-pointer shrink-0"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${isLoadingRooms ? 'animate-spin' : ''}`} />
                <span>{isLoadingRooms && hasLoadedRoomsOnce ? 'Refreshing' : 'Refresh'}</span>
              </button>
            </div>

            {listError && rooms.length === 0 && (
              <div
                role="alert"
                className="flex items-start justify-between gap-3 rounded-xl border border-red-500/40 bg-red-950/55 px-3.5 py-3 text-xs text-red-200"
              >
                <div className="flex items-start gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0 text-red-400 mt-0.5" />
                  <span>{listError}</span>
                </div>
                <button
                  type="button"
                  onClick={() => void fetchRooms(false)}
                  className="shrink-0 text-xs font-semibold text-red-100 underline hover:text-white cursor-pointer"
                >
                  Retry
                </button>
              </div>
            )}

            {listError && rooms.length > 0 && (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-[#D4AF37]/30 bg-[#181610] px-3 py-2 text-[11px] text-[#E5C158]">
                <span>Connection hiccup while refreshing — showing last loaded groups.</span>
                <button
                  type="button"
                  onClick={() => void fetchRooms(false)}
                  className="shrink-0 font-semibold underline hover:text-[#F4D97B] cursor-pointer"
                >
                  Retry
                </button>
              </div>
            )}

            {isLoadingRooms && !hasLoadedRoomsOnce && rooms.length === 0 ? (
              <div className="space-y-2.5 py-2">
                {[0, 1, 2].map((skeleton) => (
                  <div
                    key={skeleton}
                    className="h-14 rounded-xl border border-white/10 bg-[#070709]/60 animate-pulse"
                  />
                ))}
              </div>
            ) : rooms.length === 0 ? (
              <div className="rounded-xl border border-white/10 bg-[#070709]/60 px-5 py-8 text-center">
                <Users className="mx-auto h-6 w-6 text-[#9E988E] mb-2" aria-hidden="true" />
                <p className="text-sm font-medium text-[#D8D3C8]">No active groups right now</p>
                <p className="mt-1 text-xs text-[#9E988E]">
                  Create a new group on the left, or tap Refresh if a Host just started one.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-white/10 rounded-xl border border-white/10 bg-[#070709]/70 max-h-[340px] overflow-y-auto">
                {rooms.map((room) => {
                  const isFull = room.members >= room.maxMembers;
                  return (
                    <button
                      key={room.code}
                      type="button"
                      disabled={isFull}
                      onClick={() => {
                        setSelectedRoom(room);
                        setJoinPassword('');
                        setJoinError(null);
                      }}
                      className="w-full min-h-[56px] flex items-center justify-between gap-3 px-4 py-3 text-left hover:bg-[#D4AF37]/10 transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-[#F5F3EE] truncate">
                          {room.name}
                        </div>
                        <div className="mt-0.5 flex items-center gap-2 text-xs text-[#9E988E] tabular-nums">
                          <span>
                            {room.members} / {room.maxMembers} members
                          </span>
                          {isFull && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-amber-300">Room Full</span>
                            </>
                          )}
                        </div>
                      </div>

                      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#E5C158] shrink-0 whitespace-nowrap">
                        <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{isFull ? 'Full' : 'Join'}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>

      {/* Password + Optional Nickname Modal when clicking an Active Group */}
      {selectedRoom &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="join-modal-title"
            className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
          >
            <div className="w-full max-w-md rounded-2xl border border-[#D4AF37]/40 bg-[#121216] p-6 shadow-[0_24px_80px_rgba(0,0,0,0.85)]">
            <div className="flex items-start justify-between gap-3 pb-4 border-b border-white/10">
              <div>
                <h3
                  id="join-modal-title"
                  className="font-display text-lg font-bold text-[#F5F3EE]"
                >
                  Join {selectedRoom.name}
                </h3>
                <p className="mt-0.5 text-xs text-[#9E988E] tabular-nums">
                  {selectedRoom.members} / {selectedRoom.maxMembers} connected
                </p>
              </div>
              <button
                type="button"
                aria-label="Close join dialog"
                onClick={() => setSelectedRoom(null)}
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-white/15 bg-white/5 text-[#C8C2B6] hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleJoinSubmit} className="mt-5 space-y-4">
              <div>
                <label
                  htmlFor="join-room-password"
                  className="block text-xs font-medium text-[#C8C2B6] mb-1.5"
                >
                  4-Digit Group Password
                </label>
                <input
                  id="join-room-password"
                  type="password"
                  inputMode="numeric"
                  pattern="\d{4}"
                  maxLength={4}
                  autoFocus
                  value={joinPassword}
                  onChange={(e) => {
                    setJoinPassword(e.target.value.replace(/\D/g, '').slice(0, 4));
                    if (joinError) setJoinError(null);
                  }}
                  placeholder="Enter 4-digit code"
                  className="w-full min-h-[46px] rounded-xl border border-[#D4AF37]/35 bg-[#070709] px-4 py-2.5 font-mono text-base tracking-[0.28em] text-[#F5F3EE] placeholder:tracking-normal placeholder:font-sans placeholder:text-sm placeholder:text-[#6E685F] focus:border-[#E5C158] focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="join-room-nickname"
                  className="block text-xs font-medium text-[#C8C2B6] mb-1.5"
                >
                  Your Nickname <span className="text-[#9E988E]">(Optional · defaults to Member)</span>
                </label>
                <input
                  id="join-room-nickname"
                  type="text"
                  maxLength={24}
                  value={joinNickname}
                  onChange={(e) => setJoinNickname(e.target.value)}
                  placeholder="e.g. Alex or Stage Crew"
                  className="w-full min-h-[44px] rounded-xl border border-white/15 bg-[#070709] px-4 py-2 text-sm text-[#F5F3EE] placeholder:text-[#6E685F] focus:border-[#E5C158] focus:outline-none"
                />
              </div>

              {joinError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-red-500/40 bg-red-950/55 px-3.5 py-2.5 text-xs text-red-200"
                >
                  <AlertCircle className="h-4 w-4 shrink-0 text-red-400 mt-0.5" />
                  <span>{joinError}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setSelectedRoom(null)}
                  className="min-h-[44px] rounded-xl border border-white/15 bg-white/5 px-4 py-2 text-sm font-medium text-[#C8C2B6] hover:text-white cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isJoining}
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-[#E5C158]/60 bg-[#D4AF37]/25 px-5 py-2 text-sm font-semibold text-[#F4D97B] hover:bg-[#D4AF37]/35 disabled:opacity-55 cursor-pointer"
                >
                  {isJoining ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>Joining...</span>
                    </>
                  ) : (
                    <span>Join Group</span>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>,
          document.body
        )}
      </div>
    </div>,
    document.body
  );
}
