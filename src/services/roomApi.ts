import type {
  RepeatMode,
  RoomCommandAction,
  RoomControlMode,
  RoomRequest,
  RoomState,
  RoomSummary,
  SerializedRoomTrack,
} from '../types/audio';

export const ROOM_API_BASE = 'https://studio-audio-backend.onrender.com';
const ROOM_REQUEST_TIMEOUT_MS = 25000;

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function normalizeRepeatMode(value: unknown): RepeatMode {
  if (value === 'one' || value === 'all' || value === 'off') return value;
  return 'off';
}

function normalizeControlMode(raw: Record<string, unknown>, fallback: RoomControlMode = 'approval'): RoomControlMode {
  if (raw.controlMode === 'direct' || raw.mode === 'direct') return 'direct';
  if (raw.controlMode === 'approval' || raw.mode === 'approval') return 'approval';
  if (typeof raw.approvalRequired === 'boolean') {
    return raw.approvalRequired ? 'approval' : 'direct';
  }
  if (typeof raw.requireApproval === 'boolean') {
    return raw.requireApproval ? 'approval' : 'direct';
  }
  return fallback;
}

function normalizeAction(value: unknown): RoomCommandAction {
  if (
    value === 'play' ||
    value === 'pause' ||
    value === 'prev' ||
    value === 'next' ||
    value === 'select' ||
    value === 'repeat' ||
    value === 'tracks' ||
    value === 'mode'
  ) {
    return value;
  }
  return 'select';
}

function normalizeRequests(raw: unknown): RoomRequest[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item) => item && typeof item === 'object')
    .map((item, idx) => {
      const obj = item as Record<string, unknown>;
      return {
        id: String(obj.id ?? obj.requestId ?? `req-${idx}-${obj.createdAt ?? ''}`),
        action: normalizeAction(obj.action ?? obj.command),
        index:
          typeof obj.index === 'number' && Number.isFinite(obj.index)
            ? Math.max(0, Math.floor(obj.index))
            : undefined,
        trackName:
          typeof obj.trackName === 'string' && obj.trackName.trim()
            ? obj.trackName.trim()
            : typeof obj.songName === 'string' && obj.songName.trim()
              ? obj.songName.trim()
              : undefined,
        repeatMode:
          obj.repeatMode !== undefined ? normalizeRepeatMode(obj.repeatMode) : undefined,
        requestedBy:
          typeof obj.requestedBy === 'string' && obj.requestedBy.trim()
            ? obj.requestedBy.trim()
            : typeof obj.nickname === 'string' && obj.nickname.trim()
              ? obj.nickname.trim()
              : 'Member',
        createdAt:
          typeof obj.createdAt === 'number' && Number.isFinite(obj.createdAt)
            ? obj.createdAt
            : undefined,
      };
    });
}

function normalizeTracks(raw: unknown): SerializedRoomTrack[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item, idx) => {
    if (typeof item === 'string') {
      return { id: `trk-${idx}`, name: item, duration: 0 };
    }
    const obj = (item ?? {}) as Record<string, unknown>;
    return {
      id: String(obj.id ?? `trk-${idx}`),
      name: String(obj.name ?? `Track ${idx + 1}`),
      duration:
        typeof obj.duration === 'number' && Number.isFinite(obj.duration) ? obj.duration : 0,
    };
  });
}

function parseMemberCount(raw: unknown):
