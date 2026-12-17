export type ToolSection = 'home' | 'cutter' | 'joiner' | 'overlay' | 'more';

export type MoreTab = 'automation' | 'eq' | 'region' | 'mastering';

export type ExportFormat = 'wav' | 'mp3';

export interface TimeSelection {
  start: number;
  end: number;
}

export interface JoinerClip {
  id: string;
  name: string;
  buffer: AudioBuffer;
  trimStart: number;
  trimEnd: number;
  volume: number; // 0 to 1.5
  crossfadeSec: number; // 0 to 5
}

export interface OverlayTrack {
  id: string;
  name: string;
  buffer: AudioBuffer;
  startOffsetSec: number;
  trimStart: number;
  trimEnd: number;
  volume: number; // 0 to 1.5
}

export interface AutomationPoint {
  id: string;
  time: number; // normalized 0..1 of track duration
  gain: number; // 0..1.5
}

export interface EqBand {
  frequency: number;
  label: string;
  type: BiquadFilterType;
  gain: number; // -12 to +12 dB
}

export interface CutterParams {
  fadeInDur: number;
  fadeOutDur: number;
}

export interface MoreParams {
  automationPoints: AutomationPoint[];
  eqBands: EqBand[];
  loopCount: number;
  speed: number;
  pitchSemitones: number;
  fadeSec: number;
  compThreshold: number;
  compRatio: number;
  silenceDb: number;
}

export interface OverlayState {
  mainVolume: number;
  overlays: OverlayTrack[];
}

export interface ProjectSnapshot {
  buffer: AudioBuffer;
  selection: TimeSelection | null;
  cutterParams: CutterParams;
  moreParams: MoreParams;
  joinerClips: JoinerClip[];
  overlayState: OverlayState;
}

export interface HistoryEntry {
  id: string;
  label: string;
  snapshot: ProjectSnapshot;
}

export type RepeatMode = 'off' | 'one' | 'all';

export type RoomControlMode = 'approval' | 'direct';

export type RoomCommandAction =
  | 'play'
  | 'pause'
  | 'prev'
  | 'next'
  | 'select'
  | 'repeat'
  | 'tracks'
  | 'mode'
  | 'progress';

export interface PlayerTrack {
  id: string;
  name: string;
  duration: number;
  file?: File;
  handle?: FileSystemFileHandle;
}

export type SoundPresetId =
  | 'flat'
  | 'deep-bass'
  | 'stage-live'
  | 'vocal-clear'
  | 'club'
  | 'custom';

export interface PlayerSoundSettings {
  preset: SoundPresetId;
  bassDb: number; // 0 to +15 dB (100 Hz lowshelf)
  midDb: number; // -8 to +10 dB (1000 Hz peaking)
  trebleDb: number; // -8 to +12 dB (4500 Hz highshelf)
  speed: number; // 0.5 to 2.0 (preservesPitch = true)
  volume: number; // 0 to 1
  shuffle: boolean;
}

export interface SerializedRoomTrack {
  id: string;
  name: string;
  duration: number;
}

export interface RoomRequest {
  id: string;
  action: RoomCommandAction;
  index?: number;
  trackName?: string;
  repeatMode?: RepeatMode;
  requestedBy: string;
  createdAt?: number;
}

export interface RoomSummary {
  code: string;
  name: string;
  members: number;
  maxMembers: number;
}

export interface RoomState {
  code: string;
  name: string;
  tracks: SerializedRoomTrack[];
  currentIndex: number;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  repeatMode: RepeatMode;
  members: number;
  maxMembers: number;
  commandSeq: number;
  controlMode: RoomControlMode;
  pendingRequests: RoomRequest[];
}

