import React, { useEffect, useRef, useState } from 'react';

const BACKEND_URL = 'https://studio-audio-backend.onrender.com';

interface LocalTrack {
  name: string;
  url: string;
}

interface RoomState {
  code: string;
  tracks: string[];
  currentIndex: number;
  isPlaying: boolean;
  members: number;
  commandSeq: number;
}

export default function RemoteController() {
  const [mode, setMode] = useState<'choose' | 'host' | 'member'>('choose');
  const [tracks, setTracks] = useState<LocalTrack[]>([]);
  const [roomCode, setRoomCode] = useState('');
  const [joinInput, setJoinInput] = useState('');
  const [roomState, setRoomState] = useState<RoomState | null>(null);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const lastSeqRef = useRef<number>(0);

  // Clean up object URLs on unmount
  useEffect(() => {
    return () => {
      tracks.forEach((t) => URL.revokeObjectURL(t.url));
    };
  }, [tracks]);

  // Poll room state every 1 second
