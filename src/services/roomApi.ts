import type {
  RepeatMode,
  RoomCommandAction,
  RoomControlMode,
  RoomRequest,
  RoomState,
  RoomSummary,
  SerializedRoomTrack,
  WebRtcSignalMessage,
} from '../types/audio';

export const ROOM_API_BASE = 'https://studio-audio-backend.onrender.com';
const ROOM_REQUEST_TIMEOUT_MS = 25000;
const ROOM_POLL_TIMEOUT_MS = 8000;
const MEMBER_ID_STORAGE_KEY = 'studio2o_group_member_id';

let fallbackTabMemberId: string | null = null;

export function getOrCreateMemberId(): string {
  try {
    const existing = window.sessionStorage.getItem(MEMBER_ID_STORAGE_KEY);
    if (existing && existing.trim()) {
      return existing.trim();
    }
    const generated =
      typeof window.crypto?.randomUUID === 'function'
        ? window.crypto.randomUUID()
        : `mbr-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    window.sessionStorage.setItem(MEMBER_ID_STORAGE_KEY, generated);
    return generated;
  } catch {
    if (!fallbackTabMemberId) {
      fallbackTabMemberId = `mbr-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    }
    return fallbackTabMemberId;
  }
}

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

function normalizeControlMode(
  raw: Record<string, unknown>,
  fallback: RoomControlMode = 'approval'
): RoomControlMode {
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
    value === 'mode' ||
    value === 'progress'
  ) {
    return value;
  }
  return 'select';
}

function normalizeNonNegativeNumber(value: unknown, fallback = 0): number {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return value;
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed) && parsed >= 0) {
      return parsed;
    }
  }
  return fallback;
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
  if (Array.isArray(raw)) {
    const seenIds = new Set<string>();
    let hasHost = false;
    for (let i = 0; i < raw.length; i++) {
      const item = raw[i];
      if (item && typeof item === 'object') {
        const obj = item as Record<string, unknown>;
        const role = typeof obj.role === 'string' ? obj.role.toLowerCase() : '';
        if (role === 'host') {
          if (hasHost) continue;
          hasHost = true;
        }
        const key = String(obj.memberId ?? obj.id ?? obj.nickname ?? `idx-${i}`);
        seenIds.add(key);
      } else {
        seenIds.add(String(item ?? `idx-${i}`));
      }
    }
    return seenIds.size;
  }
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

  const tracks = normalizeTracks(raw.tracks);
  const currentIndex =
    typeof raw.currentIndex === 'number' && Number.isFinite(raw.currentIndex)
      ? Math.max(0, Math.floor(raw.currentIndex))
      : 0;
  const fallbackTrackDuration = tracks[currentIndex]?.duration ?? 0;
  const rawDuration = normalizeNonNegativeNumber(
    raw.duration ?? raw.trackDuration ?? raw.totalDuration,
    fallbackTrackDuration
  );
  const rawCurrentTime = normalizeNonNegativeNumber(
    raw.currentTime ?? raw.position ?? raw.elapsed ?? raw.progress,
    0
  );

  return {
    code: String(raw.code ?? ''),
    name: String(raw.name ?? 'Event Group'),
    tracks,
    currentIndex,
    isPlaying: Boolean(raw.isPlaying),
    currentTime: rawDuration > 0 ? Math.min(rawDuration, rawCurrentTime) : rawCurrentTime,
    duration: rawDuration > 0 ? rawDuration : fallbackTrackDuration,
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
    signals: normalizeSignals(raw.signals),
  };
}

function normalizeSignals(raw: unknown): WebRtcSignalMessage[] {
  if (!Array.isArray(raw)) return [];
  const out: WebRtcSignalMessage[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const type = obj.type;
    if (
      type !== 'request-stream' &&
      type !== 'stop-stream' &&
      type !== 'offer' &&
      type !== 'answer' &&
      type !== 'ice'
    ) {
      continue;
    }
    const fromId = typeof obj.fromId === 'string' ? obj.fromId : '';
    const toId = typeof obj.toId === 'string' ? obj.toId : '';
    if (!fromId || !toId) continue;
    out.push({
      id: String(obj.id ?? `${fromId}-${type}-${obj.createdAt ?? out.length}`),
      fromId,
      toId,
      type,
      sdp: obj.sdp as RTCSessionDescriptionInit | undefined,
      candidate: obj.candidate as RTCIceCandidateInit | undefined,
      createdAt:
        typeof obj.createdAt === 'number' && Number.isFinite(obj.createdAt)
          ? obj.createdAt
          : Date.now(),
    });
  }
  return out;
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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

async function requestJsonOnce<T>(
  path: string,
  init?: RequestInit,
  timeoutMs = ROOM_REQUEST_TIMEOUT_MS
): Promise<T> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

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

async function requestJson<T>(
  path: string,
  init?: RequestInit,
  options?: { retries?: number; backoffMs?: number; timeoutMs?: number }
): Promise<T> {
  const retries = options?.retries ?? 0;
  const backoffMs = options?.backoffMs ?? 400;
  const timeoutMs = options?.timeoutMs ?? ROOM_REQUEST_TIMEOUT_MS;

  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await requestJsonOnce<T>(path, init, timeoutMs);
    } catch (err) {
      lastErr = err;
      // Do not retry deterministic 4xx client errors
      if (err instanceof HttpError && err.status >= 400 && err.status < 500) {
        throw err;
      }
      if (attempt < retries) {
        await sleep(backoffMs * (attempt + 1));
      }
    }
  }
  throw lastErr;
}

