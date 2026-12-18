import { useCallback, useEffect, useRef, useState } from 'react';
import { getAudioContext } from './audioEngine';
import {
  analyzeTrackForAutoDj,
  computeAutoGainMatch,
  computeGentleTempoRate,
  getCachedTrackCue,
} from './autoDjAnalyzer';
import {
  buildSessionTrackRefs,
  clearAllSavedSessions,
  deleteSavedSession,
  formatDefaultSessionName,
  listSavedSessions,
  loadStoredTrackFile,
  rematchFilesToSavedOrder,
  renameSavedSession,
  restoreSavedSessionFromPointers,
  savePlayerSession,
} from './sessionHistoryDb';
import {
  approveRoomRequest,
  createRoom,
  getOrCreateMemberId,
  getRoomState,
  joinRoom,
  leaveRoomRemote,
  pollRoomSignals,
  sendRoomCommand,
  sendRoomRequest,
  sendRoomSignal,
} from '../services/roomApi';
import type {
  AiVibeLevel,
  AutoDjSettings,
  ClubPumpLevel,
  GraphicEqBands,
  ListenLiveStatus,
  LiveEditMode,
  PlayerSoundSettings,
  PlayerTrack,
  RepeatMode,
  RoomCommandAction,
  RoomControlMode,
  RoomRequest,
  RoomState,
  SavedPlayerSession,
  SavedSessionTrackRef,
  SerializedRoomTrack,
  SoundPresetId,
  SuperDjMode,
  SuperDjState,
  TrackCueAnalysis,
  WebRtcSignalMessage,
} from '../types/audio';

const AUDIO_EXT_REGEX = /\.(mp3|wav|m4a|aac|ogg|flac|webm|opus)$/i;
const MAX_FOLDER_FILES = 500;
const RTC_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

export const SOUND_PRESETS: Record<
  Exclude<SoundPresetId, 'custom'>,
  { label: string; bands: GraphicEqBands; bassPunchDb: number }
> = {
  flat: {
    label: 'Flat',
    bands: { subBass60: 0, bass150: 0, vocals1k: 0, presence4k: 0, treble10k: 0 },
    bassPunchDb: 0,
  },
  'deep-bass': {
    label: 'Deep Bass',
    bands: { subBass60: 12, bass150: 9, vocals1k: -1, presence4k: 2, treble10k: 3 },
    bassPunchDb: 6,
  },
  club: {
    label: 'Club',
    bands: { subBass60: 13, bass150: 8, vocals1k: -2, presence4k: 6, treble10k: 8 },
    bassPunchDb: 7,
  },
  'vocal-clear': {
    label: 'Vocal Clear',
    bands: { subBass60: -3, bass150: -1, vocals1k: 7, presence4k: 6, treble10k: 3 },
    bassPunchDb: 0,
  },
  'stage-live': {
    label: 'Stage Live',
    bands: { subBass60: 6, bass150: 4, vocals1k: 4, presence4k: 5, treble10k: 6 },
    bassPunchDb: 4,
  },
  soft: {
    label: 'Soft',
    bands: { subBass60: -2, bass150: 2, vocals1k: 1, presence4k: -3, treble10k: -5 },
    bassPunchDb: 0,
  },
};

export const DEFAULT_PLAYER_SOUND: PlayerSoundSettings = {
  eqEnabled: true,
  preset: 'flat',
  bands: { ...SOUND_PRESETS.flat.bands },
  bassPunchDb: 0,
  speed: 1,
  volume: 0.9,
  shuffle: false,
};

export const DEFAULT_AUTO_DJ: AutoDjSettings = {
  enabled: false,
  style: 'bass-swap',
  durationSec: 6,
  tempoMatch: true,
};

export const DEFAULT_SUPER_DJ: SuperDjState = {
  enabled: false,
  mode: 'ai-auto',
  crossfader: -1,
  fxFilterX: 0,
  fxEchoY: 0,
  liveEdit: 'normal',
  aiVibe: 'smooth',
  clubPump: 'off',
};

const SOUND_STORAGE_KEY = 'studio2o_player_sound_v1';
const AUTO_DJ_STORAGE_KEY = 'studio2o_player_autodj_v1';
const SUPER_DJ_STORAGE_KEY = 'studio2o_player_superdj_v1';
const HOT_CUES_STORAGE_KEY = 'studio2o_player_hotcues_v1';
const AUTO_NEXT_STORAGE_KEY = 'studio2o_player_auto_next';
const WAKE_LOCK_STORAGE_KEY = 'studio2o_player_wake_lock';

type HotCueTuple = [number | null, number | null, number | null, number | null];

function clampNum(val: unknown, min: number, max: number, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.max(min, Math.min(max, val));
}

function readBoolPref(key: string, fallback: boolean): boolean {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return fallback;
    return raw === 'true';
  } catch {
    return fallback;
  }
}

function readStoredSound(): PlayerSoundSettings {
  try {
    const raw = window.localStorage.getItem(SOUND_STORAGE_KEY);
    if (!raw) return DEFAULT_PLAYER_SOUND;
    const p = JSON.parse(raw) as Partial<PlayerSoundSettings>;
    const validPreset: SoundPresetId =
      p.preset === 'flat' ||
      p.preset === 'deep-bass' ||
      p.preset === 'club' ||
      p.preset === 'vocal-clear' ||
      p.preset === 'stage-live' ||
      p.preset === 'soft' ||
      p.preset === 'custom'
        ? p.preset
        : DEFAULT_PLAYER_SOUND.preset;
    return {
      eqEnabled: typeof p.eqEnabled === 'boolean' ? p.eqEnabled : DEFAULT_PLAYER_SOUND.eqEnabled,
      preset: validPreset,
      bands: {
        subBass60: clampNum(p.bands?.subBass60, -12, 15, DEFAULT_PLAYER_SOUND.bands.subBass60),
        bass150: clampNum(p.bands?.bass150, -12, 15, DEFAULT_PLAYER_SOUND.bands.bass150),
        vocals1k: clampNum(p.bands?.vocals1k, -12, 12, DEFAULT_PLAYER_SOUND.bands.vocals1k),
        presence4k: clampNum(p.bands?.presence4k, -12, 12, DEFAULT_PLAYER_SOUND.bands.presence4k),
        treble10k: clampNum(p.bands?.treble10k, -12, 12, DEFAULT_PLAYER_SOUND.bands.treble10k),
      },
      bassPunchDb: clampNum(p.bassPunchDb, 0, 10, DEFAULT_PLAYER_SOUND.bassPunchDb),
      speed: clampNum(p.speed, 0.5, 2.0, DEFAULT_PLAYER_SOUND.speed),
      volume: clampNum(p.volume, 0, 1, DEFAULT_PLAYER_SOUND.volume),
      shuffle: typeof p.shuffle === 'boolean' ? p.shuffle : DEFAULT_PLAYER_SOUND.shuffle,
    };
  } catch {
    return DEFAULT_PLAYER_SOUND;
  }
}

function readStoredAutoDj(): AutoDjSettings {
  try {
    const raw = window.localStorage.getItem(AUTO_DJ_STORAGE_KEY);
    if (!raw) return DEFAULT_AUTO_DJ;
    const p = JSON.parse(raw) as Partial<AutoDjSettings>;
    const validStyle =
      p.style === 'bass-swap' ||
      p.style === 'echo-wash' ||
      p.style === 'filter-sweep' ||
      p.style === 'crossfade'
        ? p.style
        : DEFAULT_AUTO_DJ.style;
    return {
      enabled: typeof p.enabled === 'boolean' ? p.enabled : DEFAULT_AUTO_DJ.enabled,
      style: validStyle,
      durationSec: Math.round(clampNum(p.durationSec, 1, 30, DEFAULT_AUTO_DJ.durationSec)),
      tempoMatch: typeof p.tempoMatch === 'boolean' ? p.tempoMatch : DEFAULT_AUTO_DJ.tempoMatch,
    };
  } catch {
    return DEFAULT_AUTO_DJ;
  }
}

function readStoredSuperDj(): SuperDjState {
  try {
    const raw = window.localStorage.getItem(SUPER_DJ_STORAGE_KEY);
    if (!raw) return DEFAULT_SUPER_DJ;
    const p = JSON.parse(raw) as Partial<SuperDjState>;
    const validMode: SuperDjMode = p.mode === 'manual' ? 'manual' : 'ai-auto';
    const validLiveEdit: LiveEditMode =
      p.liveEdit === 'slowed-reverb' ||
      p.liveEdit === 'nightcore' ||
      p.liveEdit === '8d-spin' ||
      p.liveEdit === 'stage-hall'
        ? p.liveEdit
        : 'normal';
    const validVibe: AiVibeLevel =
      p.aiVibe === 'chill' || p.aiVibe === 'smooth' || p.aiVibe === 'hype' || p.aiVibe === 'max'
        ? p.aiVibe
        : 'smooth';
    const validPump: ClubPumpLevel =
      p.clubPump === 'soft' || p.clubPump === 'club' || p.clubPump === 'heavy'
        ? p.clubPump
        : 'off';
    return {
      ...DEFAULT_SUPER_DJ,
      enabled: typeof p.enabled === 'boolean' ? p.enabled : false,
      mode: validMode,
      liveEdit: validLiveEdit,
      aiVibe: validVibe,
      clubPump: validPump,
    };
  } catch {
    return DEFAULT_SUPER_DJ;
  }
}

function readStoredHotCues(): Record<string, HotCueTuple> {
  try {
    const raw = window.localStorage.getItem(HOT_CUES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, HotCueTuple> = {};
    if (!parsed || typeof parsed !== 'object') return out;
    for (const [k, v] of Object.entries(parsed)) {
      if (Array.isArray(v)) {
        out[k] = [
          typeof v[0] === 'number' && Number.isFinite(v[0]) && v[0] >= 0 ? v[0] : null,
          typeof v[1] === 'number' && Number.isFinite(v[1]) && v[1] >= 0 ? v[1] : null,
          typeof v[2] === 'number' && Number.isFinite(v[2]) && v[2] >= 0 ? v[2] : null,
          typeof v[3] === 'number' && Number.isFinite(v[3]) && v[3] >= 0 ? v[3] : null,
        ];
      }
    }
    return out;
  } catch {
    return {};
  }
}

function getTrackCueKey(track?: PlayerTrack | null): string {
  if (!track) return '';
  return (track.fileName || track.name || track.id).trim().toLowerCase();
}

function createHallImpulse(ctx: AudioContext, durationSec = 1.35, decay = 2.6): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const length = Math.max(1, Math.floor(sampleRate * durationSec));
  const buffer = ctx.createBuffer(2, length, sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      const env = Math.pow(1 - i / length, decay);
      data[i] = (Math.random() * 2 - 1) * env * 0.42;
    }
  }
  return buffer;
}

export function formatPlayerTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const totalSec = Math.floor(seconds);
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function isAudioFileCandidate(name: string, mimeType?: string): boolean {
  if (mimeType && mimeType.startsWith('audio/')) return true;
  return AUDIO_EXT_REGEX.test(name);
}

function serializeTracks(tracks: PlayerTrack[]): SerializedRoomTrack[] {
  return tracks.map((t) => ({
    id: t.id,
    name: t.name,
    duration: Number.isFinite(t.duration) && t.duration > 0 ? Math.round(t.duration) : 0,
  }));
}

async function probeAudioDuration(track: PlayerTrack): Promise<number> {
  let file: File | undefined = track.file;
  if (!file && track.handle) {
    try {
      file = await track.handle.getFile();
    } catch {
      return 0;
    }
  }
  if (!file) return 0;

  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const probe = new Audio();
    probe.preload = 'metadata';

    const cleanup = (dur: number) => {
      probe.onloadedmetadata = null;
      probe.onerror = null;
      probe.src = '';
      URL.revokeObjectURL(url);
      resolve(Number.isFinite(dur) && dur > 0 ? dur : 0);
    };

    const timeout = window.setTimeout(() => cleanup(0), 6000);
    probe.onloadedmetadata = () => {
      window.clearTimeout(timeout);
      cleanup(probe.duration);
    };
    probe.onerror = () => {
      window.clearTimeout(timeout);
      cleanup(0);
    };
    probe.src = url;
  });
}

async function collectDirectoryHandles(
  dirHandle: FileSystemDirectoryHandle,
  results: { name: string; relativePath: string; handle: FileSystemFileHandle }[],
  prefix = '',
  depth = 0
): Promise<void> {
  if (results.length >= MAX_FOLDER_FILES || depth > 4) return;
  const iterable = dirHandle as unknown as {
    values: () => AsyncIterable<FileSystemHandle>;
  };
  for await (const entry of iterable.values()) {
    if (results.length >= MAX_FOLDER_FILES) break;
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.kind === 'file') {
      if (isAudioFileCandidate(entry.name)) {
        results.push({
          name: entry.name,
          relativePath: rel,
          handle: entry as FileSystemFileHandle,
        });
      }
    } else if (entry.kind === 'directory') {
      await collectDirectoryHandles(
        entry as FileSystemDirectoryHandle,
        results,
        rel,
        depth + 1
      );
    }
  }
}

export type RoomRole = 'none' | 'host' | 'member';
type DeckId = 'A' | 'B';

interface DeckStripNodes {
  el: HTMLAudioElement;
  source: MediaElementAudioSourceNode;
  gain: GainNode;
  bassSwap: BiquadFilterNode;
  sweepFilter: BiquadFilterNode;
  echoSend: GainNode;
}

interface DualDeckAudioGraph {
  ctx: AudioContext;
  deckA: DeckStripNodes;
  deckB: DeckStripNodes;
  deckSum: GainNode;
  stereoPanner: StereoPannerNode | null;
  reverbSend: GainNode;
  hallConvolver: ConvolverNode;
  reverbDamp: BiquadFilterNode;
  pumpGain: GainNode;
  echoDelay: DelayNode;
  echoFeedback: GainNode;
  masterSum: GainNode;
  bassPunchFilter: BiquadFilterNode;
  eqSubBass60: BiquadFilterNode;
  eqBass150: BiquadFilterNode;
  eqVocals1k: BiquadFilterNode;
  eqPresence4k: BiquadFilterNode;
  eqTreble10k: BiquadFilterNode;
  limiter: DynamicsCompressorNode;
  masterGain: GainNode;
  streamDest: MediaStreamAudioDestinationNode;
  eqConnected: boolean;
  reverbConnected: boolean;
  echoConnected: boolean;
}

function safeDisconnectEdge(src: AudioNode, dest: AudioNode): void {
  try {
    src.disconnect(dest);
  } catch {
    // edge may already be disconnected
  }
}

function syncAudioGraphBranches(
  graph: DualDeckAudioGraph,
  opts: { useEq?: boolean; useReverb?: boolean; useEcho?: boolean }
): void {
  if (opts.useEq !== undefined && opts.useEq !== graph.eqConnected) {
    if (opts.useEq) {
      graph.masterSum.connect(graph.bassPunchFilter);
      graph.eqTreble10k.connect(graph.limiter);
      safeDisconnectEdge(graph.masterSum, graph.limiter);
      graph.eqConnected = true;
    } else {
      graph.masterSum.connect(graph.limiter);
      safeDisconnectEdge(graph.masterSum, graph.bassPunchFilter);
      safeDisconnectEdge(graph.eqTreble10k, graph.limiter);
      graph.eqConnected = false;
    }
  }

  if (opts.useReverb !== undefined && opts.useReverb !== graph.reverbConnected) {
    if (opts.useReverb) {
      graph.deckSum.connect(graph.reverbSend);
      graph.reverbDamp.connect(graph.masterSum);
      graph.reverbConnected = true;
    } else {
      safeDisconnectEdge(graph.deckSum, graph.reverbSend);
      safeDisconnectEdge(graph.reverbDamp, graph.masterSum);
      graph.reverbConnected = false;
    }
  }

  if (opts.useEcho !== undefined && opts.useEcho !== graph.echoConnected) {
    if (opts.useEcho) {
      graph.echoDelay.connect(graph.echoFeedback);
      graph.echoDelay.connect(graph.masterSum);
      graph.echoConnected = true;
    } else {
      safeDisconnectEdge(graph.echoDelay, graph.echoFeedback);
      safeDisconnectEdge(graph.echoDelay, graph.masterSum);
      graph.echoConnected = false;
    }
  }
}

export interface PendingSessionRestoreInfo {
  sessionId: string;
  sessionName: string;
  savedTracks: SavedSessionTrackRef[];
  missingCount: number;
}

