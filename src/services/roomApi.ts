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

function parseMemberCount(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.max(0, raw);
  if (Array.isArray(raw)) return raw.length;
  return 1;
}

export function normalizeRoomState(
  payload: unknown,
  fallbackControlMode: RoomControlMode = 'approval'
): RoomState {
  const root = (payload ?? {}) as Record<string, unknown>;
  const raw = (root.room && typeof root.room === 'object' ? root.room : root) as Record<
    string,
    unknown
  >;

  return {
    code: String(raw.code ?? ''),
    name: String(raw.name ?? 'Event Group'),
    tracks: normalizeTracks(raw.tracks),
    currentIndex:
      typeof raw.currentIndex === 'number' && Number.isFinite(raw.currentIndex)
        ? Math.max(0, Math.floor(raw.currentIndex))
        : 0,
    isPlaying: Boolean(raw.isPlaying),
    repeatMode: normalizeRepeatMode(raw.repeatMode),
    members: parseMemberCount(raw.members),
    maxMembers:
      typeof raw.maxMembers === 'number' && Number.isFinite(raw.maxMembers)
        ? Math.max(1, raw.maxMembers)
        : 5,
    commandSeq:
      typeof raw.commandSeq === 'number' && Number.isFinite(raw.commandSeq)
        ? raw.commandSeq
        : 0,
    controlMode: normalizeControlMode(raw, fallbackControlMode),
    pendingRequests: normalizeRequests(raw.pendingRequests ?? raw.requests),
  };
}

function normalizeRoomList(payload: unknown): RoomSummary[] {
  const root = (payload ?? {}) as Record<string, unknown>;
  const list = Array.isArray(payload)
    ? payload
    : Array.isArray(root.rooms)
      ? root.rooms
      : [];

  return list.map((item) => {
    const obj = (item ?? {}) as Record<string, unknown>;
    return {
      code: String(obj.code ?? ''),
      name: String(obj.name ?? 'Untitled Group'),
      members: parseMemberCount(obj.members),
      maxMembers:
        typeof obj.maxMembers === 'number' && Number.isFinite(obj.maxMembers)
          ? Math.max(1, obj.maxMembers)
          : 5,
    };
  });
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), ROOM_REQUEST_TIMEOUT_MS);

  try {
    const res = await fetch(`${ROOM_API_BASE}${path}`, {
      ...init,
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        ...(init?.headers ?? {}),
      },
    });

    const text = await res.text();
    let parsed: Record<string, unknown> = {};
    if (text) {
      try {
        parsed = JSON.parse(text) as Record<string, unknown>;
      } catch {
        parsed = {};
      }
    }

    if (!res.ok) {
      const msg =
        (typeof parsed.error === 'string' && parsed.error) ||
        (typeof parsed.message === 'string' && parsed.message) ||
        `Request failed (${res.status})`;
      throw new HttpError(res.status, msg);
    }

    return parsed as T;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('Group server timed out while waking up. Please try again in a moment.');
    }
    if (err instanceof HttpError) throw err;
    if (err instanceof Error) throw err;
    throw new Error('Unable to reach the Studio.2.O Group server.');
  } finally {
    window.clearTimeout(timer);
  }
}

export async function createRoom(params: {
  name: string;
  password: string;
  tracks: SerializedRoomTrack[];
  controlMode?: RoomControlMode;
}): Promise<RoomState> {
  const mode = params.controlMode ?? 'approval';
  const data = await requestJson<unknown>('/room/create', {
    method: 'POST',
    body: JSON.stringify({
      name: params.name.trim(),
      password: params.password.trim(),
      tracks: params.tracks,
      controlMode: mode,
      approvalRequired: mode === 'approval',
    }),
  });
  return normalizeRoomState(data, mode);
}

export async function listRooms(): Promise<RoomSummary[]> {
  const data = await requestJson<unknown>('/room/list', { method: 'GET' });
  return normalizeRoomList(data);
}

export async function joinRoom(params: {
  code: string;
  password: string;
  nickname?: string;
}): Promise<RoomState> {
  const cleanNickname = params.nickname?.trim() || 'Member';
  const data = await requestJson<unknown>('/room/join', {
    method: 'POST',
    body: JSON.stringify({
      code: params.code.trim(),
      password: params.password.trim(),
      nickname: cleanNickname,
    }),
  });
  return normalizeRoomState(data);
}

export async function getRoomState(code: string): Promise<RoomState> {
  const data = await requestJson<unknown>(
    `/room/state?code=${encodeURIComponent(code.trim())}`,
    { method: 'GET' }
  );
  return normalizeRoomState(data);
}

export async function sendRoomCommand(params: {
  code: string;
  action: RoomCommandAction;
  index?: number;
  tracks?: SerializedRoomTrack[];
  repeatMode?: RepeatMode;
  controlMode?: RoomControlMode;
}): Promise<RoomState> {
  const body: Record<string, unknown> = {
    code: params.code.trim(),
    action: params.action,
  };
  if (params.index !== undefined) body.index = params.index;
  if (params.tracks !== undefined) body.tracks = params.tracks;
  if (params.repeatMode !== undefined) body.repeatMode = params.repeatMode;
  if (params.controlMode !== undefined) {
    body.controlMode = params.controlMode;
    body.approvalRequired = params.controlMode === 'approval';
  }

  const data = await requestJson<unknown>('/room/command', {
    method: 'POST',
    body: JSON.stringify(body),
  });
  return normalizeRoomState(data, params.controlMode ?? 'approval');
}

export async function sendRoomRequest(params: {
  code: string;
  action: RoomCommandAction;
  index?: number;
  trackName?: string;
  repeatMode?: RepeatMode;
  requestedBy?: string;
}): Promise<RoomState> {
  const payload = {
    code: params.code.trim(),
    action: params.action,
    index: params.index,
    trackName: params.trackName,
    repeatMode: params.repeatMode,
    requestedBy: params.requestedBy?.trim() || 'Member',
  };

  try {
    const data = await requestJson<unknown>('/room/request', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return normalizeRoomState(data, 'approval');
  } catch (err) {
    if (err instanceof HttpError && (err.status === 404 || err.status === 405)) {
      const fallback = await requestJson<unknown>('/room/command', {
        method: 'POST',
        body: JSON.stringify({
          ...payload,
          action: 'request',
          requestedAction: params.action,
        }),
      });
      return normalizeRoomState(fallback, 'approval');
    }
    throw err;
  }
}

export async function approveRoomRequest(params: {
  code: string;
  requestId: string;
  approved: boolean;
  action?: RoomCommandAction;
  index?: number;
  repeatMode?: RepeatMode;
}): Promise<RoomState> {
  const payload = {
    code: params.code.trim(),
    requestId: params.requestId,
    approved: params.approved,
    action: params.action,
    index: params.index,
    repeatMode: params.repeatMode,
  };

  try {
    const data = await requestJson<unknown>('/room/approve', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return normalizeRoomState(data);
  } catch (err) {
    if (err instanceof HttpError && (err.status === 404 || err.status === 405)) {
      const fallback = await requestJson<unknown>('/room/command', {
        method: 'POST',
        body: JSON.stringify({
          ...payload,
          action: params.approved ? 'approve' : 'decline',
        }),
      });
      return normalizeRoomState(fallback);
    }
    throw err;
  }
}