export async function createRoom(params: {
  name: string;
  password: string;
  tracks: SerializedRoomTrack[];
  controlMode?: RoomControlMode;
}): Promise<RoomState> {
  const mode = params.controlMode ?? 'approval';
  const hostId = getOrCreateMemberId();
  const data = await requestJson<unknown>('/room/create', {
    method: 'POST',
    body: JSON.stringify({
      name: params.name.trim(),
      password: params.password.trim(),
      tracks: params.tracks,
      controlMode: mode,
      approvalRequired: mode === 'approval',
      hostId,
      role: 'host',
    }),
  });
  return normalizeRoomState(data, mode);
}

export async function listRooms(): Promise<RoomSummary[]> {
  const data = await requestJson<unknown>(
    '/room/list',
    { method: 'GET' },
    { retries: 2, backoffMs: 400 }
  );
  return normalizeRoomList(data);
}

export async function joinRoom(params: {
  code: string;
  password: string;
  nickname?: string;
  memberId?: string;
}): Promise<RoomState> {
  const cleanNickname = params.nickname?.trim() || 'Member';
  const memberId = params.memberId?.trim() || getOrCreateMemberId();
  const data = await requestJson<unknown>('/room/join', {
    method: 'POST',
    body: JSON.stringify({
      code: params.code.trim(),
      password: params.password.trim(),
      nickname: cleanNickname,
      memberId,
    }),
  });
  return normalizeRoomState(data);
}

export async function getRoomState(code: string, memberId?: string): Promise<RoomState> {
  const cleanMemberId = memberId?.trim();
  const memberQuery = cleanMemberId ? `&memberId=${encodeURIComponent(cleanMemberId)}` : '';
  const data = await requestJson<unknown>(
    `/room/state?code=${encodeURIComponent(code.trim())}${memberQuery}`,
    { method: 'GET' },
    { retries: 2, backoffMs: 400, timeoutMs: ROOM_POLL_TIMEOUT_MS }
  );
  return normalizeRoomState(data);
}

export async function leaveRoomRemote(params: {
  code: string;
  memberId?: string;
  role?: 'host' | 'member';
  useBeacon?: boolean;
}): Promise<void> {
  const code = params.code.trim();
  if (!code) return;
  const payloadObj: Record<string, unknown> = { code };
  if (params.role === 'host') {
    payloadObj.role = 'host';
  } else {
    payloadObj.memberId = params.memberId?.trim() || getOrCreateMemberId();
  }
  const payload = JSON.stringify(payloadObj);
  const url = `${ROOM_API_BASE}/room/leave`;

  if (params.useBeacon && typeof navigator.sendBeacon === 'function') {
    try {
      const sent = navigator.sendBeacon(
        url,
        new Blob([payload], { type: 'application/json' })
      );
      if (sent) return;
    } catch {
      // Fall back to keepalive fetch
    }
  }

  try {
    await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
      keepalive: true,
    });
  } catch {
    // Best-effort leave notification
  }
}

export async function sendRoomCommand(params: {
  code: string;
  action: RoomCommandAction;
  index?: number;
  tracks?: SerializedRoomTrack[];
  repeatMode?: RepeatMode;
  controlMode?: RoomControlMode;
  currentTime?: number;
  duration?: number;
}): Promise<RoomState> {
  const body: Record<string, unknown> = {
    code: params.code.trim(),
    action: params.action,
  };
  if (params.index !== undefined) body.index = params.index;
  if (params.tracks !== undefined) body.tracks = params.tracks;
  if (params.repeatMode !== undefined) body.repeatMode = params.repeatMode;
  if (params.currentTime !== undefined) body.currentTime = params.currentTime;
  if (params.duration !== undefined) body.duration = params.duration;
  if (params.controlMode !== undefined) {
    body.controlMode = params.controlMode;
    body.approvalRequired = params.controlMode === 'approval';
  }

  const data = await requestJson<unknown>(
    '/room/command',
    {
      method: 'POST',
      body: JSON.stringify(body),
    },
    { retries: params.action === 'progress' ? 0 : 2, backoffMs: 400 }
  );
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

export async function sendRoomSignal(params: {
  code: string;
  signal: Omit<WebRtcSignalMessage, 'id' | 'createdAt'>;
}): Promise<{ delivered: boolean; signals?: WebRtcSignalMessage[] }> {
  const payload = {
    code: params.code.trim(),
    fromId: params.signal.fromId,
    toId: params.signal.toId,
    type: params.signal.type,
    sdp: params.signal.sdp,
    candidate: params.signal.candidate,
    signal: {
      ...params.signal,
      id: `${params.signal.fromId}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      createdAt: Date.now(),
    },
  };

  try {
    const res = await requestJson<Record<string, unknown>>(
      '/room/signal',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      { retries: 1, backoffMs: 250, timeoutMs: 8000 }
    );
    return {
      delivered: true,
      signals: normalizeSignals(res?.signals),
    };
  } catch (err) {
    if (err instanceof HttpError && (err.status === 404 || err.status === 405)) {
      try {
        const res = await requestJson<Record<string, unknown>>(
          '/room/command',
          {
            method: 'POST',
            body: JSON.stringify({
              ...payload,
              action: 'signal',
            }),
          },
          { retries: 0, timeoutMs: 8000 }
        );
        return {
          delivered: Boolean(res),
          signals: normalizeSignals(res?.signals),
        };
      } catch {
        return { delivered: false };
      }
    }
    return { delivered: false };
  }
}

export async function pollRoomSignals(
  code: string,
  recipientId: string
): Promise<WebRtcSignalMessage[]> {
  try {
    const res = await requestJson<Record<string, unknown>>(
      `/room/signal?code=${encodeURIComponent(code.trim())}&toId=${encodeURIComponent(recipientId)}`,
      { method: 'GET' },
      { retries: 0, timeoutMs: 6000 }
    );
    return normalizeSignals(res?.signals ?? res);
  } catch {
    return [];
  }
}