export function useEventMediaPlayer() {
  const [tracks, setTracks] = useState<PlayerTrack[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [repeatMode, setRepeatMode] = useState<RepeatMode>('off');
  const [sound, setSound] = useState<PlayerSoundSettings>(() => readStoredSound());
  const [autoDj, setAutoDj] = useState<AutoDjSettings>(() => readStoredAutoDj());
  const [autoDjStatus, setAutoDjStatus] = useState(() =>
    readStoredAutoDj().enabled ? 'Auto-DJ ready' : 'Auto-DJ off'
  );
  const [isMixing, setIsMixing] = useState(false);
  const [superDj, setSuperDj] = useState<SuperDjState>(() => readStoredSuperDj());
  const [hotCuesByTrack, setHotCuesByTrack] = useState<Record<string, HotCueTuple>>(() =>
    readStoredHotCues()
  );
  const [aiSuperDjInsight, setAiSuperDjInsight] = useState<string>(
    'AI Auto · Monitoring frequency balance'
  );
  const [autoNext, setAutoNextState] = useState<boolean>(() =>
    readBoolPref(AUTO_NEXT_STORAGE_KEY, true)
  );
  const [screenStayAwake, setScreenStayAwakeState] = useState<boolean>(() =>
    readBoolPref(WAKE_LOCK_STORAGE_KEY, true)
  );
  const [playerError, setPlayerError] = useState<string | null>(null);
  const [isLoadingFiles, setIsLoadingFiles] = useState(false);

  // Saved Sessions (IndexedDB) State
  const [savedSessions, setSavedSessions] = useState<SavedPlayerSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [activeSessionName, setActiveSessionName] = useState<string>('');
  const [pendingRestore, setPendingRestore] = useState<PendingSessionRestoreInfo | null>(null);

  // Group Remote State
  const [roomRole, setRoomRole] = useState<RoomRole>('none');
  const [roomState, setRoomState] = useState<RoomState | null>(null);
  const [memberNickname, setMemberNickname] = useState('Member');
  const [roomError, setRoomError] = useState<string | null>(null);
  const [isReconnecting, setIsReconnecting] = useState(false);
  const [requestNotice, setRequestNotice] = useState<string | null>(null);
  const [isSyncingCommand, setIsSyncingCommand] = useState(false);
  const [memberTimeTick, setMemberTimeTick] = useState(0);

  // WebRTC Member Listen Live State
  const [listenStatus, setListenStatus] = useState<ListenLiveStatus>('idle');
  const [listenError, setListenError] = useState<string | null>(null);
  const [listenVolume, setListenVolume] = useState(0.9);

  // Dual Audio Decks + Web Audio Graph Refs
  const deckElRef = useRef<{ A: HTMLAudioElement | null; B: HTMLAudioElement | null }>({
    A: null,
    B: null,
  });
  const activeDeckRef = useRef<DeckId>('A');
  const deckObjectUrlRef = useRef<{ A: string | null; B: string | null }>({
    A: null,
    B: null,
  });
  const deckTrackIdRef = useRef<{ A: string | null; B: string | null }>({
    A: null,
    B: null,
  });
  const deckTrackIndexRef = useRef<{ A: number | null; B: number | null }>({
    A: null,
    B: null,
  });
  const audioGraphRef = useRef<DualDeckAudioGraph | null>(null);

  // WebRTC Peer Refs
  const hostPeersRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const memberPeerRef = useRef<RTCPeerConnection | null>(null);
  const memberAudioElRef = useRef<HTMLAudioElement | null>(null);
  const processedSignalIdsRef = useRef<Set<string>>(new Set());
  const listenTimeoutRef = useRef<number | null>(null);
  const listenStatusRef = useRef<ListenLiveStatus>('idle');
  listenStatusRef.current = listenStatus;

  // Live State Refs
  const tracksRef = useRef(tracks);
  tracksRef.current = tracks;
  const currentIndexRef = useRef(currentIndex);
  currentIndexRef.current = currentIndex;
  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;
  const repeatModeRef = useRef(repeatMode);
  repeatModeRef.current = repeatMode;
  const soundRef = useRef(sound);
  soundRef.current = sound;
  const autoDjRef = useRef(autoDj);
  autoDjRef.current = autoDj;
  const superDjRef = useRef(superDj);
  superDjRef.current = superDj;
  const hotCuesRef = useRef(hotCuesByTrack);
  hotCuesRef.current = hotCuesByTrack;
  const autoNextRef = useRef(autoNext);
  autoNextRef.current = autoNext;
  const isMixingRef = useRef(isMixing);
  isMixingRef.current = isMixing;
  const cueCacheRef = useRef<Map<string, TrackCueAnalysis>>(new Map());
  const mixTimeoutRef = useRef<number | null>(null);
  const mixSessionIdRef = useRef(0);
  const cueTimerRef = useRef<number | null>(null);
  const crossfadeAnimRef = useRef<number | null>(null);
  const spinIntervalRef = useRef<number | null>(null);
  const pumpIntervalRef = useRef<number | null>(null);
  const wakeLockSentinelRef = useRef<{ release: () => Promise<void> } | null>(null);
  const activeDirHandleRef = useRef<FileSystemDirectoryHandle | undefined>(undefined);
  const activeSessionIdRef = useRef<string | null>(activeSessionId);
  activeSessionIdRef.current = activeSessionId;
  const activeSessionNameRef = useRef<string>(activeSessionName);
  activeSessionNameRef.current = activeSessionName;

  // Persist user settings to localStorage whenever changed
  useEffect(() => {
    try {
      window.localStorage.setItem(SOUND_STORAGE_KEY, JSON.stringify(sound));
    } catch {
      // ignore storage quota errors
    }
  }, [sound]);

  useEffect(() => {
    try {
      window.localStorage.setItem(AUTO_DJ_STORAGE_KEY, JSON.stringify(autoDj));
    } catch {
      // ignore storage quota errors
    }
  }, [autoDj]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        SUPER_DJ_STORAGE_KEY,
        JSON.stringify({
          enabled: superDj.enabled,
          mode: superDj.mode,
          liveEdit: superDj.liveEdit,
          aiVibe: superDj.aiVibe,
          clubPump: superDj.clubPump,
        })
      );
    } catch {
      // ignore storage quota errors
    }
  }, [superDj.enabled, superDj.mode, superDj.liveEdit, superDj.aiVibe, superDj.clubPump]);

  useEffect(() => {
    try {
      window.localStorage.setItem(HOT_CUES_STORAGE_KEY, JSON.stringify(hotCuesByTrack));
    } catch {
      // ignore storage quota errors
    }
  }, [hotCuesByTrack]);

  const roomRoleRef = useRef(roomRole);
  roomRoleRef.current = roomRole;
  const roomStateRef = useRef(roomState);
  roomStateRef.current = roomState;
  const lastCommandSeqRef = useRef(0);
  const localPushGuardUntilRef = useRef(0);
  const memberOptimisticGuardUntilRef = useRef(0);
  const optimisticMemberPatchRef = useRef<{
    isPlaying?: boolean;
    currentIndex?: number;
    repeatMode?: RepeatMode;
  }>({});
  const consecutivePollFailuresRef = useRef(0);
  const memberProgressAnchorRef = useRef<{
    time: number;
    syncedAt: number;
    trackIdx: number;
  }>({ time: 0, syncedAt: Date.now(), trackIdx: 0 });
  const probeRunIdRef = useRef(0);
  const noticeTimerRef = useRef<number | null>(null);
  const lastTimeUiUpdateRef = useRef(0);
  const lastUiTimeValueRef = useRef(-1);
  const quotaWarnedSessionRef = useRef<string | null>(null);
  const playNextRef = useRef<(fromEnded?: boolean) => Promise<void>>(async () => {});
  const triggerMixRef = useRef<(targetIndex: number) => Promise<void>>(async () => {});

  const showTempNotice = useCallback((msg: string) => {
    setRequestNotice(msg);
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      setRequestNotice(null);
      noticeTimerRef.current = null;
    }, 3200);
  }, []);

  const refreshSavedSessions = useCallback(async () => {
    const items = await listSavedSessions();
    setSavedSessions(items);
  }, []);

  useEffect(() => {
    void refreshSavedSessions();
  }, [refreshSavedSessions]);

  const computeNextTrackIndex = useCallback((forManualMix = false): number | null => {
    const list = tracksRef.current;
    if (list.length === 0) return null;
    const curIdx = currentIndexRef.current;
    if (list.length === 1) {
      return repeatModeRef.current === 'one' || repeatModeRef.current === 'all' ? 0 : null;
    }

    if (soundRef.current.shuffle) {
      let candidate = curIdx;
      while (candidate === curIdx) {
        candidate = Math.floor(Math.random() * list.length);
      }
      return candidate;
    }

    if (curIdx + 1 < list.length) {
      return curIdx + 1;
    }

    if (repeatModeRef.current === 'all' || forManualMix) {
      return 0;
    }
    return null;
  }, []);

  const ensureDeckElements = useCallback(() => {
    const createEl = (deckId: DeckId): HTMLAudioElement => {
      const el = new Audio();
      el.preload = 'auto';
      el.preservesPitch = true;
      (el as unknown as { mozPreservesPitch?: boolean }).mozPreservesPitch = true;
      (el as unknown as { webkitPreservesPitch?: boolean }).webkitPreservesPitch = true;

      el.addEventListener('timeupdate', () => {
        if (activeDeckRef.current !== deckId) return;
        const pos = el.currentTime || 0;
        const nowMs = performance.now();
        if (
          nowMs - lastTimeUiUpdateRef.current >= 220 &&
          Math.abs(pos - lastUiTimeValueRef.current) >= 0.15
        ) {
          lastTimeUiUpdateRef.current = nowMs;
          lastUiTimeValueRef.current = pos;
          setCurrentTime(pos);
        }

        // Auto-DJ tail lookahead check (requires Auto-Next enabled too)
        if (
          autoDjRef.current.enabled &&
          autoNextRef.current &&
          !isMixingRef.current &&
          isPlayingRef.current &&
          tracksRef.current.length > 1 &&
          repeatModeRef.current !== 'one'
        ) {
          const elDur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0;
          const activeTrack = tracksRef.current[currentIndexRef.current];
          const cue = activeTrack ? cueCacheRef.current.get(activeTrack.id) : undefined;
          const effectiveEnd =
            cue && cue.trimEndSec > 8 && elDur > 0
              ? Math.min(elDur, cue.trimEndSec)
              : elDur;
          const remaining = effectiveEnd - pos;
          const fadeSec = Math.max(1, Math.min(30, autoDjRef.current.durationSec || 6));
          if (effectiveEnd > fadeSec + 2 && remaining > 0.25 && remaining <= fadeSec) {
            const nextIdx = computeNextTrackIndex(false);
            if (nextIdx !== null) {
              void triggerMixRef.current(nextIdx);
            }
          }
        }
      });

      const syncMetaDuration = () => {
        if (activeDeckRef.current !== deckId) return;
        const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0;
        if (dur > 0) {
          setDuration(dur);
          const curIdx = currentIndexRef.current;
          const curTrack = tracksRef.current[curIdx];
          if (curTrack && Math.abs((curTrack.duration || 0) - dur) > 0.5) {
            setTracks((prev) =>
              prev.map((t, idx) => (idx === curIdx ? { ...t, duration: dur } : t))
            );
          }
        }
      };

      el.addEventListener('loadedmetadata', syncMetaDuration);
      el.addEventListener('durationchange', syncMetaDuration);

      el.addEventListener('ended', () => {
        if (activeDeckRef.current !== deckId || isMixingRef.current) return;
        void playNextRef.current(true);
      });

      el.addEventListener('play', () => {
        if (activeDeckRef.current !== deckId) return;
        setIsPlaying(true);
        isPlayingRef.current = true;
        const graph = audioGraphRef.current;
        if (graph && graph.ctx.state === 'suspended') {
          void graph.ctx.resume().catch(() => {});
        }
      });

      el.addEventListener('pause', () => {
        if (activeDeckRef.current !== deckId || isMixingRef.current) return;
        setIsPlaying(false);
        isPlayingRef.current = false;
      });

      el.addEventListener('error', () => {
        if (activeDeckRef.current !== deckId) return;
        setPlayerError('Unable to play this audio file format in this browser.');
        setIsPlaying(false);
        isPlayingRef.current = false;
      });

      return el;
    };

    if (!deckElRef.current.A) deckElRef.current.A = createEl('A');
    if (!deckElRef.current.B) deckElRef.current.B = createEl('B');

    return {
      A: deckElRef.current.A,
      B: deckElRef.current.B,
    };
  }, [computeNextTrackIndex]);

  const ensureAudioGraphSync = useCallback(() => {
    const { A, B } = ensureDeckElements();
    if (!audioGraphRef.current) {
      try {
        const ctx = getAudioContext();

        const deckSum = ctx.createGain();
        deckSum.gain.value = 1;

        const stereoPanner =
          typeof ctx.createStereoPanner === 'function' ? ctx.createStereoPanner() : null;

        const hallConvolver = ctx.createConvolver();
        hallConvolver.buffer = createHallImpulse(ctx, 2.2, 2.5);
        const reverbSend = ctx.createGain();
        reverbSend.gain.value = 0;
        const reverbDamp = ctx.createBiquadFilter();
        reverbDamp.type = 'lowpass';
        reverbDamp.frequency.value = 4200;

        const pumpGain = ctx.createGain();
        pumpGain.gain.value = 1;

        const masterSum = ctx.createGain();
        masterSum.gain.value = 1;

        const echoDelay = ctx.createDelay(2.0);
        echoDelay.delayTime.value = 0.38;
        const echoFeedback = ctx.createGain();
        echoFeedback.gain.value = 0.42;
        echoFeedback.connect(echoDelay);
        // echoDelay feedback & output branches connect dynamically ONLY when echo is active

        const buildStrip = (el: HTMLAudioElement, initialGain: number): DeckStripNodes => {
          const source = ctx.createMediaElementSource(el);
          const bassSwap = ctx.createBiquadFilter();
          bassSwap.type = 'lowshelf';
          bassSwap.frequency.value = 180;
          bassSwap.gain.value = 0;

          const sweepFilter = ctx.createBiquadFilter();
          sweepFilter.type = 'allpass';
          sweepFilter.frequency.value = 1000;
          sweepFilter.Q.value = 1.2;

          const gain = ctx.createGain();
          gain.gain.value = initialGain;

          const echoSend = ctx.createGain();
          echoSend.gain.value = 0;

          source.connect(bassSwap);
          bassSwap.connect(sweepFilter);
          sweepFilter.connect(gain);
          gain.connect(deckSum);
          source.connect(echoSend);
          echoSend.connect(echoDelay);

          el.volume = 1;
          return { el, source, gain, bassSwap, sweepFilter, echoSend };
        };

        const deckA = buildStrip(A, activeDeckRef.current === 'A' ? 1 : 0);
        const deckB = buildStrip(B, activeDeckRef.current === 'B' ? 1 : 0);

        if (stereoPanner) {
          deckSum.connect(stereoPanner);
          stereoPanner.connect(pumpGain);
        } else {
          deckSum.connect(pumpGain);
        }
        pumpGain.connect(masterSum);

        // Reverb wet chain wired internally; connected to deckSum/masterSum ONLY when Live Edit reverb is active
        reverbSend.connect(hallConvolver);
        hallConvolver.connect(reverbDamp);

        const curSound = soundRef.current;
        const mult = curSound.eqEnabled ? 1 : 0;

        const bassPunchFilter = ctx.createBiquadFilter();
        bassPunchFilter.type = 'lowshelf';
        bassPunchFilter.frequency.value = 75;
        bassPunchFilter.gain.value = curSound.bassPunchDb * mult;

        const eqSubBass60 = ctx.createBiquadFilter();
        eqSubBass60.type = 'lowshelf';
        eqSubBass60.frequency.value = 60;
        eqSubBass60.gain.value = curSound.bands.subBass60 * mult;

        const eqBass150 = ctx.createBiquadFilter();
        eqBass150.type = 'peaking';
        eqBass150.frequency.value = 150;
        eqBass150.Q.value = 1.0;
        eqBass150.gain.value = curSound.bands.bass150 * mult;

        const eqVocals1k = ctx.createBiquadFilter();
        eqVocals1k.type = 'peaking';
        eqVocals1k.frequency.value = 1000;
        eqVocals1k.Q.value = 1.0;
        eqVocals1k.gain.value = curSound.bands.vocals1k * mult;

        const eqPresence4k = ctx.createBiquadFilter();
        eqPresence4k.type = 'peaking';
        eqPresence4k.frequency.value = 4000;
        eqPresence4k.Q.value = 1.1;
        eqPresence4k.gain.value = curSound.bands.presence4k * mult;

        const eqTreble10k = ctx.createBiquadFilter();
        eqTreble10k.type = 'highshelf';
        eqTreble10k.frequency.value = 10000;
        eqTreble10k.gain.value = curSound.bands.treble10k * mult;

        const limiter = ctx.createDynamicsCompressor();
        limiter.threshold.value = -4;
        limiter.knee.value = 12;
        limiter.ratio.value = 3.5;
        limiter.attack.value = 0.005;
        limiter.release.value = 0.2;

        const masterGain = ctx.createGain();
        masterGain.gain.value = curSound.volume;

        const streamDest = ctx.createMediaStreamDestination();

        bassPunchFilter.connect(eqSubBass60);
        eqSubBass60.connect(eqBass150);
        eqBass150.connect(eqVocals1k);
        eqVocals1k.connect(eqPresence4k);
        eqPresence4k.connect(eqTreble10k);

        if (curSound.eqEnabled) {
          masterSum.connect(bassPunchFilter);
          eqTreble10k.connect(limiter);
        } else {
          masterSum.connect(limiter);
        }

        limiter.connect(masterGain);
        masterGain.connect(ctx.destination);
        masterGain.connect(streamDest);

        audioGraphRef.current = {
          ctx,
          deckA,
          deckB,
          deckSum,
          stereoPanner,
          reverbSend,
          hallConvolver,
          reverbDamp,
          pumpGain,
          echoDelay,
          echoFeedback,
          masterSum,
          bassPunchFilter,
          eqSubBass60,
          eqBass150,
          eqVocals1k,
          eqPresence4k,
          eqTreble10k,
          limiter,
          masterGain,
          streamDest,
          eqConnected: curSound.eqEnabled,
          reverbConnected: false,
          echoConnected: false,
        };
      } catch {
        A.volume = Math.max(0, Math.min(1, soundRef.current.volume));
        B.volume = Math.max(0, Math.min(1, soundRef.current.volume));
      }
    }

    const graph = audioGraphRef.current;
    if (graph && graph.ctx.state === 'suspended') {
      void graph.ctx.resume().catch(() => {});
    }

    return deckElRef.current[activeDeckRef.current] || A;
  }, [ensureDeckElements]);

  const ensureAudioGraph = useCallback(async () => {
    return ensureAudioGraphSync();
  }, [ensureAudioGraphSync]);

  // Apply deck playback rate & preservesPitch respecting Live Edit Mode + User Speed
  const applyDeckPlaybackCharacter = useCallback((el: HTMLAudioElement, baseSpeed: number) => {
    const liveActive = autoDjRef.current.enabled && superDjRef.current.enabled;
    const mode = liveActive ? superDjRef.current.liveEdit : 'normal';
    let rate = baseSpeed;
    let preserve = true;
    if (mode === 'slowed-reverb') {
      rate = Math.max(0.5, Math.min(2.0, baseSpeed * 0.85));
      preserve = false;
    } else if (mode === 'nightcore') {
      rate = Math.max(0.5, Math.min(2.0, baseSpeed * 1.22));
      preserve = false;
    }
    el.playbackRate = rate;
    el.preservesPitch = preserve;
    (el as unknown as { mozPreservesPitch?: boolean }).mozPreservesPitch = preserve;
    (el as unknown as { webkitPreservesPitch?: boolean }).webkitPreservesPitch = preserve;
  }, []);

  // Real-Time 5-Band EQ, Bass Punch, Bypass, Pitch-Preserved Speed, Live Edit, & Master Volume Sync
  useEffect(() => {
    const activeEl = deckElRef.current[activeDeckRef.current];
    if (activeEl && !isMixingRef.current) {
      applyDeckPlaybackCharacter(activeEl, sound.speed);
    }

    const liveActive = autoDj.enabled && superDj.enabled;
    const liveMode = liveActive ? superDj.liveEdit : 'normal';

    const graph = audioGraphRef.current;
    if (graph) {
      if (graph.ctx.state === 'suspended' && isPlayingRef.current) {
        void graph.ctx.resume().catch(() => {});
      }
      const now = graph.ctx.currentTime;
      const mult = sound.eqEnabled ? 1 : 0;

      graph.bassPunchFilter.gain.cancelScheduledValues(now);
      graph.bassPunchFilter.gain.setTargetAtTime(sound.bassPunchDb * mult, now, 0.015);

      graph.eqSubBass60.gain.cancelScheduledValues(now);
      graph.eqSubBass60.gain.setTargetAtTime(sound.bands.subBass60 * mult, now, 0.015);

      graph.eqBass150.gain.cancelScheduledValues(now);
      graph.eqBass150.gain.setTargetAtTime(sound.bands.bass150 * mult, now, 0.015);

      graph.eqVocals1k.gain.cancelScheduledValues(now);
      graph.eqVocals1k.gain.setTargetAtTime(sound.bands.vocals1k * mult, now, 0.015);

      graph.eqPresence4k.gain.cancelScheduledValues(now);
      const nightcoreBoost = liveMode === 'nightcore' ? 2.5 : 0;
      graph.eqPresence4k.gain.setTargetAtTime(sound.bands.presence4k * mult + nightcoreBoost, now, 0.015);

      graph.eqTreble10k.gain.cancelScheduledValues(now);
      graph.eqTreble10k.gain.setTargetAtTime(sound.bands.treble10k * mult + nightcoreBoost, now, 0.015);

      graph.masterGain.gain.cancelScheduledValues(now);
      graph.masterGain.gain.setTargetAtTime(sound.volume, now, 0.015);

      // Dynamically connect/disconnect EQ & Reverb branches so idle CPU stays near 0%
      const needEq = sound.eqEnabled || nightcoreBoost > 0;
      const targetReverb =
        liveMode === 'stage-hall'
          ? 0.65
          : liveMode === 'slowed-reverb'
            ? 0.44
            : liveMode === '8d-spin'
              ? 0.22
              : liveMode === 'nightcore'
                ? 0.08
                : 0;

      syncAudioGraphBranches(graph, {
        useEq: needEq,
        useReverb: targetReverb > 0,
      });

      graph.reverbSend.gain.cancelScheduledValues(now);
      graph.reverbSend.gain.setTargetAtTime(targetReverb, now, 0.04);
    } else if (activeEl) {
      activeEl.volume = Math.max(0, Math.min(1, sound.volume));
    }
  }, [sound, autoDj.enabled, superDj.enabled, superDj.liveEdit, applyDeckPlaybackCharacter]);

  // 8D Spin StereoPanner Orbit Loop
  useEffect(() => {
    if (spinIntervalRef.current !== null) {
      window.clearInterval(spinIntervalRef.current);
      spinIntervalRef.current = null;
    }

    const active = autoDj.enabled && superDj.enabled && superDj.liveEdit === '8d-spin' && isPlaying;
    const graph = audioGraphRef.current;

    if (!active || !graph?.stereoPanner) {
      if (graph?.stereoPanner) {
        graph.stereoPanner.pan.setTargetAtTime(0, graph.ctx.currentTime, 0.04);
      }
      return;
    }

    const startTime = performance.now();
    spinIntervalRef.current = window.setInterval(() => {
      const g = audioGraphRef.current;
      if (!g?.stereoPanner) return;
      const elapsedSec = (performance.now() - startTime) / 1000;
      const panVal = Math.sin(elapsedSec * 0.9) * 0.88;
      g.stereoPanner.pan.setTargetAtTime(panVal, g.ctx.currentTime, 0.05);
    }, 65);

    return () => {
      if (spinIntervalRef.current !== null) {
        window.clearInterval(spinIntervalRef.current);
        spinIntervalRef.current = null;
      }
    };
  }, [autoDj.enabled, superDj.enabled, superDj.liveEdit, isPlaying]);

  // Club Pump / Sidechain Rhythmic Bounce Loop
  useEffect(() => {
    if (pumpIntervalRef.current !== null) {
      window.clearInterval(pumpIntervalRef.current);
      pumpIntervalRef.current = null;
    }

    const pumpLevel = autoDj.enabled && superDj.enabled ? superDj.clubPump : 'off';
    const graph = audioGraphRef.current;

    if (pumpLevel === 'off' || !isPlaying || !graph) {
      if (graph) {
        const now = graph.ctx.currentTime;
        graph.pumpGain.gain.cancelScheduledValues(now);
        graph.pumpGain.gain.setTargetAtTime(1, now, 0.025);
      }
      return;
    }

    const dipGain = pumpLevel === 'soft' ? 0.8 : pumpLevel === 'club' ? 0.58 : 0.4;
    const peakGain = pumpLevel === 'heavy' ? 1.04 : 1.0;

    const curTrack = tracksRef.current[currentIndexRef.current];
    const cachedBpm = curTrack ? getCachedTrackCue(curTrack.id)?.estimatedBpm : null;
    const activeEl = deckElRef.current[activeDeckRef.current];
    const rate = activeEl ? activeEl.playbackRate || 1 : soundRef.current.speed;
    const effectiveBpm = Math.max(70, Math.min(180, (cachedBpm || 124) * rate));
    const beatSec = Math.max(0.32, Math.min(0.86, 60 / effectiveBpm));

    const triggerPulse = () => {
      const g = audioGraphRef.current;
      if (!g || !isPlayingRef.current) return;
      const now = g.ctx.currentTime;
      g.pumpGain.gain.cancelScheduledValues(now);
      g.pumpGain.gain.setTargetAtTime(dipGain, now, 0.012);
      g.pumpGain.gain.setTargetAtTime(peakGain, now + 0.055, beatSec * 0.24);
    };

    triggerPulse();
    pumpIntervalRef.current = window.setInterval(triggerPulse, Math.round(beatSec * 1000));

    return () => {
      if (pumpIntervalRef.current !== null) {
        window.clearInterval(pumpIntervalRef.current);
        pumpIntervalRef.current = null;
      }
    };
  }, [autoDj.enabled, superDj.enabled, superDj.clubPump, isPlaying, currentIndex, sound.speed]);

  // Throttled 240ms active-deck clock sync (~4 updates/sec — never starves the audio thread)
  useEffect(() => {
    if (!isPlaying || roomRole === 'member') return;
    const id = window.setInterval(() => {
      const el = deckElRef.current[activeDeckRef.current];
      if (!el) return;
      const pos = Number.isFinite(el.currentTime) && el.currentTime >= 0 ? el.currentTime : 0;
      const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0;
      if (Math.abs(pos - lastUiTimeValueRef.current) >= 0.15) {
        lastUiTimeValueRef.current = pos;
        lastTimeUiUpdateRef.current = performance.now();
        setCurrentTime(pos);
      }
      if (dur > 0) {
        setDuration(dur);
      }
    }, 240);
    return () => window.clearInterval(id);
  }, [isPlaying, roomRole]);

  const getTrackFile = useCallback(async (track: PlayerTrack): Promise<File | null> => {
    if (track.file) return track.file;
    if (track.storedSessionId) {
      const fromDb = await loadStoredTrackFile(track.storedSessionId, track);
      if (fromDb) return fromDb;
    }
    if (track.handle) {
      try {
        return await track.handle.getFile();
      } catch {
        return null;
      }
    }
    return null;
  }, []);

  const resetDeckMixerNodes = useCallback((deckId: DeckId) => {
    const graph = audioGraphRef.current;
    if (!graph) return;
    const strip = deckId === 'A' ? graph.deckA : graph.deckB;
    const now = graph.ctx.currentTime;
    strip.gain.gain.cancelScheduledValues(now);
    strip.bassSwap.gain.cancelScheduledValues(now);
    strip.sweepFilter.frequency.cancelScheduledValues(now);
    strip.echoSend.gain.cancelScheduledValues(now);
    strip.bassSwap.gain.setValueAtTime(0, now);
    strip.sweepFilter.type = 'allpass';
    strip.sweepFilter.frequency.setValueAtTime(1000, now);
    strip.echoSend.gain.setValueAtTime(0, now);
    if (superDjRef.current.fxEchoY <= 0.01 && !isMixingRef.current) {
      syncAudioGraphBranches(graph, { useEcho: false });
    }
  }, []);

  const isTransientConnectionError = useCallback((err: unknown): boolean => {
    const msg = (err instanceof Error ? err.message : String(err || '')).toLowerCase();
    return (
      msg.includes('failed to fetch') ||
      msg.includes('network') ||
      msg.includes('timed out') ||
      msg.includes('unable to reach') ||
      msg.includes('load failed')
    );
  }, []);

  const syncHostCommand = useCallback(
    async (
      action: RoomCommandAction,
      overrides?: {
        index?: number;
        tracks?: SerializedRoomTrack[];
        repeatMode?: RepeatMode;
        controlMode?: RoomControlMode;
      }
    ) => {
      const state = roomStateRef.current;
      if (roomRoleRef.current !== 'host' || !state) return;

      localPushGuardUntilRef.current = Date.now() + 1800;

      setRoomState((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          isPlaying: action === 'play' ? true : action === 'pause' ? false : prev.isPlaying,
          currentIndex: overrides?.index ?? prev.currentIndex,
          tracks: overrides?.tracks ?? prev.tracks,
          repeatMode: overrides?.repeatMode ?? prev.repeatMode,
          controlMode: overrides?.controlMode ?? prev.controlMode,
        };
      });

      try {
        const updated = await sendRoomCommand({
          code: state.code,
          action,
          index: overrides?.index,
          tracks: overrides?.tracks,
          repeatMode: overrides?.repeatMode,
          controlMode: overrides?.controlMode,
        });
        lastCommandSeqRef.current = Math.max(lastCommandSeqRef.current, updated.commandSeq);
        setIsReconnecting(false);
        setRoomError(null);
        setRoomState(updated);
      } catch (err) {
        if (isTransientConnectionError(err)) {
          setIsReconnecting(true);
        } else {
          setRoomError(err instanceof Error ? err.message : 'Unable to sync group playback.');
        }
      }
    },
    [isTransientConnectionError]
  );

  // Non-blocking background frequency & BPM analysis (never blocks playback or Mix Next Now)
  const refreshAutoDjCueCache = useCallback(
    (currIdx: number) => {
      if (cueTimerRef.current !== null) {
        window.clearTimeout(cueTimerRef.current);
        cueTimerRef.current = null;
      }

      const list = tracksRef.current;
      if (!autoDjRef.current.enabled || list.length === 0) {
        setAutoDjStatus(autoDjRef.current.enabled ? 'Add tracks for Auto-DJ' : 'Auto-DJ off');
        return;
      }
      const curTrack = list[currIdx];
      const nextIdx = computeNextTrackIndex(false);
      const nextTrack = nextIdx !== null ? list[nextIdx] : null;

      if (!nextTrack) {
        setAutoDjStatus('End of queue · Auto-DJ standing by');
        return;
      }

      const cachedIn = getCachedTrackCue(nextTrack.id);
      if (cachedIn && !isMixingRef.current) {
        const bpmNote =
          cachedIn.estimatedBpm && autoDjRef.current.tempoMatch
            ? ` · ${cachedIn.estimatedBpm} BPM`
            : '';
        setAutoDjStatus(`Next queued: ${nextTrack.name}${bpmNote} · Auto-DJ ready`);
        return;
      }

      if (!isMixingRef.current) {
        setAutoDjStatus(`Next queued: ${nextTrack.name} · Auto-DJ ready`);
      }

      cueTimerRef.current = window.setTimeout(() => {
        cueTimerRef.current = null;
        if (!autoDjRef.current.enabled) return;
        void Promise.all([
          curTrack ? analyzeTrackForAutoDj(curTrack, curTrack.duration) : Promise.resolve(null),
          analyzeTrackForAutoDj(nextTrack, nextTrack.duration),
        ]).then(([outCue, inCue]) => {
          if (curTrack && outCue) cueCacheRef.current.set(curTrack.id, outCue);
          if (inCue) cueCacheRef.current.set(nextTrack.id, inCue);
          if (!isMixingRef.current && autoDjRef.current.enabled) {
            const bpmNote =
              inCue.estimatedBpm && outCue?.estimatedBpm && autoDjRef.current.tempoMatch
                ? ` · ${inCue.estimatedBpm} BPM`
                : '';
            setAutoDjStatus(`Next queued: ${nextTrack.name}${bpmNote} · Auto-DJ ready`);
            if (superDjRef.current.enabled && superDjRef.current.mode === 'ai-auto') {
              const bassTag =
                (inCue.bassRatio ?? 0.5) > 0.55
                  ? 'Deep bass profile'
                  : (inCue.highRatio ?? 0.5) > 0.55
                    ? 'Crisp vocal/air profile'
                    : 'Balanced mix profile';
              setAiSuperDjInsight(`AI Auto · ${bassTag}${bpmNote}`);
            }
          }
        });
      }, 2400);
    },
    [computeNextTrackIndex]
  );

  // Preload next track onto standby deck so crossfading & mixing are instant (zero 3s delay)
  const preloadStandbyDeck = useCallback(async () => {
    const list = tracksRef.current;
    if (list.length < 2 || isMixingRef.current) return;
    const nextIdx = computeNextTrackIndex(true);
    if (nextIdx === null || nextIdx === currentIndexRef.current) return;
    const nextTrack = list[nextIdx];
    if (!nextTrack) return;

    ensureDeckElements();
    const standbyDeck: DeckId = activeDeckRef.current === 'A' ? 'B' : 'A';
    const standbyEl = deckElRef.current[standbyDeck];
    if (!standbyEl) return;

    if (deckTrackIdRef.current[standbyDeck] === nextTrack.id && standbyEl.src) {
      deckTrackIndexRef.current[standbyDeck] = nextIdx;
      return;
    }

    const file = nextTrack.file || (await getTrackFile(nextTrack));
    if (!file || isMixingRef.current) return;

    if (deckObjectUrlRef.current[standbyDeck]) {
      URL.revokeObjectURL(deckObjectUrlRef.current[standbyDeck]!);
      deckObjectUrlRef.current[standbyDeck] = null;
    }
    const url = URL.createObjectURL(file);
    deckObjectUrlRef.current[standbyDeck] = url;
    deckTrackIdRef.current[standbyDeck] = nextTrack.id;
    deckTrackIndexRef.current[standbyDeck] = nextIdx;
    standbyEl.src = url;
    standbyEl.preload = 'auto';
    standbyEl.load();
    const cue = getCachedTrackCue(nextTrack.id);
    standbyEl.currentTime = cue?.trimStartSec || 0;
    applyDeckPlaybackCharacter(standbyEl, soundRef.current.speed);
  }, [applyDeckPlaybackCharacter, computeNextTrackIndex, ensureDeckElements, getTrackFile]);

  useEffect(() => {
    if (autoDj.enabled) {
      refreshAutoDjCueCache(currentIndex);
    } else {
      if (cueTimerRef.current !== null) {
        window.clearTimeout(cueTimerRef.current);
        cueTimerRef.current = null;
      }
      setAutoDjStatus('Auto-DJ off');
    }
    if (tracks.length > 1) {
      const id = window.setTimeout(() => {
        void preloadStandbyDeck();
      }, 220);
      return () => window.clearTimeout(id);
    }
  }, [
    autoDj.enabled,
    autoDj.tempoMatch,
    currentIndex,
    tracks.length,
    refreshAutoDjCueCache,
    preloadStandbyDeck,
  ]);

  const cancelActiveMix = useCallback(
    (restoreActiveDeck = false) => {
      mixSessionIdRef.current += 1;
      if (crossfadeAnimRef.current !== null) {
        window.clearInterval(crossfadeAnimRef.current);
        crossfadeAnimRef.current = null;
      }
      if (mixTimeoutRef.current !== null) {
        window.clearTimeout(mixTimeoutRef.current);
        mixTimeoutRef.current = null;
      }
      setIsMixing(false);
      isMixingRef.current = false;

      if (restoreActiveDeck) {
        const activeDeck = activeDeckRef.current;
        const otherDeck: DeckId = activeDeck === 'A' ? 'B' : 'A';
        const otherEl = deckElRef.current[otherDeck];
        if (otherEl && !otherEl.paused) {
          otherEl.pause();
          otherEl.currentTime = 0;
        }
        const graph = audioGraphRef.current;
        if (graph) {
          const now = graph.ctx.currentTime;
          const activeStrip = activeDeck === 'A' ? graph.deckA : graph.deckB;
          const idleStrip = otherDeck === 'A' ? graph.deckA : graph.deckB;
          resetDeckMixerNodes(activeDeck);
          resetDeckMixerNodes(otherDeck);
          activeStrip.gain.gain.cancelScheduledValues(now);
          activeStrip.gain.gain.setTargetAtTime(1, now, 0.02);
          idleStrip.gain.gain.cancelScheduledValues(now);
          idleStrip.gain.gain.setTargetAtTime(0, now, 0.015);
        }
        setSuperDj((prev) => ({
          ...prev,
          crossfader: activeDeck === 'A' ? -1 : 1,
        }));
      }
    },
    [resetDeckMixerNodes]
  );

  const loadAndPlayTrack = useCallback(
    async (index: number, shouldPlay: boolean, syncToRoom = true) => {
      const list = tracksRef.current;
      if (list.length === 0) return;

      cancelActiveMix();
      const safeIdx = Math.max(0, Math.min(list.length - 1, index));
      const target = list[safeIdx];
      setPlayerError(null);
      setCurrentIndex(safeIdx);
      currentIndexRef.current = safeIdx;

      ensureAudioGraphSync();
      const activeDeck = activeDeckRef.current;
      const otherDeck: DeckId = activeDeck === 'A' ? 'B' : 'A';
      const el = deckElRef.current[activeDeck]!;
      const otherEl = deckElRef.current[otherDeck];

      if (otherEl && !otherEl.paused) {
        otherEl.pause();
      }

      const graph = audioGraphRef.current;
      if (graph) {
        if (graph.ctx.state === 'suspended') {
          void graph.ctx.resume().catch(() => {});
        }
        const activeStrip = activeDeck === 'A' ? graph.deckA : graph.deckB;
        const idleStrip = otherDeck === 'A' ? graph.deckA : graph.deckB;
        resetDeckMixerNodes(activeDeck);
        resetDeckMixerNodes(otherDeck);
        activeStrip.gain.gain.setValueAtTime(1, graph.ctx.currentTime);
        idleStrip.gain.gain.setValueAtTime(0, graph.ctx.currentTime);
      }

      setSuperDj((prev) => ({
        ...prev,
        crossfader: activeDeck === 'A' ? -1 : 1,
      }));

      if (deckTrackIdRef.current[activeDeck] !== target.id || !el.src) {
        const file = target.file || (await getTrackFile(target));
        if (!file) {
          setPlayerError(
            `Audio source unavailable for "${target.name}". Re-select your files or folder to continue.`
          );
          setIsPlaying(false);
          isPlayingRef.current = false;
          return;
        }

        if (deckObjectUrlRef.current[activeDeck]) {
          URL.revokeObjectURL(deckObjectUrlRef.current[activeDeck]!);
          deckObjectUrlRef.current[activeDeck] = null;
        }

        const nextUrl = URL.createObjectURL(file);
        deckObjectUrlRef.current[activeDeck] = nextUrl;
        deckTrackIdRef.current[activeDeck] = target.id;
        deckTrackIndexRef.current[activeDeck] = safeIdx;
        el.src = nextUrl;

        const cachedCue = cueCacheRef.current.get(target.id);
        const startPos =
          autoDjRef.current.enabled && cachedCue && cachedCue.trimStartSec > 0
            ? cachedCue.trimStartSec
            : 0;
        el.currentTime = startPos;
      }

      deckTrackIndexRef.current[activeDeck] = safeIdx;
      const syncPos = Number.isFinite(el.currentTime) && el.currentTime >= 0 ? el.currentTime : 0;
      const syncDur =
        (Number.isFinite(el.duration) && el.duration > 0 ? el.duration : target.duration) || 0;
      setCurrentTime(syncPos);
      setDuration(syncDur);

      applyDeckPlaybackCharacter(el, soundRef.current.speed);

      if (shouldPlay) {
        try {
          await el.play();
          setIsPlaying(true);
          isPlayingRef.current = true;
        } catch (err) {
          setIsPlaying(false);
          isPlayingRef.current = false;
          setPlayerError(
            err instanceof Error
              ? err.message
              : 'Tap Play to start audio playback on this device.'
          );
        }
      } else {
        el.pause();
        setIsPlaying(false);
        isPlayingRef.current = false;
      }

      if (autoDjRef.current.enabled) {
        refreshAutoDjCueCache(safeIdx);
      }
      void preloadStandbyDeck();

      if (syncToRoom && roomRoleRef.current === 'host') {
        void syncHostCommand(shouldPlay ? 'select' : 'pause', { index: safeIdx });
        if (shouldPlay) {
          void syncHostCommand('play', { index: safeIdx });
        }
      }
    },
    [
      applyDeckPlaybackCharacter,
      cancelActiveMix,
      ensureAudioGraphSync,
      getTrackFile,
      preloadStandbyDeck,
      refreshAutoDjCueCache,
      resetDeckMixerNodes,
      syncHostCommand,
    ]
  );

  // Instant Zero-Lag Dual-Deck Smart Auto-DJ Transition Executor
  const executeAutoDjMix = useCallback(
    async (nextIdx: number) => {
      if (!autoDjRef.current.enabled) return;
      const list = tracksRef.current;
      if (list.length === 0 || nextIdx < 0 || nextIdx >= list.length) {
        return;
      }

      if (isMixingRef.current) {
        cancelActiveMix(true);
      }

      const mySessionId = ++mixSessionIdRef.current;
      const outgoingIdx = currentIndexRef.current;
      const outgoingTrack = list[outgoingIdx];
      const incomingTrack = list[nextIdx];
      if (!incomingTrack) return;

      const incomingFile = incomingTrack.file || (await getTrackFile(incomingTrack));
      if (mixSessionIdRef.current !== mySessionId || !autoDjRef.current.enabled) return;
      if (!incomingFile) {
        await loadAndPlayTrack(nextIdx, true, true);
        return;
      }

      ensureAudioGraphSync();
      if (mixSessionIdRef.current !== mySessionId || !autoDjRef.current.enabled) return;

      const graph = audioGraphRef.current;
      const outDeck = activeDeckRef.current;
      const inDeck: DeckId = outDeck === 'A' ? 'B' : 'A';
      const outEl = deckElRef.current[outDeck]!;
      const inEl = deckElRef.current[inDeck]!;

      if (!graph) {
        await loadAndPlayTrack(nextIdx, true, true);
        return;
      }

      if (graph.ctx.state === 'suspended') {
        void graph.ctx.resume().catch(() => {});
      }

      isMixingRef.current = true;
      setIsMixing(true);

      // Synchronous cached lookup ONLY — zero decodeAudioData lag on click
      const outCue = getCachedTrackCue(outgoingTrack?.id);
      const inCue = getCachedTrackCue(incomingTrack.id);

      const baseFadeSec = Math.max(1, Math.min(30, Number(autoDjRef.current.durationSec) || 6));
      const vibe =
        superDjRef.current.enabled ? superDjRef.current.aiVibe : 'smooth';
      const fadeSec =
        vibe === 'chill'
          ? Math.min(30, Math.round(baseFadeSec * 1.25))
          : vibe === 'hype'
            ? Math.max(1.5, Number((baseFadeSec * 0.8).toFixed(1)))
            : vibe === 'max'
              ? Math.max(1.5, Number((baseFadeSec * 0.65).toFixed(1)))
              : baseFadeSec;

      let activeStyle = autoDjRef.current.style;

      // In Super DJ AI Auto mode, inspect cached frequency balance + AI Vibe Dial
      if (superDjRef.current.enabled && superDjRef.current.mode === 'ai-auto') {
        if (vibe === 'max') {
          activeStyle = (inCue?.highRatio ?? 0.5) > 0.54 ? 'filter-sweep' : 'bass-swap';
          setAiSuperDjInsight(`AI Auto · Max Vibe (${activeStyle}, ${fadeSec}s)`);
        } else if (vibe === 'hype') {
          activeStyle = 'bass-swap';
          setAiSuperDjInsight(`AI Auto · Hype Vibe punch blend (${fadeSec}s)`);
        } else if (vibe === 'chill') {
          activeStyle = 'crossfade';
          setAiSuperDjInsight(`AI Auto · Chill Vibe gentle glide (${fadeSec}s)`);
        } else if (inCue) {
          if ((inCue.bassRatio ?? 0.5) > 0.58) {
            activeStyle = 'bass-swap';
            setAiSuperDjInsight(`AI Auto · Heavy sub detected, Bass-Swap (${fadeSec}s)`);
          } else if ((inCue.highRatio ?? 0.5) > 0.56) {
            activeStyle = 'filter-sweep';
            setAiSuperDjInsight(`AI Auto · Crisp highs detected, Filter Sweep (${fadeSec}s)`);
          } else {
            setAiSuperDjInsight(`AI Auto · Smooth harmonic blend (${fadeSec}s)`);
          }
        }
      }

      const styleLabel =
        activeStyle === 'bass-swap'
          ? 'Bass-Swap'
          : activeStyle === 'echo-wash'
            ? 'Echo Wash'
            : activeStyle === 'filter-sweep'
              ? 'Filter Sweep'
              : 'Smooth Fade';
      setAutoDjStatus(`Mixing into ${incomingTrack.name} (${styleLabel} · ${fadeSec}s)...`);

      if (deckTrackIdRef.current[inDeck] !== incomingTrack.id || !inEl.src) {
        if (deckObjectUrlRef.current[inDeck]) {
          URL.revokeObjectURL(deckObjectUrlRef.current[inDeck]!);
          deckObjectUrlRef.current[inDeck] = null;
        }
        const nextUrl = URL.createObjectURL(incomingFile);
        deckObjectUrlRef.current[inDeck] = nextUrl;
        deckTrackIdRef.current[inDeck] = incomingTrack.id;
        inEl.src = nextUrl;
      }
      deckTrackIndexRef.current[inDeck] = nextIdx;

      inEl.currentTime = inCue?.trimStartSec || 0;

      const gainMatch = computeAutoGainMatch(outCue, inCue);
      const targetRate = autoDjRef.current.tempoMatch
        ? computeGentleTempoRate(outCue?.estimatedBpm, inCue?.estimatedBpm, soundRef.current.speed)
        : soundRef.current.speed;
      applyDeckPlaybackCharacter(inEl, targetRate);

      const outStrip = outDeck === 'A' ? graph.deckA : graph.deckB;
      const inStrip = inDeck === 'A' ? graph.deckA : graph.deckB;

      resetDeckMixerNodes(outDeck);
      resetDeckMixerNodes(inDeck);

      const prepNow = graph.ctx.currentTime;
      outStrip.gain.gain.cancelScheduledValues(prepNow);
      inStrip.gain.gain.cancelScheduledValues(prepNow);
      outStrip.gain.gain.setTargetAtTime(1, prepNow, 0.012);
      inStrip.gain.gain.setValueAtTime(0.0001, prepNow);

      try {
        await inEl.play();
      } catch {
        if (mixSessionIdRef.current !== mySessionId) return;
        isMixingRef.current = false;
        setIsMixing(false);
        await loadAndPlayTrack(nextIdx, true, true);
        return;
      }

      if (mixSessionIdRef.current !== mySessionId || !autoDjRef.current.enabled) {
        inEl.pause();
        return;
      }

      const echoDepth =
        vibe === 'max' ? 0.72 : vibe === 'hype' ? 0.58 : vibe === 'chill' ? 0.28 : 0.48;
      const sweepTopHz = vibe === 'max' ? 3200 : vibe === 'hype' ? 2600 : 1900;

      const now = graph.ctx.currentTime;
      const mid = now + fadeSec * 0.5;
      const end = now + fadeSec;

      outStrip.gain.gain.setValueAtTime(1, now);
      inStrip.gain.gain.setValueAtTime(0.0001, now);

      if (activeStyle === 'bass-swap') {
        outStrip.bassSwap.gain.setValueAtTime(0, now);
        outStrip.bassSwap.gain.linearRampToValueAtTime(vibe === 'chill' ? -14 : -24, mid);
        inStrip.bassSwap.gain.setValueAtTime(vibe === 'chill' ? -14 : -24, now);
        inStrip.bassSwap.gain.linearRampToValueAtTime(0, end);
        outStrip.gain.gain.linearRampToValueAtTime(0.0001, end);
        inStrip.gain.gain.linearRampToValueAtTime(gainMatch, end);
      } else if (activeStyle === 'echo-wash') {
        syncAudioGraphBranches(graph, { useEcho: true });
        outStrip.echoSend.gain.setValueAtTime(0.02, now);
        outStrip.echoSend.gain.linearRampToValueAtTime(echoDepth, now + fadeSec * 0.35);
        outStrip.echoSend.gain.linearRampToValueAtTime(0, end);
        outStrip.gain.gain.linearRampToValueAtTime(0.0001, now + fadeSec * 0.88);
        inStrip.gain.gain.linearRampToValueAtTime(gainMatch, end);
      } else if (activeStyle === 'filter-sweep') {
        outStrip.sweepFilter.type = 'highpass';
        outStrip.sweepFilter.Q.value = vibe === 'max' ? 2.2 : 1.5;
        outStrip.sweepFilter.frequency.setValueAtTime(45, now);
        outStrip.sweepFilter.frequency.exponentialRampToValueAtTime(sweepTopHz, end);
        outStrip.gain.gain.linearRampToValueAtTime(0.0001, end);
        inStrip.gain.gain.linearRampToValueAtTime(gainMatch, end);
      } else {
        const steps = 16;
        const outCurve = new Float32Array(steps);
        const inCurve = new Float32Array(steps);
        for (let i = 0; i < steps; i++) {
          const p = i / (steps - 1);
          outCurve[i] = Math.max(0.0001, Math.cos(p * (Math.PI / 2)));
          inCurve[i] = Math.max(0.0001, Math.sin(p * (Math.PI / 2)) * gainMatch);
        }
        outStrip.gain.gain.setValueCurveAtTime(outCurve, now, fadeSec);
        inStrip.gain.gain.setValueCurveAtTime(inCurve, now, fadeSec);
      }

      // Switch active deck metadata to incoming track immediately & animate crossfader smoothly
      activeDeckRef.current = inDeck;
      setCurrentIndex(nextIdx);
      currentIndexRef.current = nextIdx;
      setCurrentTime(inEl.currentTime || 0);
      setDuration(
        (Number.isFinite(inEl.duration) && inEl.duration > 0 ? inEl.duration : incomingTrack.duration) ||
          0
      );
      setIsPlaying(true);
      isPlayingRef.current = true;

      const startCross = outDeck === 'A' ? -1 : 1;
      const targetCross = inDeck === 'A' ? -1 : 1;
      const mixStartedMs = performance.now();

      if (crossfadeAnimRef.current !== null) {
        window.clearInterval(crossfadeAnimRef.current);
      }
      crossfadeAnimRef.current = window.setInterval(() => {
        if (mixSessionIdRef.current !== mySessionId) {
          if (crossfadeAnimRef.current !== null) {
            window.clearInterval(crossfadeAnimRef.current);
            crossfadeAnimRef.current = null;
          }
          return;
        }
        const progress = Math.min(1, (performance.now() - mixStartedMs) / (fadeSec * 1000));
        const currentCross = startCross + (targetCross - startCross) * progress;
        setSuperDj((prev) => ({
          ...prev,
          crossfader: currentCross,
        }));
        if (progress >= 1 && crossfadeAnimRef.current !== null) {
          window.clearInterval(crossfadeAnimRef.current);
          crossfadeAnimRef.current = null;
        }
      }, 200);

      if (roomRoleRef.current === 'host') {
        void syncHostCommand('select', { index: nextIdx });
        void syncHostCommand('play', { index: nextIdx });
      }

      mixTimeoutRef.current = window.setTimeout(() => {
        if (mixSessionIdRef.current !== mySessionId) return;
        mixTimeoutRef.current = null;
        if (crossfadeAnimRef.current !== null) {
          window.clearInterval(crossfadeAnimRef.current);
          crossfadeAnimRef.current = null;
        }
        outEl.pause();
        outEl.currentTime = 0;
        resetDeckMixerNodes(outDeck);
        resetDeckMixerNodes(inDeck);

        if (audioGraphRef.current) {
          const settleNow = audioGraphRef.current.ctx.currentTime;
          outStrip.gain.gain.setTargetAtTime(0, settleNow, 0.015);
          inStrip.gain.gain.setTargetAtTime(gainMatch, settleNow, 0.02);
          inStrip.gain.gain.linearRampToValueAtTime(1, settleNow + 2.5);
        }

        applyDeckPlaybackCharacter(inEl, soundRef.current.speed);
        setSuperDj((prev) => ({
          ...prev,
          crossfader: targetCross,
          fxFilterX: 0,
          fxEchoY: 0,
        }));

        isMixingRef.current = false;
        setIsMixing(false);
        refreshAutoDjCueCache(nextIdx);
        void preloadStandbyDeck();
      }, fadeSec * 1000 + 80);
    },
    [
      applyDeckPlaybackCharacter,
      cancelActiveMix,
      ensureAudioGraphSync,
      getTrackFile,
      loadAndPlayTrack,
      preloadStandbyDeck,
      refreshAutoDjCueCache,
      resetDeckMixerNodes,
      syncHostCommand,
    ]
  );

  triggerMixRef.current = executeAutoDjMix;

  const mixNextNow = useCallback(async () => {
    if (!autoDjRef.current.enabled) return;
    const nextIdx = computeNextTrackIndex(true);
    if (nextIdx === null) return;
    await executeAutoDjMix(nextIdx);
  }, [computeNextTrackIndex, executeAutoDjMix]);

  const selectTrackFromQueue = useCallback(
    async (index: number) => {
      const list = tracksRef.current;
      if (list.length === 0) return;
      const safeIdx = Math.max(0, Math.min(list.length - 1, index));

      if (
        autoDjRef.current.enabled &&
        isPlayingRef.current &&
        list.length > 1 &&
        safeIdx !== currentIndexRef.current
      ) {
        await executeAutoDjMix(safeIdx);
        return;
      }

      if (!autoDjRef.current.enabled) {
        cancelActiveMix(true);
      }
      await loadAndPlayTrack(safeIdx, true, true);
    },
    [cancelActiveMix, executeAutoDjMix, loadAndPlayTrack]
  );

  const playNext = useCallback(
    async (fromEnded = false) => {
      const list = tracksRef.current;
      if (list.length === 0) return;

      const rep = repeatModeRef.current;
      const curIdx = currentIndexRef.current;

      if (fromEnded && rep === 'one') {
        const el = deckElRef.current[activeDeckRef.current];
        if (el) {
          el.currentTime = 0;
          await loadAndPlayTrack(curIdx, true, true);
        }
        return;
      }

      if (fromEnded && !autoNextRef.current) {
        setIsPlaying(false);
        isPlayingRef.current = false;
        setCurrentTime(0);
        if (roomRoleRef.current === 'host') {
          void syncHostCommand('pause', { index: curIdx });
        }
        return;
      }

      const nextIdx = computeNextTrackIndex(!fromEnded);
      if (nextIdx === null) {
        if (fromEnded) {
          setIsPlaying(false);
          isPlayingRef.current = false;
          setCurrentTime(0);
          if (roomRoleRef.current === 'host') {
            void syncHostCommand('pause', { index: curIdx });
          }
        }
        return;
      }

      // Whenever Auto-DJ is ON, Next button triggers smooth DJ mix transition automatically
      if (
        autoDjRef.current.enabled &&
        isPlayingRef.current &&
        list.length > 1 &&
        nextIdx !== curIdx
      ) {
        await executeAutoDjMix(nextIdx);
        return;
      }

      if (!autoDjRef.current.enabled) {
        cancelActiveMix(true);
      }
      await loadAndPlayTrack(nextIdx, true, true);
    },
    [cancelActiveMix, computeNextTrackIndex, executeAutoDjMix, loadAndPlayTrack, syncHostCommand]
  );

  playNextRef.current = playNext;

  const playPrev = useCallback(
    async (forcePreviousTrack = false) => {
      const list = tracksRef.current;
      if (list.length === 0) return;

      const el = deckElRef.current[activeDeckRef.current];
      if (!forcePreviousTrack && el && el.currentTime > 3) {
        el.currentTime = 0;
        lastUiTimeValueRef.current = 0;
        setCurrentTime(0);
        return;
      }

      const curIdx = currentIndexRef.current;
      let prevIdx = curIdx - 1;
      if (prevIdx < 0) {
        prevIdx =
          repeatModeRef.current === 'all' || forcePreviousTrack ? list.length - 1 : 0;
      }

      if (
        autoDjRef.current.enabled &&
        isPlayingRef.current &&
        list.length > 1 &&
        prevIdx !== curIdx
      ) {
        await executeAutoDjMix(prevIdx);
        return;
      }

      if (!autoDjRef.current.enabled) {
        cancelActiveMix(true);
      }
      await loadAndPlayTrack(prevIdx, true, true);
    },
    [cancelActiveMix, executeAutoDjMix, loadAndPlayTrack]
  );

  // Cleanup Audio Decks & WebRTC Peers on full unmount
  useEffect(() => {
    const hostPeers = hostPeersRef.current;
    return () => {
      if (mixTimeoutRef.current !== null) {
        window.clearTimeout(mixTimeoutRef.current);
      }
      if (cueTimerRef.current !== null) {
        window.clearTimeout(cueTimerRef.current);
      }
      if (crossfadeAnimRef.current !== null) {
        window.clearInterval(crossfadeAnimRef.current);
      }
      if (spinIntervalRef.current !== null) {
        window.clearInterval(spinIntervalRef.current);
      }
      if (pumpIntervalRef.current !== null) {
        window.clearInterval(pumpIntervalRef.current);
      }
      if (wakeLockSentinelRef.current) {
        void wakeLockSentinelRef.current.release().catch(() => {});
        wakeLockSentinelRef.current = null;
      }
      for (const id of ['A', 'B'] as const) {
        const el = deckElRef.current[id];
        if (el) {
          el.pause();
          el.src = '';
        }
        if (deckObjectUrlRef.current[id]) {
          URL.revokeObjectURL(deckObjectUrlRef.current[id]!);
          deckObjectUrlRef.current[id] = null;
        }
      }
      hostPeers.forEach((pc) => pc.close());
      hostPeers.clear();
      memberPeerRef.current?.close();
      memberPeerRef.current = null;
      if (memberAudioElRef.current) {
        memberAudioElRef.current.pause();
        memberAudioElRef.current.srcObject = null;
      }
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
      if (listenTimeoutRef.current !== null) {
        window.clearTimeout(listenTimeoutRef.current);
      }
    };
  }, []);

  const probeDurationsInBackground = useCallback((addedTracks: PlayerTrack[]) => {
    const runId = ++probeRunIdRef.current;
    // Skip already-known durations and skip track #0 on initial load so playback starts instantaneously
    const toProbe = addedTracks.filter(
      (trk, i) => trk.duration <= 0 && (i > 0 || tracksRef.current.length > addedTracks.length)
    );
    if (toProbe.length === 0) return;

    window.setTimeout(() => {
      void (async () => {
        for (const trk of toProbe) {
          if (probeRunIdRef.current !== runId) return;
          const dur = await probeAudioDuration(trk);
          if (probeRunIdRef.current !== runId) return;
          if (dur > 0) {
            setTracks((prev) =>
              prev.map((item) => (item.id === trk.id ? { ...item, duration: dur } : item))
            );
          }
          await new Promise((r) => window.setTimeout(r, 75));
        }
        if (roomRoleRef.current === 'host' && roomStateRef.current) {
          void sendRoomCommand({
            code: roomStateRef.current.code,
            action: 'tracks',
            tracks: serializeTracks(tracksRef.current),
          }).catch(() => {});
        }
      })();
    }, 1400);
  }, []);

  const ingestNewTracks = useCallback(
    (newItems: PlayerTrack[], autoStartIfEmpty = false, folderName?: string) => {
      if (newItems.length === 0) {
        setPlayerError('No supported audio files found in that selection.');
        return false;
      }
      setPlayerError(null);
      setPendingRestore(null);

      const wasEmpty = tracksRef.current.length === 0;
      const merged = [...tracksRef.current, ...newItems];
      tracksRef.current = merged;
      setTracks(merged);

      if (wasEmpty) {
        const nextSessionId =
          activeSessionIdRef.current ||
          `sess-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const nextSessionName =
          activeSessionNameRef.current || formatDefaultSessionName(folderName);
        setActiveSessionId(nextSessionId);
        activeSessionIdRef.current = nextSessionId;
        setActiveSessionName(nextSessionName);
        activeSessionNameRef.current = nextSessionName;

        setCurrentIndex(0);
        currentIndexRef.current = 0;
        if (autoStartIfEmpty) {
          void loadAndPlayTrack(0, true, false);
        }
      }

      if (roomRoleRef.current === 'host' && roomStateRef.current) {
        void syncHostCommand('tracks', { tracks: serializeTracks(merged) });
      }

      probeDurationsInBackground(newItems);
      return true;
    },
    [loadAndPlayTrack, probeDurationsInBackground, syncHostCommand]
  );

  const addAudioFiles = useCallback(
    (fileList: FileList | File[]): boolean => {
      const arr = Array.from(fileList).filter((f) => isAudioFileCandidate(f.name, f.type));
      arr.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
      const firstRel = (arr[0] as (File & { webkitRelativePath?: string }) | undefined)
        ?.webkitRelativePath;
      const folderHint = firstRel && firstRel.includes('/') ? firstRel.split('/')[0] : undefined;

      const mapped: PlayerTrack[] = arr.map((file, idx) => ({
        id: `trk-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
        name: file.name.replace(/\.[^.]+$/, '') || file.name,
        fileName: file.name,
        relativePath: (file as File & { webkitRelativePath?: string }).webkitRelativePath || undefined,
        duration: 0,
        file,
      }));
      return ingestNewTracks(mapped, tracksRef.current.length === 0, folderHint);
    },
    [ingestNewTracks]
  );

  const pickAudioFilesNative = useCallback(
    async (fallbackInputTrigger: () => void): Promise<boolean> => {
      const picker = (
        window as unknown as {
          showOpenFilePicker?: (opts?: {
            multiple?: boolean;
            types?: { description: string; accept: Record<string, string[]> }[];
          }) => Promise<FileSystemFileHandle[]>;
        }
      ).showOpenFilePicker;

      if (typeof picker !== 'function') {
        fallbackInputTrigger();
        return false;
      }

      setIsLoadingFiles(true);
      setPlayerError(null);
      try {
        const handles = await picker({
          multiple: true,
          types: [
            {
              description: 'Audio Files',
              accept: {
                'audio/*': ['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.flac', '.webm', '.opus'],
              },
            },
          ],
        });
        handles.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
        const mapped: PlayerTrack[] = handles
          .filter((h) => isAudioFileCandidate(h.name))
          .map((handle, idx) => ({
            id: `trk-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
            name: handle.name.replace(/\.[^.]+$/, '') || handle.name,
            fileName: handle.name,
            duration: 0,
            handle,
          }));
        return ingestNewTracks(mapped, tracksRef.current.length === 0);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return false;
        }
        fallbackInputTrigger();
        return false;
      } finally {
        setIsLoadingFiles(false);
      }
    },
    [ingestNewTracks]
  );

  const pickAudioFolder = useCallback(
    async (fallbackInputTrigger: () => void): Promise<boolean> => {
      const picker = (
        window as unknown as {
          showDirectoryPicker?: (opts?: { mode?: 'read' }) => Promise<FileSystemDirectoryHandle>;
        }
      ).showDirectoryPicker;

      if (typeof picker !== 'function') {
        fallbackInputTrigger();
        return false;
      }

      setIsLoadingFiles(true);
      setPlayerError(null);
      try {
        const dirHandle = await picker({ mode: 'read' });
        activeDirHandleRef.current = dirHandle;
        const entries: { name: string; relativePath: string; handle: FileSystemFileHandle }[] = [];
        await collectDirectoryHandles(dirHandle, entries);
        entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));

        const mapped: PlayerTrack[] = entries.map((entry, idx) => ({
          id: `trk-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
          name: entry.name.replace(/\.[^.]+$/, '') || entry.name,
          fileName: entry.name,
          relativePath: entry.relativePath,
          duration: 0,
          handle: entry.handle,
        }));
        return ingestNewTracks(mapped, tracksRef.current.length === 0, dirHandle.name);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return false;
        }
        fallbackInputTrigger();
        return false;
      } finally {
        setIsLoadingFiles(false);
      }
    },
    [ingestNewTracks]
  );

  const togglePlayPause = useCallback(async () => {
    const list = tracksRef.current;
    if (list.length === 0) return;

    const el = ensureAudioGraphSync();
    if (isPlayingRef.current) {
      el.pause();
      const otherEl = deckElRef.current[activeDeckRef.current === 'A' ? 'B' : 'A'];
      if (otherEl && !otherEl.paused) {
        otherEl.pause();
      }
      setIsPlaying(false);
      isPlayingRef.current = false;
      if (roomRoleRef.current === 'host') {
        void syncHostCommand('pause', { index: currentIndexRef.current });
      }
      return;
    }

    const activeDeck = activeDeckRef.current;
    if (!el.src || deckTrackIdRef.current[activeDeck] !== list[currentIndexRef.current]?.id) {
      await loadAndPlayTrack(currentIndexRef.current, true, true);
    } else {
      try {
        if (audioGraphRef.current && audioGraphRef.current.ctx.state === 'suspended') {
          void audioGraphRef.current.ctx.resume().catch(() => {});
        }
        applyDeckPlaybackCharacter(el, soundRef.current.speed);
        await el.play();
        setIsPlaying(true);
        isPlayingRef.current = true;
        if (roomRoleRef.current === 'host') {
          void syncHostCommand('play', { index: currentIndexRef.current });
        }
      } catch {
        await loadAndPlayTrack(currentIndexRef.current, true, true);
      }
    }
  }, [applyDeckPlaybackCharacter, ensureAudioGraphSync, loadAndPlayTrack, syncHostCommand]);

  const seekTo = useCallback(
    (timeSec: number) => {
      const el = deckElRef.current[activeDeckRef.current];
      if (!el) return;
      const maxDur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : duration;
      const clamped = Math.max(0, Math.min(maxDur || 0, timeSec));
      el.currentTime = clamped;
      setCurrentTime(clamped);
    },
    [duration]
  );

  const cycleRepeatMode = useCallback(() => {
    const order: RepeatMode[] = ['off', 'one', 'all'];
    const next = order[(order.indexOf(repeatModeRef.current) + 1) % order.length];
    repeatModeRef.current = next;
    setRepeatMode(next);
    if (roomRoleRef.current === 'host') {
      void syncHostCommand('repeat', { repeatMode: next });
    }
  }, [syncHostCommand]);

  const removeTrackAt = useCallback(
    (idx: number) => {
      const list = tracksRef.current;
      if (idx < 0 || idx >= list.length) return;
      const next = list.filter((_, i) => i !== idx);
      tracksRef.current = next;
      setTracks(next);

      let nextIndexForRoom = currentIndexRef.current;
      if (next.length === 0) {
        cancelActiveMix();
        for (const id of ['A', 'B'] as const) {
          const el = deckElRef.current[id];
          if (el) {
            el.pause();
            el.src = '';
          }
          deckTrackIdRef.current[id] = null;
        }
        setIsPlaying(false);
        isPlayingRef.current = false;
        setCurrentTime(0);
        setDuration(0);
        setCurrentIndex(0);
        currentIndexRef.current = 0;
        nextIndexForRoom = 0;
      } else if (idx === currentIndexRef.current) {
        const nextPlayIdx = Math.min(idx, next.length - 1);
        deckTrackIdRef.current[activeDeckRef.current] = null;
        nextIndexForRoom = nextPlayIdx;
        void loadAndPlayTrack(nextPlayIdx, isPlayingRef.current, true);
      } else if (idx < currentIndexRef.current) {
        const shifted = Math.max(0, currentIndexRef.current - 1);
        currentIndexRef.current = shifted;
        setCurrentIndex(shifted);
        nextIndexForRoom = shifted;
      }

      if (roomRoleRef.current === 'host') {
        void syncHostCommand('tracks', {
          tracks: serializeTracks(next),
          index: nextIndexForRoom,
        });
      }
    },
    [cancelActiveMix, loadAndPlayTrack, syncHostCommand]
  );

  const moveTrack = useCallback(
    (fromIndex: number, toIndex: number) => {
      const list = [...tracksRef.current];
      if (
        fromIndex < 0 ||
        fromIndex >= list.length ||
        toIndex < 0 ||
        toIndex >= list.length ||
        fromIndex === toIndex
      ) {
        return;
      }

      const activeTrackId = list[currentIndexRef.current]?.id;
      const [moved] = list.splice(fromIndex, 1);
      list.splice(toIndex, 0, moved);

      const nextCurrentIdx = activeTrackId
        ? Math.max(0, list.findIndex((t) => t.id === activeTrackId))
        : currentIndexRef.current;

      tracksRef.current = list;
      setTracks(list);
      currentIndexRef.current = nextCurrentIdx;
      setCurrentIndex(nextCurrentIdx);

      if (roomRoleRef.current === 'host' && roomStateRef.current) {
        void syncHostCommand('tracks', {
          tracks: serializeTracks(list),
          index: nextCurrentIdx,
        });
      }
    },
    [syncHostCommand]
  );

  // 5-Band EQ & Sound Controls Updaters
  const applySoundPreset = useCallback((presetId: Exclude<SoundPresetId, 'custom'>) => {
    const p = SOUND_PRESETS[presetId];
    setSound((prev) => ({
      ...prev,
      eqEnabled: true,
      preset: presetId,
      bands: { ...p.bands },
      bassPunchDb: p.bassPunchDb,
    }));
  }, []);

  const updateEqBand = useCallback((band: keyof GraphicEqBands, valueDb: number) => {
    setSound((prev) => ({
      ...prev,
      eqEnabled: true,
      preset: 'custom',
      bands: {
        ...prev.bands,
        [band]: valueDb,
      },
    }));
  }, []);

  const updateSoundSettings = useCallback((patch: Partial<PlayerSoundSettings>) => {
    setSound((prev) => {
      const next = { ...prev, ...patch };
      if (patch.bassPunchDb !== undefined && patch.preset === undefined) {
        next.preset = 'custom';
      }
      return next;
    });
  }, []);

  const resetSoundSettings = useCallback(() => {
    setSound((prev) => ({
      ...DEFAULT_PLAYER_SOUND,
      bands: { ...SOUND_PRESETS.flat.bands },
      shuffle: prev.shuffle,
    }));
  }, []);

  const setAutoNext = useCallback((nextVal: boolean) => {
    setAutoNextState(nextVal);
    autoNextRef.current = nextVal;
    try {
      window.localStorage.setItem(AUTO_NEXT_STORAGE_KEY, String(nextVal));
    } catch {
      // ignore storage errors
    }
  }, []);

  const setScreenStayAwake = useCallback((nextVal: boolean) => {
    setScreenStayAwakeState(nextVal);
    try {
      window.localStorage.setItem(WAKE_LOCK_STORAGE_KEY, String(nextVal));
    } catch {
      // ignore storage errors
    }
  }, []);

  // Screen Wake Lock lifecycle while playing or hosting a Group Remote
  useEffect(() => {
    const shouldHold = screenStayAwake && (isPlaying || roomRole === 'host');
    const nav = navigator as unknown as {
      wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
    };

    if (!shouldHold || !nav?.wakeLock) {
      if (wakeLockSentinelRef.current) {
        void wakeLockSentinelRef.current.release().catch(() => {});
        wakeLockSentinelRef.current = null;
      }
      return;
    }

    let cancelled = false;
    const acquire = async () => {
      if (cancelled || document.visibilityState !== 'visible') return;
      try {
        if (wakeLockSentinelRef.current) return;
        const sentinel = await nav.wakeLock!.request('screen');
        if (cancelled) {
          void sentinel.release().catch(() => {});
          return;
        }
        wakeLockSentinelRef.current = sentinel;
      } catch {
        // Silent fallback if battery saver or iframe policy blocks wake lock
      }
    };

    void acquire();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        wakeLockSentinelRef.current = null;
        void acquire();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibility);
      if (wakeLockSentinelRef.current) {
        void wakeLockSentinelRef.current.release().catch(() => {});
        wakeLockSentinelRef.current = null;
      }
    };
  }, [isPlaying, roomRole, screenStayAwake]);

  // Super DJ Real-Time Web Audio Controls
  const setSuperDjFx = useCallback(
    async (rawX: number, rawY: number) => {
      const x = Math.max(-1, Math.min(1, rawX));
      const y = Math.max(0, Math.min(1, rawY));
      setSuperDj((prev) => ({ ...prev, fxFilterX: x, fxEchoY: y }));

      ensureAudioGraphSync();
      const graph = audioGraphRef.current;
      if (!graph) return;
      if (graph.ctx.state === 'suspended' && isPlayingRef.current) {
        void graph.ctx.resume().catch(() => {});
      }

      const activeDeck = activeDeckRef.current;
      const strip = activeDeck === 'A' ? graph.deckA : graph.deckB;
      const now = graph.ctx.currentTime;

      if (Math.abs(x) < 0.08) {
        strip.sweepFilter.type = 'allpass';
        strip.sweepFilter.Q.setTargetAtTime(1.0, now, 0.02);
      } else if (x <= -0.08) {
        const freq = 220 * Math.pow(80, 1 + x);
        strip.sweepFilter.type = 'lowpass';
        strip.sweepFilter.Q.setTargetAtTime(2.3, now, 0.02);
        strip.sweepFilter.frequency.setTargetAtTime(freq, now, 0.015);
      } else {
        const freq = 75 * Math.pow(70, x);
        strip.sweepFilter.type = 'highpass';
        strip.sweepFilter.Q.setTargetAtTime(2.2, now, 0.02);
        strip.sweepFilter.frequency.setTargetAtTime(freq, now, 0.015);
      }

      syncAudioGraphBranches(graph, { useEcho: y > 0.01 });
      strip.echoSend.gain.setTargetAtTime(y * 0.72, now, 0.015);
    },
    [ensureAudioGraphSync]
  );

  const resetSuperDjFx = useCallback(() => {
    setSuperDj((prev) => ({ ...prev, fxFilterX: 0, fxEchoY: 0 }));
    resetDeckMixerNodes(activeDeckRef.current);
  }, [resetDeckMixerNodes]);

  const setSuperDjCrossfader = useCallback(
    async (rawVal: number) => {
      const val = Math.max(-1, Math.min(1, rawVal));
      setSuperDj((prev) => ({ ...prev, crossfader: val }));

      ensureAudioGraphSync();
      const graph = audioGraphRef.current;
      if (!graph) return;
      if (graph.ctx.state === 'suspended' && isPlayingRef.current) {
        void graph.ctx.resume().catch(() => {});
      }

      const norm = (val + 1) / 2; // 0 = 100% A, 0.5 = 50/50, 1 = 100% B
      const gainA = Math.cos(norm * (Math.PI / 2));
      const gainB = Math.sin(norm * (Math.PI / 2));
      const now = graph.ctx.currentTime;

      graph.deckA.gain.gain.cancelScheduledValues(now);
      graph.deckB.gain.gain.cancelScheduledValues(now);
      graph.deckA.gain.gain.setTargetAtTime(gainA, now, 0.012);
      graph.deckB.gain.gain.setTargetAtTime(gainB, now, 0.012);

      const curActiveDeck = activeDeckRef.current;
      const standbyDeck: DeckId = curActiveDeck === 'A' ? 'B' : 'A';
      const standbyEl = deckElRef.current[standbyDeck];
      const activeEl = deckElRef.current[curActiveDeck];
      const standbyNorm = standbyDeck === 'B' ? norm : 1 - norm;

      if (standbyNorm > 0.03 && tracksRef.current.length > 1) {
        await preloadStandbyDeck();
        if (standbyEl && standbyEl.src && standbyEl.paused && isPlayingRef.current) {
          applyDeckPlaybackCharacter(standbyEl, soundRef.current.speed);
          void standbyEl.play().catch(() => {});
        }
      } else if (standbyNorm <= 0.02 && standbyEl && !standbyEl.paused && !isMixingRef.current) {
        standbyEl.pause();
      }

      // Clean takeover when pushed all the way to the opposite deck (100% B when on A, or 100% A when on B)
      const pushedToStandby =
        (curActiveDeck === 'A' && val >= 0.98) || (curActiveDeck === 'B' && val <= -0.98);
      const nextTrackIdx = deckTrackIndexRef.current[standbyDeck];
      if (
        pushedToStandby &&
        standbyEl &&
        standbyEl.src &&
        nextTrackIdx !== null &&
        nextTrackIdx >= 0 &&
        nextTrackIdx < tracksRef.current.length &&
        !isMixingRef.current
      ) {
        if (activeEl && !activeEl.paused) {
          activeEl.pause();
          activeEl.currentTime = 0;
        }
        activeDeckRef.current = standbyDeck;
        setCurrentIndex(nextTrackIdx);
        currentIndexRef.current = nextTrackIdx;
        const pos = Number.isFinite(standbyEl.currentTime) ? standbyEl.currentTime : 0;
        const dur =
          (Number.isFinite(standbyEl.duration) && standbyEl.duration > 0
            ? standbyEl.duration
            : tracksRef.current[nextTrackIdx]?.duration) || 0;
        setCurrentTime(pos);
        setDuration(dur);
        if (roomRoleRef.current === 'host') {
          void syncHostCommand('select', { index: nextTrackIdx });
        }
        void preloadStandbyDeck();
      }
    },
    [applyDeckPlaybackCharacter, ensureAudioGraphSync, preloadStandbyDeck, syncHostCommand]
  );

  const toggleSuperDj = useCallback(
    (enabled: boolean) => {
      if (!enabled) {
        resetDeckMixerNodes('A');
        resetDeckMixerNodes('B');
        const activeDeck = activeDeckRef.current;
        const otherDeck: DeckId = activeDeck === 'A' ? 'B' : 'A';
        const activeEl = deckElRef.current[activeDeck];
        const otherEl = deckElRef.current[otherDeck];
        if (!isMixingRef.current && otherEl && !otherEl.paused) {
          otherEl.pause();
        }
        if (activeEl) {
          activeEl.playbackRate = soundRef.current.speed;
          activeEl.preservesPitch = true;
        }
        const graph = audioGraphRef.current;
        if (graph && !isMixingRef.current) {
          const now = graph.ctx.currentTime;
          const activeStrip = activeDeck === 'A' ? graph.deckA : graph.deckB;
          const idleStrip = otherDeck === 'A' ? graph.deckA : graph.deckB;
          activeStrip.gain.gain.setTargetAtTime(1, now, 0.02);
          idleStrip.gain.gain.setTargetAtTime(0, now, 0.02);
          graph.reverbSend.gain.setTargetAtTime(0, now, 0.03);
          graph.pumpGain.gain.setTargetAtTime(1, now, 0.02);
          if (graph.stereoPanner) {
            graph.stereoPanner.pan.setTargetAtTime(0, now, 0.03);
          }
        }
        setSuperDj((prev) => ({
          ...prev,
          enabled: false,
          fxFilterX: 0,
          fxEchoY: 0,
          crossfader: activeDeck === 'A' ? -1 : 1,
        }));
        return;
      }

      const activeExtreme = activeDeckRef.current === 'A' ? -1 : 1;
      setSuperDj((prev) => ({
        ...prev,
        enabled: true,
        crossfader: activeExtreme,
        fxFilterX: 0,
        fxEchoY: 0,
      }));
      void preloadStandbyDeck();
    },
    [preloadStandbyDeck, resetDeckMixerNodes]
  );

  const setSuperDjMode = useCallback((mode: SuperDjMode) => {
    setSuperDj((prev) => ({ ...prev, mode }));
    setAiSuperDjInsight(
      mode === 'ai-auto'
        ? 'AI Auto · Monitoring frequency balance'
        : 'Manual Mode · Full live console active'
    );
  }, []);

  const setSuperDjLiveEdit = useCallback((mode: LiveEditMode) => {
    setSuperDj((prev) => ({
      ...prev,
      liveEdit: prev.liveEdit === mode ? 'normal' : mode,
    }));
  }, []);

  const setSuperDjAiVibe = useCallback((aiVibe: AiVibeLevel) => {
    setSuperDj((prev) => ({ ...prev, aiVibe }));
  }, []);

  const setSuperDjClubPump = useCallback((clubPump: ClubPumpLevel) => {
    setSuperDj((prev) => ({ ...prev, clubPump }));
  }, []);

  const triggerHotCue = useCallback(
    (padIndex: number) => {
      if (padIndex < 0 || padIndex > 3) return;
      const track = tracksRef.current[currentIndexRef.current];
      const key = getTrackCueKey(track);
      const el = deckElRef.current[activeDeckRef.current];
      if (!track || !key || !el || !el.src) return;

      const existing: HotCueTuple = hotCuesRef.current[key]
        ? ([...hotCuesRef.current[key]] as HotCueTuple)
        : [null, null, null, null];
      const savedSec = existing[padIndex];

      if (savedSec === null) {
        const stamp = Number(Math.max(0, el.currentTime || 0).toFixed(2));
        existing[padIndex] = stamp;
        setHotCuesByTrack((prev) => ({ ...prev, [key]: existing }));
      } else {
        const maxDur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : track.duration || savedSec;
        const targetPos = Math.max(0, Math.min(maxDur, savedSec));
        el.currentTime = targetPos;
        setCurrentTime(targetPos);
        if (roomRoleRef.current === 'host' && roomStateRef.current) {
          void sendRoomCommand({
            code: roomStateRef.current.code,
            action: 'progress',
            currentTime: Number(targetPos.toFixed(1)),
            duration: Number((maxDur || 0).toFixed(1)),
          }).catch(() => {});
        }
      }
    },
    []
  );

  const clearHotCue = useCallback((padIndex: number) => {
    if (padIndex < 0 || padIndex > 3) return;
    const track = tracksRef.current[currentIndexRef.current];
    const key = getTrackCueKey(track);
    if (!key) return;
    const existing: HotCueTuple = hotCuesRef.current[key]
      ? ([...hotCuesRef.current[key]] as HotCueTuple)
      : [null, null, null, null];
    existing[padIndex] = null;
    setHotCuesByTrack((prev) => ({ ...prev, [key]: existing }));
  }, []);

  const updateAutoDjSettings = useCallback(
    (patch: Partial<AutoDjSettings>) => {
      const nextPatch = { ...patch };
      if (typeof nextPatch.durationSec === 'number') {
        nextPatch.durationSec = Math.max(1, Math.min(30, Math.round(nextPatch.durationSec)));
      }

      if (nextPatch.enabled === false) {
        cancelActiveMix(true);
        const activeDeck = activeDeckRef.current;
        const activeEl = deckElRef.current[activeDeck];
        if (activeEl) {
          activeEl.playbackRate = soundRef.current.speed;
          activeEl.preservesPitch = true;
        }
        const graph = audioGraphRef.current;
        if (graph) {
          const now = graph.ctx.currentTime;
          graph.reverbSend.gain.setTargetAtTime(0, now, 0.03);
          graph.pumpGain.gain.setTargetAtTime(1, now, 0.02);
          if (graph.stereoPanner) {
            graph.stereoPanner.pan.setTargetAtTime(0, now, 0.03);
          }
          syncAudioGraphBranches(graph, {
            useReverb: false,
            useEcho: false,
            useEq: soundRef.current.eqEnabled,
          });
        }
        setAutoDjStatus('Auto-DJ off');
      }

      setAutoDj((prev) => ({ ...prev, ...nextPatch }));
    },
    [cancelActiveMix]
  );

  // Auto-save active session to IndexedDB (metadata + track Blobs separated so RAM stays low)
  useEffect(() => {
    if (roomRole === 'member' || tracks.length === 0) return;
    const sessionId = activeSessionId;
    if (!sessionId) return;

    const timer = window.setTimeout(() => {
      const record: SavedPlayerSession = {
        id: sessionId,
        name: activeSessionName || formatDefaultSessionName(activeDirHandleRef.current?.name),
        updatedAt: Date.now(),
        lastTrackIndex: currentIndex,
        tracks: buildSessionTrackRefs(tracks),
        directoryHandle: activeDirHandleRef.current,
        sound,
        autoDj,
      };
      void savePlayerSession(record, tracks).then((res) => {
        if (res.quotaExceeded && quotaWarnedSessionRef.current !== sessionId) {
          quotaWarnedSessionRef.current = sessionId;
          setPlayerError(
            'Browser storage is full — session metadata saved, but some songs could not be cached locally and may require re-selecting later.'
          );
        }
        return refreshSavedSessions();
      });
    }, 600);

    return () => window.clearTimeout(timer);
  }, [
    activeSessionId,
    activeSessionName,
    autoDj,
    currentIndex,
    refreshSavedSessions,
    roomRole,
    sound,
    tracks,
  ]);

  const restoreSession = useCallback(
    async (session: SavedPlayerSession): Promise<'restored' | 'needs-reselect'> => {
      setIsLoadingFiles(true);
      setPlayerError(null);
      try {
        const outcome = await restoreSavedSessionFromPointers(session);
        activeDirHandleRef.current = session.directoryHandle;
        setActiveSessionId(session.id);
        activeSessionIdRef.current = session.id;
        setActiveSessionName(session.name);
        activeSessionNameRef.current = session.name;

        // Restore EQ + Auto-DJ settings immediately
        setSound({
          ...DEFAULT_PLAYER_SOUND,
          ...outcome.sound,
          bands: {
            ...DEFAULT_PLAYER_SOUND.bands,
            ...(outcome.sound?.bands ?? {}),
          },
        });
        setAutoDj({
          ...DEFAULT_AUTO_DJ,
          ...outcome.autoDj,
        });

        if (outcome.status === 'restored') {
          setPendingRestore(null);
          tracksRef.current = outcome.restoredTracks;
          setTracks(outcome.restoredTracks);
          await loadAndPlayTrack(outcome.lastTrackIndex, false, true);
          showTempNotice(`Session restored: ${session.name}`);
          return 'restored';
        }

        // Browser does not allow direct handle permission or files were moved
        setPendingRestore({
          sessionId: session.id,
          sessionName: session.name,
          savedTracks: session.tracks,
          missingCount: outcome.missingCount,
        });
        tracksRef.current = outcome.restoredTracks;
        setTracks(outcome.restoredTracks);
        setCurrentIndex(outcome.lastTrackIndex);
        currentIndexRef.current = outcome.lastTrackIndex;
        return 'needs-reselect';
      } finally {
        setIsLoadingFiles(false);
      }
    },
    [loadAndPlayTrack, showTempNotice]
  );

  const rematchPendingSessionFiles = useCallback(
    (files: FileList | File[]) => {
      if (!pendingRestore) return;
      const { matchedTracks, matchedCount } = rematchFilesToSavedOrder(
        pendingRestore.savedTracks,
        files
      );
      if (matchedTracks.length === 0) {
        setPlayerError(
          'None of the selected files matched the saved session filenames. Try selecting the original music folder.'
        );
        return;
      }
      setPlayerError(null);
      setPendingRestore(null);
      tracksRef.current = matchedTracks;
      setTracks(matchedTracks);
      const safeIdx = Math.min(currentIndexRef.current, matchedTracks.length - 1);
      setCurrentIndex(safeIdx);
      currentIndexRef.current = safeIdx;
      void loadAndPlayTrack(safeIdx, false, true);
      showTempNotice(`Matched ${matchedCount} track(s) in exact saved order`);
    },
    [loadAndPlayTrack, pendingRestore, showTempNotice]
  );

  const handleRenameSession = useCallback(
    async (sessionId: string, nextName: string) => {
      await renameSavedSession(sessionId, nextName);
      if (activeSessionIdRef.current === sessionId && nextName.trim()) {
        setActiveSessionName(nextName.trim());
        activeSessionNameRef.current = nextName.trim();
      }
      await refreshSavedSessions();
    },
    [refreshSavedSessions]
  );

  const handleDeleteSession = useCallback(
    async (sessionId: string) => {
      await deleteSavedSession(sessionId);
      if (activeSessionIdRef.current === sessionId) {
        setActiveSessionId(null);
        activeSessionIdRef.current = null;
      }
      await refreshSavedSessions();
    },
    [refreshSavedSessions]
  );

  const handleClearAllSessions = useCallback(async () => {
    await clearAllSavedSessions();
    setActiveSessionId(null);
    activeSessionIdRef.current = null;
    await refreshSavedSessions();
  }, [refreshSavedSessions]);

  // Per-Member On-Demand WebRTC Helpers
  const closeMemberWebRtc = useCallback((notifyHost = false) => {
    if (listenTimeoutRef.current !== null) {
      window.clearTimeout(listenTimeoutRef.current);
      listenTimeoutRef.current = null;
    }
    if (memberPeerRef.current) {
      memberPeerRef.current.close();
      memberPeerRef.current = null;
    }
    if (memberAudioElRef.current) {
      memberAudioElRef.current.pause();
      memberAudioElRef.current.srcObject = null;
    }
    if (notifyHost && roomStateRef.current?.code) {
      void sendRoomSignal({
        code: roomStateRef.current.code,
        signal: {
          fromId: getOrCreateMemberId(),
          toId: 'host',
          type: 'stop-stream',
        },
      });
    }
    setListenStatus('idle');
    setListenError(null);
  }, []);

  useEffect(() => {
    if (memberAudioElRef.current) {
      memberAudioElRef.current.volume = Math.max(0, Math.min(1, listenVolume));
    }
  }, [listenVolume]);

  const handleIncomingHostSignal = useCallback(
    async (sig: WebRtcSignalMessage) => {
      const code = roomStateRef.current?.code;
      if (!code || roomRoleRef.current !== 'host') return;
      if (processedSignalIdsRef.current.has(sig.id)) return;
      processedSignalIdsRef.current.add(sig.id);

      const memberId = sig.fromId;
      if (sig.type === 'stop-stream') {
        const existing = hostPeersRef.current.get(memberId);
        if (existing) {
          existing.close();
          hostPeersRef.current.delete(memberId);
        }
        return;
      }

      if (sig.type === 'request-stream') {
        const prev = hostPeersRef.current.get(memberId);
        if (prev) {
          prev.close();
          hostPeersRef.current.delete(memberId);
        }

        try {
          await ensureAudioGraph();
          const graph = audioGraphRef.current;
          if (!graph) return;
          if (graph.ctx.state === 'suspended') {
            await graph.ctx.resume().catch(() => {});
          }

          const pc = new RTCPeerConnection({ iceServers: RTC_ICE_SERVERS });
          hostPeersRef.current.set(memberId, pc);

          for (const track of graph.streamDest.stream.getAudioTracks()) {
            pc.addTrack(track, graph.streamDest.stream);
          }

          pc.onicecandidate = (event) => {
            if (event.candidate) {
              void sendRoomSignal({
                code,
                signal: {
                  fromId: 'host',
                  toId: memberId,
                  type: 'ice',
                  candidate: event.candidate.toJSON(),
                },
              });
            }
          };

          pc.onconnectionstatechange = () => {
            if (
              pc.connectionState === 'failed' ||
              pc.connectionState === 'closed' ||
              pc.connectionState === 'disconnected'
            ) {
              pc.close();
              if (hostPeersRef.current.get(memberId) === pc) {
                hostPeersRef.current.delete(memberId);
              }
            }
          };

          const offer = await pc.createOffer({ offerToReceiveAudio: false });
          await pc.setLocalDescription(offer);
          await sendRoomSignal({
            code,
            signal: {
              fromId: 'host',
              toId: memberId,
              type: 'offer',
              sdp: pc.localDescription?.toJSON() ?? offer,
            },
          });
        } catch {
          // Ignore individual peer creation failure without disturbing Host playback
        }
        return;
      }

      const pc = hostPeersRef.current.get(memberId);
      if (!pc) return;

      if (sig.type === 'answer' && sig.sdp) {
        try {
          await pc.setRemoteDescription(new RTCSessionDescription(sig.sdp));
        } catch {
          // Ignore stale SDP answer
        }
      } else if (sig.type === 'ice' && sig.candidate) {
        try {
          await pc.addIceCandidate(new RTCIceCandidate(sig.candidate));
        } catch {
          // Ignore invalid candidate
        }
      }
    },
    [ensureAudioGraph]
  );

  const handleIncomingMemberSignal = useCallback(async (sig: WebRtcSignalMessage) => {
    const code = roomStateRef.current?.code;
    const myId = getOrCreateMemberId();
    if (!code || roomRoleRef.current !== 'member' || sig.toId !== myId) return;
    if (processedSignalIdsRef.current.has(sig.id)) return;
    processedSignalIdsRef.current.add(sig.id);

    const pc = memberPeerRef.current;
    if (!pc) return;

    if (sig.type === 'offer' && sig.sdp) {
      try {
        await pc.setRemoteDescription(new RTCSessionDescription(sig.sdp));
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        await sendRoomSignal({
          code,
          signal: {
            fromId: myId,
            toId: 'host',
            type: 'answer',
            sdp: pc.localDescription?.toJSON() ?? answer,
          },
        });
      } catch {
        setListenStatus('error');
        setListenError('Could not connect live audio stream. Your network may restrict WebRTC.');
      }
    } else if (sig.type === 'ice' && sig.candidate) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(sig.candidate));
      } catch {
        // Ignore stale candidate
      }
    }
  }, []);

  const toggleListenLive = useCallback(async () => {
    const code = roomStateRef.current?.code;
    if (roomRoleRef.current !== 'member' || !code) return;

    if (listenStatusRef.current === 'connecting' || listenStatusRef.current === 'live') {
      closeMemberWebRtc(true);
      return;
    }

    if (typeof RTCPeerConnection === 'undefined') {
      setListenStatus('error');
      setListenError('Live audio streaming is not supported in this browser.');
      return;
    }

    closeMemberWebRtc(false);
    setListenStatus('connecting');
    setListenError(null);

    const myId = getOrCreateMemberId();
    const pc = new RTCPeerConnection({ iceServers: RTC_ICE_SERVERS });
    memberPeerRef.current = pc;

    if (!memberAudioElRef.current) {
      const remoteAudio = new Audio();
      remoteAudio.autoplay = true;
      (remoteAudio as HTMLAudioElement & { playsInline: boolean }).playsInline = true;
      remoteAudio.volume = Math.max(0, Math.min(1, listenVolume));
      memberAudioElRef.current = remoteAudio;
    }

    pc.ontrack = (event) => {
      if (listenTimeoutRef.current !== null) {
        window.clearTimeout(listenTimeoutRef.current);
        listenTimeoutRef.current = null;
      }
      const stream = event.streams[0] || new MediaStream([event.track]);
      if (memberAudioElRef.current) {
        memberAudioElRef.current.srcObject = stream;
        void memberAudioElRef.current.play().catch(() => {});
      }
      setListenStatus('live');
      setListenError(null);
    };

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        void sendRoomSignal({
          code,
          signal: {
            fromId: myId,
            toId: 'host',
            type: 'ice',
            candidate: event.candidate.toJSON(),
          },
        });
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') {
        if (listenTimeoutRef.current !== null) {
          window.clearTimeout(listenTimeoutRef.current);
          listenTimeoutRef.current = null;
        }
        setListenStatus('live');
        setListenError(null);
      } else if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
        setListenStatus('error');
        setListenError(
          'Peer-to-peer audio was blocked by this network or firewall. Controls remain active.'
        );
      }
    };

    listenTimeoutRef.current = window.setTimeout(() => {
      if (listenStatusRef.current === 'connecting') {
        closeMemberWebRtc(true);
        setListenStatus('error');
        setListenError(
          'Unable to establish live audio on this network. Your Wi-Fi or server may not allow peer-to-peer audio streaming.'
        );
      }
    }, 12000);

    const sent = await sendRoomSignal({
      code,
      signal: {
        fromId: myId,
        toId: 'host',
        type: 'request-stream',
      },
    });

    if (!sent.delivered) {
      if (listenTimeoutRef.current !== null) {
        window.clearTimeout(listenTimeoutRef.current);
        listenTimeoutRef.current = null;
      }
      pc.close();
      memberPeerRef.current = null;
      setListenStatus('error');
      setListenError(
        'Live audio streaming is unavailable on the current room server or blocked by your network.'
      );
    }
  }, [closeMemberWebRtc, listenVolume]);

  // Create Host Group (defaults to 'approval' mode)
  const createHostGroup = useCallback(async (name: string, password: string) => {
    setRoomError(null);
    setIsReconnecting(false);
    consecutivePollFailuresRef.current = 0;
    const created = await createRoom({
      name,
      password,
      tracks: serializeTracks(tracksRef.current),
      controlMode: 'approval',
    });
    lastCommandSeqRef.current = created.commandSeq;
    setRoomRole('host');
    roomRoleRef.current = 'host';
    setRoomState(created);
    roomStateRef.current = created;
    return created;
  }, []);

  // Join Group as Remote Member
  const joinMemberGroup = useCallback(
    async (code: string, password: string, nickname?: string) => {
      setRoomError(null);
      setIsReconnecting(false);
      consecutivePollFailuresRef.current = 0;
      const cleanNick = nickname?.trim() || 'Member';
      const joined = await joinRoom({
        code,
        password,
        nickname: cleanNick,
        memberId: getOrCreateMemberId(),
      });
      setMemberNickname(cleanNick);
      lastCommandSeqRef.current = joined.commandSeq;
      memberProgressAnchorRef.current = {
        time: joined.currentTime || 0,
        syncedAt: Date.now(),
        trackIdx: joined.currentIndex,
      };
      setRoomRole('member');
      roomRoleRef.current = 'member';
      setRoomState(joined);
      roomStateRef.current = joined;
      return joined;
    },
    []
  );

  const leaveRoom = useCallback(() => {
    const activeCode = roomStateRef.current?.code;
    const leavingRole = roomRoleRef.current;
    closeMemberWebRtc(true);
    hostPeersRef.current.forEach((pc) => pc.close());
    hostPeersRef.current.clear();
    processedSignalIdsRef.current.clear();

    setRoomRole('none');
    roomRoleRef.current = 'none';
    setRoomState(null);
    roomStateRef.current = null;
    setRoomError(null);
    setIsReconnecting(false);
    setRequestNotice(null);
    consecutivePollFailuresRef.current = 0;
    lastCommandSeqRef.current = 0;
    memberOptimisticGuardUntilRef.current = 0;
    optimisticMemberPatchRef.current = {};

    if (activeCode) {
      void leaveRoomRemote({
        code: activeCode,
        memberId: getOrCreateMemberId(),
        role: leavingRole === 'host' ? 'host' : 'member',
      });
    }
  }, [closeMemberWebRtc]);

  // Ensure slot is freed immediately on tab close / refresh / pagehide
  useEffect(() => {
    const handlePageExit = () => {
      const code = roomStateRef.current?.code;
      if (roomRoleRef.current !== 'none' && code) {
        void leaveRoomRemote({
          code,
          memberId: getOrCreateMemberId(),
          role: roomRoleRef.current === 'host' ? 'host' : 'member',
          useBeacon: true,
        });
      }
    };

    window.addEventListener('pagehide', handlePageExit);
    window.addEventListener('beforeunload', handlePageExit);
    return () => {
      window.removeEventListener('pagehide', handlePageExit);
      window.removeEventListener('beforeunload', handlePageExit);
    };
  }, []);

  const toggleHostControlMode = useCallback(async () => {
    const state = roomStateRef.current;
    if (roomRoleRef.current !== 'host' || !state) return;
    const nextMode: RoomControlMode = state.controlMode === 'approval' ? 'direct' : 'approval';
    setRoomError(null);
    setRoomState((prev) => (prev ? { ...prev, controlMode: nextMode } : prev));
    await syncHostCommand('mode', { controlMode: nextMode });
  }, [syncHostCommand]);

  const respondToMemberRequest = useCallback(
    async (req: RoomRequest, approved: boolean) => {
      const state = roomStateRef.current;
      if (roomRoleRef.current !== 'host' || !state) return;
      setIsSyncingCommand(true);
      setRoomError(null);

      try {
        const updated = await approveRoomRequest({
          code: state.code,
          requestId: req.id,
          approved,
          action: req.action,
          index: req.index,
          repeatMode: req.repeatMode,
        });
        lastCommandSeqRef.current = Math.max(lastCommandSeqRef.current, updated.commandSeq);
        setIsReconnecting(false);
        setRoomState({
          ...updated,
          pendingRequests: updated.pendingRequests.filter((r) => r.id !== req.id),
        });

        if (approved) {
          if (req.action === 'select' && typeof req.index === 'number') {
            await loadAndPlayTrack(req.index, true, true);
          } else if (req.action === 'play') {
            if (!isPlayingRef.current) await togglePlayPause();
          } else if (req.action === 'pause') {
            if (isPlayingRef.current) await togglePlayPause();
          } else if (req.action === 'next') {
            await playNext(false);
          } else if (req.action === 'prev') {
            await playPrev();
          } else if (req.action === 'repeat') {
            if (req.repeatMode) {
              repeatModeRef.current = req.repeatMode;
              setRepeatMode(req.repeatMode);
              await syncHostCommand('repeat', { repeatMode: req.repeatMode });
            } else {
              cycleRepeatMode();
            }
          }
        }
      } catch (err) {
        if (isTransientConnectionError(err)) {
          setIsReconnecting(true);
        } else {
          setRoomError(
            err instanceof Error ? err.message : 'Unable to process member request right now.'
          );
        }
      } finally {
        setIsSyncingCommand(false);
      }
    },
    [
      cycleRepeatMode,
      isTransientConnectionError,
      loadAndPlayTrack,
      playNext,
      playPrev,
      syncHostCommand,
      togglePlayPause,
    ]
  );

  const triggerMemberAction = useCallback(
    async (
      action: RoomCommandAction,
      options?: { index?: number; trackName?: string; repeatMode?: RepeatMode }
    ) => {
      const state = roomStateRef.current;
      if (roomRoleRef.current !== 'member' || !state) return;
      setRoomError(null);

      // Play and Pause ALWAYS go directly via POST /room/command regardless of controlMode
      const isPlayPause = action === 'play' || action === 'pause';
      const executeDirect = isPlayPause || state.controlMode === 'direct';

      if (executeDirect) {
        const optimisticPatch: {
          isPlaying?: boolean;
          currentIndex?: number;
          repeatMode?: RepeatMode;
        } = {};
        if (action === 'play') optimisticPatch.isPlaying = true;
        if (action === 'pause') optimisticPatch.isPlaying = false;
        if (action === 'select' && typeof options?.index === 'number') {
          optimisticPatch.currentIndex = options.index;
          optimisticPatch.isPlaying = true;
        }
        if (action === 'next' && state.tracks.length > 0) {
          optimisticPatch.currentIndex = (state.currentIndex + 1) % state.tracks.length;
          optimisticPatch.isPlaying = true;
        }
        if (action === 'prev' && state.tracks.length > 0) {
          optimisticPatch.currentIndex =
            (state.currentIndex - 1 + state.tracks.length) % state.tracks.length;
          optimisticPatch.isPlaying = true;
        }
        if (action === 'repeat' && options?.repeatMode) {
          optimisticPatch.repeatMode = options.repeatMode;
        }

        optimisticMemberPatchRef.current = optimisticPatch;
        memberOptimisticGuardUntilRef.current = Date.now() + 2200;
        setRoomState((prev) => (prev ? { ...prev, ...optimisticPatch } : prev));
        if (!isPlayPause) {
          setIsSyncingCommand(true);
        }

        try {
          const updated = await sendRoomCommand({
            code: state.code,
            action,
            index: options?.index,
            repeatMode: options?.repeatMode,
          });
          setIsReconnecting(false);
          consecutivePollFailuresRef.current = 0;
          lastCommandSeqRef.current = Math.max(lastCommandSeqRef.current, updated.commandSeq);
          setRoomState(updated);
          if (action === 'select' || action === 'next' || action === 'prev') {
            memberProgressAnchorRef.current = {
              time: updated.currentTime || 0,
              syncedAt: Date.now(),
              trackIdx: updated.currentIndex,
            };
          }
        } catch (err) {
          if (isTransientConnectionError(err)) {
            setIsReconnecting(true);
          } else {
            setRoomError(
              err instanceof Error ? err.message : 'Could not send remote command to Host.'
            );
          }
        } finally {
          memberOptimisticGuardUntilRef.current = Date.now() + 500;
          optimisticMemberPatchRef.current = {};
          if (!isPlayPause) {
            setIsSyncingCommand(false);
          }
        }
        return;
      }

      // Approval Required mode for song/repeat changes
      setIsSyncingCommand(true);
      try {
        const updated = await sendRoomRequest({
          code: state.code,
          action,
          index: options?.index,
          trackName: options?.trackName,
          repeatMode: options?.repeatMode,
          requestedBy: memberNickname,
        });
        setIsReconnecting(false);
        setRoomState(updated);
        const label =
          options?.trackName ||
          (action === 'next'
            ? 'Next Track'
            : action === 'prev'
              ? 'Previous Track'
              : action === 'repeat'
                ? 'Repeat Mode'
                : 'Track Change');
        showTempNotice(`Request sent to Host: ${label}`);
      } catch (err) {
        if (isTransientConnectionError(err)) {
          setIsReconnecting(true);
          showTempNotice('Connection hiccup — retrying...');
        } else {
          setRoomError(err instanceof Error ? err.message : 'Could not send request to Host.');
        }
      } finally {
        setIsSyncingCommand(false);
      }
    },
    [isTransientConnectionError, memberNickname, showTempNotice]
  );

  // Non-overlapping 600ms Polling Loop for Live Sync + WebRTC Signals
  useEffect(() => {
    const code = roomState?.code;
    if (roomRole === 'none' || !code) return;

    let cancelled = false;
    let timerId: number | null = null;
    let inFlight = false;

    const scheduleNext = () => {
      if (cancelled) return;
      timerId = window.setTimeout(() => {
        void pollOnce();
      }, 600);
    };

    const pollOnce = async () => {
      if (cancelled || inFlight) return;
      inFlight = true;
      try {
        const myId = getOrCreateMemberId();
        const isHostPolling = roomRoleRef.current === 'host';
        const fresh = await getRoomState(code, isHostPolling ? undefined : myId);
        if (cancelled) return;

        consecutivePollFailuresRef.current = 0;
        setIsReconnecting(false);

        const recipientId = roomRoleRef.current === 'host' ? 'host' : myId;
        const shouldPollSignals =
          roomRoleRef.current === 'host' || listenStatusRef.current === 'connecting';

        if (fresh.signals && fresh.signals.length > 0) {
          for (const sig of fresh.signals) {
            if (roomRoleRef.current === 'host' && sig.toId === 'host') {
              void handleIncomingHostSignal(sig);
            } else if (roomRoleRef.current === 'member' && sig.toId === myId) {
              void handleIncomingMemberSignal(sig);
            }
          }
        } else if (shouldPollSignals) {
          const extraSignals = await pollRoomSignals(code, recipientId);
          for (const sig of extraSignals) {
            if (roomRoleRef.current === 'host') {
              void handleIncomingHostSignal(sig);
            } else {
              void handleIncomingMemberSignal(sig);
            }
          }
        }

        if (roomRoleRef.current === 'member') {
          const prevAnchor = memberProgressAnchorRef.current;
          const serverTime = fresh.currentTime || 0;
          const idxSwitched = fresh.currentIndex !== prevAnchor.trackIdx;
          const estimatedNow =
            prevAnchor.time +
            (roomStateRef.current?.isPlaying ? (Date.now() - prevAnchor.syncedAt) / 1000 : 0);

          if (idxSwitched || Math.abs(serverTime - estimatedNow) > 1.8 || !fresh.isPlaying) {
            memberProgressAnchorRef.current = {
              time: serverTime,
              syncedAt: Date.now(),
              trackIdx: fresh.currentIndex,
            };
          }

          if (Date.now() < memberOptimisticGuardUntilRef.current) {
            setRoomState({ ...fresh, ...optimisticMemberPatchRef.current });
          } else {
            lastCommandSeqRef.current = Math.max(lastCommandSeqRef.current, fresh.commandSeq);
            setRoomState(fresh);
          }
        } else if (roomRoleRef.current === 'host') {
          setRoomState(fresh);
          const isOwnRecentPush = Date.now() < localPushGuardUntilRef.current;
          if (!isOwnRecentPush && fresh.commandSeq > lastCommandSeqRef.current) {
            lastCommandSeqRef.current = fresh.commandSeq;

            if (fresh.repeatMode !== repeatModeRef.current) {
              repeatModeRef.current = fresh.repeatMode;
              setRepeatMode(fresh.repeatMode);
            }

            const idxChanged =
              fresh.currentIndex !== currentIndexRef.current &&
              fresh.currentIndex < tracksRef.current.length;
            const playChanged = fresh.isPlaying !== isPlayingRef.current;

            if (idxChanged) {
              await loadAndPlayTrack(fresh.currentIndex, fresh.isPlaying, false);
            } else if (playChanged) {
              if (fresh.isPlaying) {
                await loadAndPlayTrack(currentIndexRef.current, true, false);
              } else {
                const activeEl = deckElRef.current[activeDeckRef.current];
                if (activeEl) {
                  activeEl.pause();
                }
                setIsPlaying(false);
                isPlayingRef.current = false;
              }
            }
          } else {
            lastCommandSeqRef.current = Math.max(lastCommandSeqRef.current, fresh.commandSeq);
          }
        }
      } catch {
        if (!cancelled) {
          consecutivePollFailuresRef.current += 1;
          if (consecutivePollFailuresRef.current >= 3) {
            setIsReconnecting(true);
          }
        }
      } finally {
        inFlight = false;
        scheduleNext();
      }
    };

    scheduleNext();

    return () => {
      cancelled = true;
      if (timerId !== null) {
        window.clearTimeout(timerId);
      }
    };
  }, [
    handleIncomingHostSignal,
    handleIncomingMemberSignal,
    loadAndPlayTrack,
    roomRole,
    roomState?.code,
  ]);

  // Host Live Progress Heartbeat (~1.5s while playing)
  useEffect(() => {
    const code = roomState?.code;
    if (roomRole !== 'host' || !code || !isPlaying) return;

    const pushProgress = async () => {
      const el = deckElRef.current[activeDeckRef.current];
      const pos = el ? el.currentTime || 0 : 0;
      const fallbackDur = tracksRef.current[currentIndexRef.current]?.duration || 0;
      const dur =
        el && Number.isFinite(el.duration) && el.duration > 0 ? el.duration : fallbackDur;

      try {
        const updated = await sendRoomCommand({
          code,
          action: 'progress',
          currentTime: Number(Math.max(0, pos).toFixed(1)),
          duration: Number(Math.max(0, dur).toFixed(1)),
        });
        if (
          updated.isPlaying === isPlayingRef.current &&
          updated.currentIndex === currentIndexRef.current &&
          updated.repeatMode === repeatModeRef.current
        ) {
          lastCommandSeqRef.current = Math.max(lastCommandSeqRef.current, updated.commandSeq);
        }
      } catch {
        // Silent heartbeat
      }
    };

    void pushProgress();
    const id = window.setInterval(() => {
      void pushProgress();
    }, 1500);

    return () => {
      window.clearInterval(id);
    };
  }, [roomRole, roomState?.code, isPlaying]);

  // Smooth local 250ms tick for Member progress bar display between 600ms server polls
  useEffect(() => {
    if (roomRole !== 'member' || !roomState?.isPlaying) return;
    const id = window.setInterval(() => {
      setMemberTimeTick((n) => (n + 1) % 10000);
    }, 250);
    return () => window.clearInterval(id);
  }, [roomRole, roomState?.isPlaying]);

  const stopAndDismissPlayer = useCallback(() => {
    cancelActiveMix();
    for (const id of ['A', 'B'] as const) {
      const el = deckElRef.current[id];
      if (el) {
        el.pause();
        el.src = '';
      }
      if (deckObjectUrlRef.current[id]) {
        URL.revokeObjectURL(deckObjectUrlRef.current[id]!);
        deckObjectUrlRef.current[id] = null;
      }
      deckTrackIdRef.current[id] = null;
    }
    setIsPlaying(false);
    isPlayingRef.current = false;
    setCurrentTime(0);
    setDuration(0);
    setTracks([]);
    tracksRef.current = [];
    setCurrentIndex(0);
    currentIndexRef.current = 0;
    setActiveSessionId(null);
    activeSessionIdRef.current = null;
    setPendingRestore(null);
    leaveRoom();
  }, [cancelActiveMix, leaveRoom]);

  const memberDuration =
    roomRole === 'member' && roomState
      ? roomState.duration || roomState.tracks[roomState.currentIndex]?.duration || 0
      : 0;
  const rawMemberCurrentTime =
    roomRole === 'member' && roomState
      ? (() => {
          void memberTimeTick;
          const anchor = memberProgressAnchorRef.current;
          if (!roomState.isPlaying) {
            return roomState.currentTime ?? anchor.time;
          }
          const elapsedSinceSync = Math.max(0, (Date.now() - anchor.syncedAt) / 1000);
          return anchor.time + elapsedSinceSync;
        })()
      : 0;
  const memberCurrentTime =
    memberDuration > 0
      ? Math.max(0, Math.min(memberDuration, rawMemberCurrentTime))
      : Math.max(0, rawMemberCurrentTime);

  const activeTrackKey = getTrackCueKey(tracks[currentIndex]);
  const activeHotCues: HotCueTuple = activeTrackKey
    ? hotCuesByTrack[activeTrackKey] ?? [null, null, null, null]
    : [null, null, null, null];

  return {
    tracks,
    currentIndex,
    currentTrack: tracks[currentIndex] ?? null,
    isPlaying,
    currentTime: roomRole === 'member' ? memberCurrentTime : currentTime,
    duration: roomRole === 'member' ? memberDuration : duration || tracks[currentIndex]?.duration || 0,
    repeatMode,
    sound,
    applySoundPreset,
    updateEqBand,
    updateSoundSettings,
    resetSoundSettings,
    // Auto-DJ & Super DJ
    autoDj,
    autoDjStatus,
    isMixing,
    superDj,
    activeHotCues,
    aiSuperDjInsight,
    activeDeckId: activeDeckRef.current,
    updateAutoDjSettings,
    mixNextNow,
    selectTrackFromQueue,
    toggleSuperDj,
    setSuperDjMode,
    setSuperDjCrossfader,
    setSuperDjLiveEdit,
    setSuperDjAiVibe,
    setSuperDjClubPump,
    triggerHotCue,
    clearHotCue,
    setSuperDjFx,
    resetSuperDjFx,
    // Player Settings
    autoNext,
    setAutoNext,
    screenStayAwake,
    setScreenStayAwake,
    // Files & Transport
    playerError,
    isLoadingFiles,
    addAudioFiles,
    pickAudioFilesNative,
    pickAudioFolder,
    loadAndPlayTrack,
    togglePlayPause,
    playNext,
    playPrev,
    seekTo,
    cycleRepeatMode,
    removeTrackAt,
    moveTrack,
    // Session History (IndexedDB)
    savedSessions,
    activeSessionId,
    activeSessionName,
    pendingRestore,
    refreshSavedSessions,
    restoreSession,
    renameSession: handleRenameSession,
    deleteSession: handleDeleteSession,
    clearAllSessions: handleClearAllSessions,
    rematchPendingSessionFiles,
    dismissPendingRestore: () => setPendingRestore(null),
    // Group Remote
    roomRole,
    roomState,
    memberNickname,
    roomError,
    setRoomError,
    isReconnecting,
    requestNotice,
    isSyncingCommand,
    createHostGroup,
    joinMemberGroup,
    leaveRoom,
    toggleHostControlMode,
    respondToMemberRequest,
    triggerMemberAction,
    // Member Listen Live (WebRTC)
    listenStatus,
    listenError,
    listenVolume,
    setListenVolume,
    toggleListenLive,
    stopAndDismissPlayer,
  };
}
