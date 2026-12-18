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
  fileName?: string;
  relativePath?: string;
  duration: number;
  file?: File;
  handle?: FileSystemFileHandle;
  storedSessionId?: string;
}

export type SoundPresetId =
  | 'flat'
  | 'deep-bass'
  | 'club'
  | 'vocal-clear'
  | 'stage-live'
  | 'soft'
  | 'custom';

export interface GraphicEqBands {
  subBass60: number; // 60 Hz (-12 to +15 dB)
  bass150: number; // 150 Hz (-12 to +15 dB)
  vocals1k: number; // 1 kHz (-12 to +12 dB)
  presence4k: number; // 4 kHz (-12 to +12 dB)
  treble10k: number; // 10 kHz (-12 to +12 dB)
}

export interface PlayerSoundSettings {
  eqEnabled: boolean;
  preset: SoundPresetId;
  bands: GraphicEqBands;
  bassPunchDb: number; // 0 to +10 dB
  speed: number; // 0.5 to 2.0 (preservesPitch = true)
  volume: number; // 0 to 1
  shuffle: boolean;
}

export type AutoDjStyle = 'bass-swap' | 'echo-wash' | 'filter-sweep' | 'crossfade';
export type AutoDjDurationSec = number;

export type SuperDjMode = 'ai-auto' | 'manual';
export type LiveEditMode = 'normal' | 'slowed-reverb' | 'nightcore' | '8d-spin' | 'stage-hall';
export type AiVibeLevel = 'chill' | 'smooth' | 'hype' | 'max';
export type ClubPumpLevel = 'off' | 'soft' | 'club' | 'heavy';

export interface SuperDjState {
  enabled: boolean;
  mode: SuperDjMode;
  crossfader: number; // -1 (Deck A) to 0 (Center) to +1 (Deck B)
  fxFilterX: number; // -1 (Low-pass) to 0 (Neutral) to +1 (High-pass)
  fxEchoY: number; // 0 (Dry) to 1 (Wet Echo)
  liveEdit: LiveEditMode;
  aiVibe: AiVibeLevel;
  clubPump: ClubPumpLevel;
}

export interface AutoDjSettings {
  enabled: boolean;
  style: AutoDjStyle;
  durationSec: number;
  tempoMatch: boolean;
}

export interface TrackCueAnalysis {
  trimStartSec: number;
  trimEndSec: number;
  rmsLinear: number;
  estimatedBpm: number | null;
  bassRatio?: number;
  highRatio?: number;
  analyzedAt: number;
}

export type ListenLiveStatus = 'idle' | 'connecting' | 'live' | 'error';

export interface WebRtcSignalMessage {
  id: string;
  fromId: string;
  toId: string;
  type: 'request-stream' | 'stop-stream' | 'offer' | 'answer' | 'ice';
  sdp?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit;
  createdAt: number;
}

export interface SavedSessionTrackRef {
  id: string;
  name: string;
  fileName: string;
  relativePath?: string;
  duration: number;
  handle?: FileSystemFileHandle;
}

export interface SavedPlayerSession {
  id: string;
  name: string;
  updatedAt: number;
  lastTrackIndex: number;
  tracks: SavedSessionTrackRef[];
  directoryHandle?: FileSystemDirectoryHandle;
  sound: PlayerSoundSettings;
  autoDj: AutoDjSettings;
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
  signals?: WebRtcSignalMessage[];
}
