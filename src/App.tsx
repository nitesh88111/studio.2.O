import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  decodeAudioFile,
  getAudioContext,
} from './audio/audioEngine';
import { importAudioFromLink } from './audio/linkImport';
import { ContactSection } from './components/ContactSection';
import { CutterSection } from './components/CutterSection';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ExportModal } from './components/ExportModal';
import { GlobalWorkspaceHeader } from './components/GlobalWorkspaceHeader';
import { HomeSection } from './components/HomeSection';
import { IntroOverlay } from './components/IntroOverlay';
import { JoinerSection, makeMainJoinClip } from './components/JoinerSection';
import { MoreSection } from './components/MoreSection';
import { OverlaySection } from './components/OverlaySection';
import RemoteController from './components/RemoteController';
import { TopNav } from './components/TopNav';
import { BRAND_CONFIG } from './config/brand';
import type {
  CutterParams,
  HistoryEntry,
  JoinerClip,
  MoreParams,
  OverlayState,
  ProjectSnapshot,
  TimeSelection,
  ToolSection,
} from './types/audio';

const SECTION_ORDER: ToolSection[] = ['home', 'cutter', 'joiner', 'overlay', 'more'];

const DEFAULT_CUTTER_PARAMS: CutterParams = {
  fadeInDur: 1.5,
  fadeOutDur: 1.5,
};

function createDefaultMoreParams(): MoreParams {
  return {
    automationPoints: [
      { id: 'start', time: 0, gain: 1 },
      { id: 'mid', time: 0.5, gain: 1 },
      { id: 'end', time: 1, gain: 1 },
    ],
    eqBands: [
      { frequency: 60, label: '60 Hz', type: 'lowshelf', gain: 0 },
      { frequency: 230, label: '230 Hz', type: 'peaking', gain: 0 },
      { frequency: 910, label: '910 Hz', type: 'peaking', gain: 0 },
      { frequency: 3600, label: '3.6 kHz', type: 'peaking', gain: 0 },
      { frequency: 14000, label: '14 kHz', type: 'highshelf', gain: 0 },
    ],
    loopCount: 2,
    speed: 1,
    pitchSemitones: 0,
    fadeSec: 2.0,
    compThreshold: -18,
    compRatio: 4,
    silenceDb: -42,
  };
}

const DEFAULT_OVERLAY_STATE: OverlayState = {
  mainVolume: 1,
  overlays: [],
};

function cloneSnapshot(s: ProjectSnapshot): ProjectSnapshot {
  return {
    buffer: s.buffer,
    selection: s.selection ? { ...s.selection } : null,
    cutterParams: { ...s.cutterParams },
    moreParams: {
      ...s.moreParams,
      automationPoints: s.
