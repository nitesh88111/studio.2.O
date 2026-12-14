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

  useEffect(() => {
    return () => {
      tracks.forEach((t) => URL.revokeObjectURL(t.url));
    };
  }, [tracks]);

  useEffect(() => {
    if (!roomCode) return;

    const timer = setInterval(async () => {
      try {
        const res = await fetch(`${BACKEND_URL}/room/state?code=${encodeURIComponent(roomCode)}`);
        if (!res.ok) return;
        const data: RoomState = await res.json();
        setRoomState(data);

        if (mode === 'host' && data.commandSeq !== lastSeqRef.current) {
          lastSeqRef.current = data.commandSeq;
          const audio = audioRef.current;
          if (!audio || tracks.length === 0) return;

          const targetTrack = tracks[data.currentIndex];
          if (targetTrack && audio.src !== targetTrack.url) {
            audio.src = targetTrack.url;
          }
          if (data.isPlaying) {
            audio.play().catch(() => {});
          } else {
            audio.pause();
          }
        }
      } catch {
        // Ignore temporary polling hiccups
      }
    }, 1000);

    return () => clearInterval(timer);
  }, [roomCode, mode, tracks]);

  const handleFilesSelected = async (fileList: FileList | null) => {
    if (!fileList) return;
    const audioFiles = Array.from(fileList).filter(
      (f) => f.type.startsWith('audio/') || /\.(mp3|wav|m4a|ogg|aac|flac)$/i.test(f.name)
    );
    if (audioFiles.length === 0) {
      setError('No audio files found in that selection.');
      return;
    }

    const mapped: LocalTrack[] = audioFiles.map((file) => ({
      name: file.name,
      url: URL.createObjectURL(file),
    }));
    setTracks(mapped);
    setError('');
    setStatus(`Loaded ${mapped.length} track(s) on this device.`);

    if (roomCode) {
      await fetch(`${BACKEND_URL}/room/command`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: roomCode,
          action: 'setTracks',
          tracks: mapped.map((t) => t.name),
        }),
      }).catch(() => {});
    }
  };

  const handleCreateGroup = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch(`${BACKEND_URL}/room/create`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tracks: tracks.map((t) => t.name) }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not create group.');
      setRoomCode(data.code);
      setRoomState(data);
      lastSeqRef.current = data.commandSeq || 0;
      setMode('host');
      setStatus(`Group ${data.code} created! Share this 4-digit code (max 5 people).`);
    } catch (err: any) {
      setError(err.message || 'Failed to create group.');
    } finally {
      setLoading(false);
    }
  };

  const handleJoinGroup = async () => {
    const clean = joinInput.trim();
    if (!/^\d{4}$/.test(clean)) {
      setError('Please enter a valid 4-digit code.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const res = await fetch(`${BACKEND_URL}/room/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: clean }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not join group.');
      setRoomCode(data.code);
      setRoomState(data);
      setMode('member');
      setStatus(`Joined Group ${data.code}!`);
    } catch (err: any) {
      setError(err.message || 'Failed to join group.');
    } finally {
      setLoading(false);
    }
  };

  const sendCommand = async (action: string, index?: number) => {
    if (!roomCode) return;
    try {
      const res = await fetch(`${BACKEND_URL}/room/command`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: roomCode, action, index }),
      });
      const data = await res.json();
      if (res.ok) {
        setRoomState(data);
        if (mode === 'host' && audioRef.current && tracks.length > 0) {
          lastSeqRef.current = data.commandSeq;
          const target = tracks[data.currentIndex];
          if (target && audioRef.current.src !== target.url) {
            audioRef.current.src = target.url;
          }
          if (data.isPlaying) {
            audioRef.current.play().catch(() => {});
          } else {
            audioRef.current.pause();
          }
        }
      }
    } catch {
      setError('Could not send command. Check your connection.');
    }
  };

  const trackNames = mode === 'host' ? tracks.map((t) => t.name) : roomState?.tracks || [];
  const currentIndex = roomState?.currentIndex ?? 0;
  const isPlaying = roomState?.isPlaying ?? false;

  return (
    <div className="max-w-2xl mx-auto p-6 rounded-2xl bg-zinc-900/90 border border-amber-500/30 text-white space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-bold text-amber-400">Event Player &amp; Group Remote</h2>
          <p className="text-sm text-zinc-400">
            1 Host device holds the songs. Up to 5 people control playback with a 4-digit code.
          </p>
        </div>
        {roomCode && (
          <div className="text-right">
            <span className="inline-block px-3 py-1 rounded-lg bg-amber-500/20 border border-amber-400 text-amber-300 font-mono text-lg font-bold">
              Code: {roomCode}
            </span>
            <p className="text-xs text-zinc-400 mt-1">
              Members: {roomState?.members ?? 1} / 5
            </p>
          </div>
        )}
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-red-500/15 border border-red-500/40 text-red-300 text-sm">
          {error}
        </div>
      )}
      {status && (
        <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-200 text-sm">
          {status}
        </div>
      )}

      {mode === 'choose' && (
        <div className="grid sm:grid-cols-2 gap-4">
          <button
            onClick={handleCreateGroup}
            disabled={loading}
            className="p-5 rounded-xl bg-amber-500 hover:bg-amber-400 text-black font-bold transition text-left"
          >
            <div className="text-lg">Create Group (Host)</div>
            <div className="text-xs font-normal opacity-80 mt-1">
              Upload songs or pick a folder on this speaker device and get a 4-digit code.
            </div>
          </button>

          <div className="p-5 rounded-xl bg-zinc-800/80 border border-zinc-700 space-y-3">
            <div className="text-lg font-bold">Join Group (Remote)</div>
            <div className="flex gap-2">
              <input
                type="text"
                maxLength={4}
                value={joinInput}
                onChange={(e) => setJoinInput(e.target.value.replace(/\D/g, ''))}
                placeholder="4-digit code"
                className="w-full px-3 py-2 rounded-lg bg-zinc-900 border border-zinc-600 text-white font-mono text-center tracking-widest"
              />
              <button
                onClick={handleJoinGroup}
                disabled={loading}
                className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-black font-bold"
              >
                Join
              </button>
            </div>
          </div>
        </div>
      )}

      {mode === 'host' && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-3">
            <label className="cursor-pointer px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-black font-semibold text-sm">
              Select Audio Files
              <input
                type="file"
                multiple
                accept="audio/*"
                className="hidden"
                onChange={(e) => handleFilesSelected(e.target.files)}
              />
            </label>

            <label className="cursor-pointer px-4 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-amber-500/40 text-amber-300 font-semibold text-sm">
              Select Music Folder
              <input
                type="file"
                {...({ webkitdirectory: '' } as any)}
                multiple
                className="hidden"
                onChange={(e) => handleFilesSelected(e.target.files)}
              />
            </label>
          </div>

          <audio
            ref={audioRef}
            controls
            onEnded={() => sendCommand('next')}
            className="w-full"
          />
        </div>
      )}

      {mode !== 'choose' && (
        <div className="space-y-4">
          <div className="flex items-center justify-center gap-3">
            <button
              onClick={() => sendCommand('prev')}
              disabled={trackNames.length === 0}
              className="px-4 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40"
            >
              Prev
            </button>
            <button
              onClick={() => sendCommand(isPlaying ? 'pause' : 'play')}
              disabled={trackNames.length === 0}
              className="px-6 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-black font-bold disabled:opacity-40"
            >
              {isPlaying ? 'Pause' : 'Play'}
            </button>
            <button
              onClick={() => sendCommand('next')}
              disabled={trackNames.length === 0}
              className="px-4 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40"
            >
              Next
            </button>
          </div>

          <div className="space-y-2 max-h-64 overflow-y-auto">
            <div className="text-xs uppercase tracking-wider text-zinc-400">
              Playlist ({trackNames.length} tracks)
            </div>
            {trackNames.length === 0 ? (
              <p className="text-sm text-zinc-500">
                {mode === 'host'
                  ? 'Select audio files or a folder above to load the playlist.'
                  : 'Waiting for the Host to load songs...'}
              </p>
            ) : (
              trackNames.map((name, idx) => (
                <button
                  key={`${name}-${idx}`}
                  onClick={() => sendCommand('select', idx)}
                  className={`w-full text-left px-3 py-2 rounded-lg text-sm transition flex items-center justify-between ${
                    idx === currentIndex
                      ? 'bg-amber-500/20 border border-amber-400 text-amber-200 font-semibold'
                      : 'bg-zinc-800/60 hover:bg-zinc-800 text-zinc-200'
                  }`}
                >
                  <span className="truncate">{idx + 1}. {name}</span>
                  {idx === currentIndex && (
                    <span className="text-xs text-amber-400 ml-2">
                      {isPlaying ? 'Playing' : 'Selected'}
                    </span>
                  )}
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
