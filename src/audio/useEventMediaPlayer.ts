import { useCallback, useEffect, useRef, useState } from 'react';
import { getAudioContext } from './audioEngine';
import {
  approveRoomRequest,
  createRoom,
  getOrCreateMemberId,
  getRoomState,
  joinRoom,
  leaveRoomRemote,
  sendRoomCommand,
  sendRoomRequest,
} from '../services/roomApi';
import type {
  PlayerSoundSettings,
  PlayerTrack,
  RepeatMode,
  RoomCommandAction,
  RoomControlMode,
  RoomRequest,
  RoomState,
  SerializedRoomTrack,
  SoundPresetId,
} from '../types/audio';

const AUDIO_EXT_REGEX = /\.(mp3|wav|m4a|aac|ogg|flac|webm|opus)$/i;
const MAX_FOLDER_FILES = 500;

export const SOUND_PRESETS: Record<
  Exclude<SoundPresetId, 'custom'>,
  { label: string; bassDb: number; midDb: number; trebleDb: number }
> = {
  flat: { label: 'Flat', bassDb: 0, midDb: 0, trebleDb: 0 },
  'deep-bass': { label: 'Deep Bass', bassDb: 11, midDb: -1, trebleDb: 2 },
  'stage-live': { label: 'Stage Live', bassDb: 5, midDb: 3, trebleDb: 5 },
  'vocal-clear': { label: 'Vocal Clear', bassDb: 0, midDb: 6, trebleDb: 4 },
  club: { label: 'Club', bassDb: 13, midDb: -2, trebleDb: 7 },
};

export const DEFAULT_PLAYER_SOUND: PlayerSoundSettings = {
  preset: 'flat',
  bassDb: 0,
  midDb: 0,
  trebleDb: 0,
  speed: 1,
  volume: 0.9,
  shuffle: false,
};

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
  results: { name: string; handle: FileSystemFileHandle }[],
  depth = 0
): Promise<void> {
  if (results.length >= MAX_FOLDER_FILES || depth > 4) return;
  const iterable = dirHandle as unknown as {
    values: () => AsyncIterable<FileSystemHandle>;
  };
  for await (const entry of iterable.values()) {
    if (results.length >= MAX_FOLDER_FILES) break;
    if (entry.kind === 'file') {
      if (isAudioFileCandidate(entry.name)) {
        results.push({
          name: entry.name,
          handle: entry as FileSystemFileHandle,
        });
      }
    } else if (entry.kind === 'directory') {
      await collectDirectoryHandles(
        entry as FileSystemDirectoryHandle,
        results,
        depth + 1
      );
    }
  }
}

export type RoomRole = 'none' | 'host' | 'member';

