import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Clock, FolderSync, Loader2, Pencil, Trash2, X } from 'lucide-react';
import { SOUND_PRESETS } from '../audio/useEventMediaPlayer';
import type { SavedPlayerSession } from '../types/audio';

interface SessionHistoryModalProps {
  isOpen: boolean;
  sessions: SavedPlayerSession[];
  activeSessionId: string | null;
  onClose: () => void;
  onRestoreSession: (session: SavedPlayerSession) => Promise<void>;
  onRenameSession: (sessionId: string, nextName: string) => Promise<void>;
  onDeleteSession: (sessionId: string) => Promise<void>;
  onClearAllSessions?: () => Promise<void>;
}

function formatSessionDate(ts: number): string {
  try {
    return new Date(ts).toLocaleString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export function SessionHistoryModal({
  isOpen,
  sessions,
  activeSessionId,
  onClose,
  onRestoreSession,
  onRenameSession,
  onDeleteSession,
  onClearAllSessions,
}: SessionHistoryModalProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');
  const [busySessionId, setBusySessionId] = useState<string | null>(null);
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [isClearingAll, setIsClearingAll] = useState(false);

  useEffect(() => {
    if (!isOpen) {
      setConfirmClearAll(false);
      return;
    }
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const commitRename = async (sessionId: string) => {
    const clean = draftName.trim();
    if (!clean) {
      setEditingId(null);
      return;
    }
    setBusySessionId(sessionId);
    try {
      await onRenameSession(sessionId, clean);
      setEditingId(null);
    } finally {
      setBusySessionId(null);
    }
  };

  const handleConfirmClearAll = async () => {
    if (!onClearAllSessions || isClearingAll) return;
    setIsClearingAll(true);
    try {
      await onClearAllSessions();
      setConfirmClearAll(false);
    } finally {
      setIsClearingAll(false);
    }
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="session-history-title"
      className="fixed inset-0 z-[72] flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-2xl max-h-[86vh] flex flex-col rounded-3xl border border-[#D4AF37]/35 bg-[#121216] text-[#F5F3EE] shadow-[0_24px_80px_rgba(0,0,0,0.9)] overflow-hidden">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-6 py-5 border-b border-white/10 shrink-0">
          <div>
            <h2
              id="session-history-title"
              className="font-display text-lg sm:text-xl font-bold text-[#F5F3EE]"
            >
              Saved Sessions & History
            </h2>
            <p className="mt-1 text-xs text-[#9E988E]">
              Saved 100% locally on your device — restores exact songs, queue order, 5-band EQ & Auto-DJ instantly.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {sessions.length > 0 && onClearAllSessions && !confirmClearAll && (
              <button
                type="button"
                onClick={() => setConfirmClearAll(true)}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-medium text-[#C8C2B6] hover:border-red-400/50 hover:text-red-300 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Clear All History</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close history"
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-white/15 bg-white/5 text-[#C8C2B6] hover:text-white cursor-pointer shrink-0"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Inline Clear All Confirmation Bar */}
        {confirmClearAll && sessions.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-3 bg-red-950/45 border-b border-red-500/35 shrink-0">
            <span className="text-xs text-red-100">
              Delete all {sessions.length} saved session(s) and free local audio storage?
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={isClearingAll}
                onClick={() => setConfirmClearAll(false)}
                className="inline-flex min-h-[32px] items-center rounded-lg border border-white/15 bg-white/5 px-3 py-1 text-xs font-medium text-[#D8D3C8] hover:text-white cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isClearingAll}
                onClick={() => void handleConfirmClearAll()}
                className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg border border-red-400/50 bg-red-500/25 px-3 py-1 text-xs font-semibold text-red-100 hover:bg-red-500/35 disabled:opacity-50 cursor-pointer"
              >
                {isClearingAll && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>Confirm Clear All</span>
              </button>
            </div>
          </div>
        )}

        {/* Sessions List */}
        <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6 space-y-3">
          {sessions.length === 0 ? (
            <div className="rounded-2xl border border-white/10 bg-[#070709] px-6 py-12 text-center space-y-2">
              <Clock className="mx-auto h-7 w-7 text-[#9E988E]" aria-hidden="true" />
              <p className="text-sm font-medium text-[#F5F3EE]">No saved sessions yet</p>
              <p className="text-xs text-[#9E988E] max-w-sm mx-auto">
                Load audio files or a music folder in the Event Media Player and your songs, queue order, EQ preset, and Auto-DJ setup will save locally here automatically.
              </p>
            </div>
          ) : (
            sessions.map((sess) => {
              const isEditing = editingId === sess.id;
              const isBusy = busySessionId === sess.id;
              const isActive = activeSessionId === sess.id;
              const presetLabel =
                sess.sound.preset === 'custom'
                  ? 'Custom EQ'
                  : SOUND_PRESETS[sess.sound.preset]?.label || 'Flat';

              return (
                <div
                  key={sess.id}
                  className={`rounded-2xl border p-4 transition-colors ${
                    isActive
                      ? 'border-[#E5C158]/55 bg-[#181610]'
                      : 'border-white/10 bg-[#070709] hover:border-[#D4AF37]/35'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex-1 min-w-0 space-y-1">
                      {isEditing ? (
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            maxLength={60}
                            autoFocus
                            value={draftName}
                            onChange={(e) => setDraftName(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                void commitRename(sess.id);
                              } else if (e.key === 'Escape') {
                                setEditingId(null);
                              }
                            }}
                            className="flex-1 min-w-0 min-h-[36px] rounded-lg border border-[#E5C158]/60 bg-[#121216] px-2.5 py-1 text-sm text-[#F5F3EE] focus:outline-none"
                          />
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void commitRename(sess.id)}
                            aria-label="Save name"
                            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[#E5C158]/60 bg-[#D4AF37]/20 text-[#F4D97B] hover:bg-[#D4AF37]/30 cursor-pointer"
                          >
                            <Check className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            aria-label="Cancel rename"
                            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-white/15 bg-white/5 text-[#C8C2B6] hover:text-white cursor-pointer"
                          >
                            <X className="h-4 w-4" />
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-2 min-w-0">
                          <h3 className="text-sm font-semibold text-[#F5F3EE] truncate">
                            {sess.name}
                          </h3>
                          {isActive && (
                            <span className="text-[11px] font-medium text-[#E5C158] shrink-0">
                              · Active
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setEditingId(sess.id);
                              setDraftName(sess.name);
                            }}
                            title="Rename session"
                            aria-label={`Rename ${sess.name}`}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[#8C867C] hover:bg-white/10 hover:text-[#E5C158] cursor-pointer shrink-0"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#9E988E]">
                        <span className="font-mono tabular-nums text-[#C8C2B6]">
                          {sess.tracks.length} {sess.tracks.length === 1 ? 'song' : 'songs'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">{formatSessionDate(sess.updatedAt)}</span>
                        <span aria-hidden="true">·</span>
                        <span>EQ: {presetLabel}</span>
                        {sess.autoDj.enabled && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-[#E5C158]">Auto-DJ On</span>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={isBusy || isClearingAll}
                        onClick={async () => {
                          setBusySessionId(sess.id);
                          try {
                            await onRestoreSession(sess);
                            onClose();
                          } finally {
                            setBusySessionId(null);
                          }
                        }}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#E5C158]/55 bg-[#D4AF37]/20 px-3.5 py-1.5 text-xs font-semibold text-[#F4D97B] hover:bg-[#D4AF37]/30 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                      >
                        {isBusy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <FolderSync className="h-3.5 w-3.5" />
                        )}
                        <span>Restore</span>
                      </button>

                      <button
                        type="button"
                        disabled={isBusy || isClearingAll}
                        onClick={async () => {
                          setBusySessionId(sess.id);
                          try {
                            await onDeleteSession(sess.id);
                          } finally {
                            setBusySessionId(null);
                          }
                        }}
                        aria-label={`Delete ${sess.name}`}
                        title="Delete session & free local storage"
                        className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-[#8C867C] hover:border-red-400/40 hover:text-red-300 disabled:opacity-45 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