export function useEventMediaPlayer() {
  const [tracks, setTracks] = useState<PlayerTrack[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [repeatMode, setRepeatMode] = useState<RepeatMode>('off');
  const [sound, setSound] = useState<PlayerSoundSettings>(DEFAULT_PLAYER_SOUND);
  const [playerError, setPlayerError] = useState<string | null>(null);
  const [isLoadingFiles, setIsLoadingFiles] = useState(false);

  // Group Remote State
  const [roomRole, setRoomRole] = useState<RoomRole>('none');
  const [roomState, setRoomState] = useState<RoomState | null>(null);
  const [memberNickname, setMemberNickname] = useState('Member');
  const [roomError, setRoomError] = useState<string | null>(null);
  const [isReconnecting, setIsReconnecting] = useState(false);
  const [requestNotice, setRequestNotice] = useState<string | null>(null);
  const [isSyncingCommand, setIsSyncingCommand] = useState(false);
  const [memberTimeTick, setMemberTimeTick] = useState(0);

  // Persistent Audio Element + Web Audio 3-Band EQ & Compressor Graph
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const activeObjectUrlRef = useRef<string | null>(null);
  const loadedTrackIdRef = useRef<string | null>(null);
  const audioGraphRef = useRef<{
    ctx: AudioContext;
    source: MediaElementAudioSourceNode;
    bass: BiquadFilterNode;
    mid: BiquadFilterNode;
    treble: BiquadFilterNode;
    compressor: DynamicsCompressorNode;
    gain: GainNode;
  } | null>(null);

  // Live Refs for async handlers & 600ms polling loop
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
  const playNextRef = useRef<(fromEnded?: boolean) => Promise<void>>(async () => {});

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

  const ensureAudioElement = useCallback(() => {
    if (!audioElRef.current) {
      const el = new Audio();
      el.preload = 'auto';
      el.preservesPitch = true;
      (el as unknown as { mozPreservesPitch?: boolean }).mozPreservesPitch = true;
      (el as unknown as { webkitPreservesPitch?: boolean }).webkitPreservesPitch = true;

      el.addEventListener('timeupdate', () => {
        setCurrentTime(el.currentTime || 0);
      });
      el.addEventListener('loadedmetadata', () => {
        const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0;
        setDuration(dur);
        const curIdx = currentIndexRef.current;
        const curTrack = tracksRef.current[curIdx];
        if (curTrack && dur > 0 && Math.abs((curTrack.duration || 0) - dur) > 0.5) {
          setTracks((prev) =>
            prev.map((t, idx) => (idx === curIdx ? { ...t, duration: dur } : t))
          );
        }
      });
      el.addEventListener('ended', () => {
        void playNextRef.current(true);
      });
      el.addEventListener('play', () => {
        setIsPlaying(true);
        isPlayingRef.current = true;
        const graph = audioGraphRef.current;
        if (graph && graph.ctx.state === 'suspended') {
          void graph.ctx.resume().catch(() => {});
        }
      });
      el.addEventListener('pause', () => {
        setIsPlaying(false);
        isPlayingRef.current = false;
      });
      el.addEventListener('error', () => {
        setPlayerError('Unable to play this audio file format in this browser.');
        setIsPlaying(false);
        isPlayingRef.current = false;
      });

      audioElRef.current = el;
    }
    return audioElRef.current;
  }, []);

  // Build Web Audio EQ & Stage Compressor pipeline lazily on user interaction
  const ensureAudioGraph = useCallback(async () => {
    const el = ensureAudioElement();
    if (!audioGraphRef.current) {
      try {
        const ctx = getAudioContext();
        const source = ctx.createMediaElementSource(el);

        // 1. Bass Boost: lowshelf at 100 Hz (0 to +15 dB)
        const bass = ctx.createBiquadFilter();
        bass.type = 'lowshelf';
        bass.frequency.value = 100;
        bass.gain.value = soundRef.current.bassDb;

        // 2. Mid / Clarity: peaking at 1000 Hz (-8 to +10 dB)
        const mid = ctx.createBiquadFilter();
        mid.type = 'peaking';
        mid.frequency.value = 1000;
        mid.Q.value = 1.0;
        mid.gain.value = soundRef.current.midDb;

        // 3. Treble: highshelf at 4500 Hz (-8 to +12 dB)
        const treble = ctx.createBiquadFilter();
        treble.type = 'highshelf';
        treble.frequency.value = 4500;
        treble.gain.value = soundRef.current.trebleDb;

        // 4. Stereo / Stage Compressor to prevent clipping distortion
        const compressor = ctx.createDynamicsCompressor();
        compressor.threshold.value = -12;
        compressor.knee.value = 14;
        compressor.ratio.value = 4;
        compressor.attack.value = 0.003;
        compressor.release.value = 0.2;

        // 5. Master Gain
        const gain = ctx.createGain();
        gain.gain.value = soundRef.current.volume;

        source.connect(bass);
        bass.connect(mid);
        mid.connect(treble);
        treble.connect(compressor);
        compressor.connect(gain);
        gain.connect(ctx.destination);

        // Keep HTMLAudioElement at unity gain so Master Gain controls output cleanly
        el.volume = 1;

        audioGraphRef.current = { ctx, source, bass, mid, treble, compressor, gain };
      } catch {
        el.volume = Math.max(0, Math.min(1, soundRef.current.volume));
      }
    }

    const graph = audioGraphRef.current;
    if (graph && graph.ctx.state === 'suspended') {
      try {
        await graph.ctx.resume();
      } catch {
        // ignore if suspended outside gesture
      }
    }
    return el;
  }, [ensureAudioElement]);

  // Real-time EQ, Speed (pitch-preserved), and Volume parameter synchronization
  useEffect(() => {
    const el = audioElRef.current;
    if (el) {
      el.playbackRate = sound.speed;
      el.preservesPitch = true;
      (el as unknown as { mozPreservesPitch?: boolean }).mozPreservesPitch = true;
      (el as unknown as { webkitPreservesPitch?: boolean }).webkitPreservesPitch = true;
    }

    const graph = audioGraphRef.current;
    if (graph) {
      if (graph.ctx.state === 'suspended' && isPlayingRef.current) {
        void graph.ctx.resume().catch(() => {});
      }
      const now = graph.ctx.currentTime;
      graph.bass.gain.cancelScheduledValues(now);
      graph.bass.gain.setTargetAtTime(sound.bassDb, now, 0.015);

      graph.mid.gain.cancelScheduledValues(now);
      graph.mid.gain.setTargetAtTime(sound.midDb, now, 0.015);

      graph.treble.gain.cancelScheduledValues(now);
      graph.treble.gain.setTargetAtTime(sound.trebleDb, now, 0.015);

      graph.gain.gain.cancelScheduledValues(now);
      graph.gain.gain.setTargetAtTime(sound.volume, now, 0.015);
    } else if (el) {
      el.volume = Math.max(0, Math.min(1, sound.volume));
    }
  }, [sound]);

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

      // Optimistic Host room state update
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

  const loadAndPlayTrack = useCallback(
    async (index: number, shouldPlay: boolean, syncToRoom = true) => {
      const list = tracksRef.current;
      if (list.length === 0) return;

      const safeIdx = Math.max(0, Math.min(list.length - 1, index));
      const target = list[safeIdx];
      setPlayerError(null);
      setCurrentIndex(safeIdx);
      currentIndexRef.current = safeIdx;

      const el = await ensureAudioGraph();

      if (loadedTrackIdRef.current !== target.id || !el.src) {
        let file = target.file;
        if (!file && target.handle) {
          try {
            file = await target.handle.getFile();
          } catch {
            setPlayerError(`Could not read "${target.name}". Please re-select the folder.`);
            setIsPlaying(false);
            return;
          }
        }
        if (!file) {
          setPlayerError(`Audio source missing for "${target.name}".`);
          setIsPlaying(false);
          return;
        }

        if (activeObjectUrlRef.current) {
          URL.revokeObjectURL(activeObjectUrlRef.current);
          activeObjectUrlRef.current = null;
        }

        const nextUrl = URL.createObjectURL(file);
        activeObjectUrlRef.current = nextUrl;
        loadedTrackIdRef.current = target.id;
        el.src = nextUrl;
        el.currentTime = 0;
        setCurrentTime(0);
        setDuration(target.duration || 0);
      }

      el.playbackRate = soundRef.current.speed;
      el.preservesPitch = true;

      if (shouldPlay) {
        try {
          if (audioGraphRef.current && audioGraphRef.current.ctx.state === 'suspended') {
            await audioGraphRef.current.ctx.resume();
          }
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

      if (syncToRoom && roomRoleRef.current === 'host') {
        void syncHostCommand(shouldPlay ? 'select' : 'pause', { index: safeIdx });
        if (shouldPlay) {
          void syncHostCommand('play', { index: safeIdx });
        }
      }
    },
    [ensureAudioGraph, syncHostCommand]
  );

  const playNext = useCallback(
    async (fromEnded = false) => {
      const list = tracksRef.current;
      if (list.length === 0) return;

      const rep = repeatModeRef.current;
      const curIdx = currentIndexRef.current;

      if (fromEnded && rep === 'one') {
        const el = audioElRef.current;
        if (el) {
          el.currentTime = 0;
          await loadAndPlayTrack(curIdx, true, true);
        }
        return;
      }

      let nextIdx = curIdx + 1;
      if (soundRef.current.shuffle && list.length > 1) {
        let candidate = curIdx;
        while (candidate === curIdx) {
          candidate = Math.floor(Math.random() * list.length);
        }
        nextIdx = candidate;
      } else if (nextIdx >= list.length) {
        if (rep === 'all') {
          nextIdx = 0;
        } else {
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
      }

      await loadAndPlayTrack(nextIdx, true, true);
    },
    [loadAndPlayTrack, syncHostCommand]
  );

  playNextRef.current = playNext;

  const playPrev = useCallback(async () => {
    const list = tracksRef.current;
    if (list.length === 0) return;

    const el = audioElRef.current;
    if (el && el.currentTime > 3) {
      el.currentTime = 0;
      setCurrentTime(0);
      return;
    }

    const curIdx = currentIndexRef.current;
    let prevIdx = curIdx - 1;
    if (prevIdx < 0) {
      prevIdx = repeatModeRef.current === 'all' ? list.length - 1 : 0;
    }
    await loadAndPlayTrack(prevIdx, true, true);
  }, [loadAndPlayTrack]);

  // Clean up object URL & timers on full unmount
  useEffect(() => {
    return () => {
      if (audioElRef.current) {
        audioElRef.current.pause();
        audioElRef.current.src = '';
      }
      if (activeObjectUrlRef.current) {
        URL.revokeObjectURL(activeObjectUrlRef.current);
        activeObjectUrlRef.current = null;
      }
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  const probeDurationsInBackground = useCallback((addedTracks: PlayerTrack[]) => {
    const runId = ++probeRunIdRef.current;
    void (async () => {
      for (const trk of addedTracks) {
        if (probeRunIdRef.current !== runId) return;
        const dur = await probeAudioDuration(trk);
        if (probeRunIdRef.current !== runId) return;
        if (dur > 0) {
          setTracks((prev) =>
            prev.map((item) => (item.id === trk.id ? { ...item, duration: dur } : item))
          );
        }
      }
      if (roomRoleRef.current === 'host' && roomStateRef.current) {
        void sendRoomCommand({
          code: roomStateRef.current.code,
          action: 'tracks',
          tracks: serializeTracks(tracksRef.current),
        }).catch(() => {});
      }
    })();
  }, []);

  const ingestNewTracks = useCallback(
    (newItems: PlayerTrack[], autoStartIfEmpty = false) => {
      if (newItems.length === 0) {
        setPlayerError('No supported audio files found in that selection.');
        return false;
      }
      setPlayerError(null);
      const wasEmpty = tracksRef.current.length === 0;
      const merged = [...tracksRef.current, ...newItems];
      tracksRef.current = merged;
      setTracks(merged);

      if (wasEmpty) {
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
      const mapped: PlayerTrack[] = arr.map((file, idx) => ({
        id: `trk-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
        name: file.name.replace(/\.[^.]+$/, '') || file.name,
        duration: 0,
        file,
      }));
      return ingestNewTracks(mapped, tracksRef.current.length === 0);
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
        const entries: { name: string; handle: FileSystemFileHandle }[] = [];
        await collectDirectoryHandles(dirHandle, entries);
        entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));

        const mapped: PlayerTrack[] = entries.map((entry, idx) => ({
          id: `trk-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
          name: entry.name.replace(/\.[^.]+$/, '') || entry.name,
          duration: 0,
          handle: entry.handle,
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

  const togglePlayPause = useCallback(async () => {
    const list = tracksRef.current;
    if (list.length === 0) return;

    const el = await ensureAudioGraph();
    if (isPlayingRef.current) {
      el.pause();
      setIsPlaying(false);
      isPlayingRef.current = false;
      if (roomRoleRef.current === 'host') {
        void syncHostCommand('pause', { index: currentIndexRef.current });
      }
      return;
    }

    if (!el.src || loadedTrackIdRef.current !== list[currentIndexRef.current]?.id) {
      await loadAndPlayTrack(currentIndexRef.current, true, true);
    } else {
      try {
        if (audioGraphRef.current && audioGraphRef.current.ctx.state === 'suspended') {
          await audioGraphRef.current.ctx.resume();
        }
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
  }, [ensureAudioGraph, loadAndPlayTrack, syncHostCommand]);

  const seekTo = useCallback(
    (timeSec: number) => {
      const el = audioElRef.current;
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
        if (audioElRef.current) {
          audioElRef.current.pause();
          audioElRef.current.src = '';
        }
        loadedTrackIdRef.current = null;
        setIsPlaying(false);
        setCurrentTime(0);
        setDuration(0);
        setCurrentIndex(0);
        currentIndexRef.current = 0;
        nextIndexForRoom = 0;
      } else if (idx === currentIndexRef.current) {
        const nextPlayIdx = Math.min(idx, next.length - 1);
        loadedTrackIdRef.current = null;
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
    [loadAndPlayTrack, syncHostCommand]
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

  const applySoundPreset = useCallback((presetId: Exclude<SoundPresetId, 'custom'>) => {
    const p = SOUND_PRESETS[presetId];
    setSound((prev) => ({
      ...prev,
      preset: presetId,
      bassDb: p.bassDb,
      midDb: p.midDb,
      trebleDb: p.trebleDb,
    }));
  }, []);

  const updateSoundSettings = useCallback((patch: Partial<PlayerSoundSettings>) => {
    setSound((prev) => {
      const next = { ...prev, ...patch };
      const eqTouched =
        patch.bassDb !== undefined ||
        patch.midDb !== undefined ||
        patch.trebleDb !== undefined;
      if (eqTouched && patch.preset === undefined) {
        next.preset = 'custom';
      }
      return next;
    });
  }, []);

  const resetSoundSettings = useCallback(() => {
    setSound((prev) => ({
      ...DEFAULT_PLAYER_SOUND,
      shuffle: prev.shuffle,
    }));
  }, []);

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
      void leaveRoomRemote({ code: activeCode, memberId: getOrCreateMemberId() });
    }
  }, []);

  // Ensure slot is freed immediately on tab close / refresh / pagehide
  useEffect(() => {
    const handlePageExit = () => {
      const code = roomStateRef.current?.code;
      if (roomRoleRef.current !== 'none' && code) {
        void leaveRoomRemote({
          code,
          memberId: getOrCreateMemberId(),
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

        // Instant optimistic UI update (zero 3s delay on Play/Pause)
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

      // Approval Required mode for song/repeat changes: select, next, prev, repeat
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
          setRoomError(
            err instanceof Error ? err.message : 'Could not send request to Host.'
          );
        }
      } finally {
        setIsSyncingCommand(false);
      }
    },
    [isTransientConnectionError, memberNickname, showTempNotice]
  );

  // Non-overlapping 600ms Polling Loop for Live Sync (Host + Member)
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
        const fresh = await getRoomState(code, getOrCreateMemberId());
        if (cancelled) return;

        consecutivePollFailuresRef.current = 0;
        setIsReconnecting(false);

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
              } else if (audioElRef.current) {
                audioElRef.current.pause();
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
  }, [roomRole, roomState?.code, loadAndPlayTrack]);

  // Host Live Progress Heartbeat (~1.5s while playing)
  useEffect(() => {
    const code = roomState?.code;
    if (roomRole !== 'host' || !code || !isPlaying) return;

    const pushProgress = async () => {
      const el = audioElRef.current;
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
        // Silent heartbeat failure; next tick or poll handles state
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
    if (audioElRef.current) {
      audioElRef.current.pause();
      audioElRef.current.src = '';
    }
    if (activeObjectUrlRef.current) {
      URL.revokeObjectURL(activeObjectUrlRef.current);
      activeObjectUrlRef.current = null;
    }
    loadedTrackIdRef.current = null;
    setIsPlaying(false);
    isPlayingRef.current = false;
    setCurrentTime(0);
    setDuration(0);
    setTracks([]);
    tracksRef.current = [];
    setCurrentIndex(0);
    currentIndexRef.current = 0;
    leaveRoom();
  }, [leaveRoom]);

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
    updateSoundSettings,
    resetSoundSettings,
    playerError,
    isLoadingFiles,
    addAudioFiles,
    pickAudioFolder,
    loadAndPlayTrack,
    togglePlayPause,
    playNext,
    playPrev,
    seekTo,
    cycleRepeatMode,
    removeTrackAt,
    moveTrack,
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
    stopAndDismissPlayer,
  };
}
