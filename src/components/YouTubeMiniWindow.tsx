import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  Loader2,
  Maximize2,
  Minimize2,
  Play,
  Search,
  Video,
  X,
} from 'lucide-react';
import {
  extractYouTubeVideoId,
  loadYouTubeIframeApi,
  searchYouTubeBackend,
  type YTPlayerInstance,
  type YouTubeSearchResult,
} from '../services/youtubeSearch';

interface YouTubeMiniWindowProps {
  isOpen: boolean;
  onClose: () => void;
}

export function YouTubeMiniWindow({ isOpen, onClose }: YouTubeMiniWindowProps) {
  const [isMaximized, setIsMaximized] = useState(false);
  const [inputValue, setInputValue] = useState('');
  const [activeVideoId, setActiveVideoId] = useState<string | null>(null);
  const [activeVideoTitle, setActiveVideoTitle] = useState<string | null>(null);

  const [isSearching, setIsSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<YouTubeSearchResult[]>([]);
  const [showResultsList, setShowResultsList] = useState(true);
  const [failedThumbIds, setFailedThumbIds] = useState<Record<string, true>>({});
  const [searchMessage, setSearchMessage] = useState<string | null>(null);
  const [playerInitError, setPlayerInitError] = useState<string | null>(null);
  const [isApiLoading, setIsApiLoading] = useState(false);

  const playerHostRef = useRef<HTMLDivElement | null>(null);
  const ytPlayerRef = useRef<YTPlayerInstance | null>(null);
  const mountedVideoIdRef = useRef<string | null>(null);

  // Lock background page scrolling only when YouTube is Maximized to full-screen
  useEffect(() => {
    if (!isOpen || !isMaximized) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [isMaximized, isOpen]);

  // Destroy YT player when the window is closed
  useEffect(() => {
    if (isOpen) return;
    if (ytPlayerRef.current) {
      try {
        ytPlayerRef.current.stopVideo();
        ytPlayerRef.current.destroy();
      } catch {
        // ignore
      }
      ytPlayerRef.current = null;
    }
    mountedVideoIdRef.current = null;
  }, [isOpen]);

  // Initialize or update YT.Player inside the single persistent host container
  useEffect(() => {
    if (!isOpen || !activeVideoId || !playerHostRef.current) return;

    let cancelled = false;
    setPlayerInitError(null);

    if (ytPlayerRef.current) {
      if (mountedVideoIdRef.current !== activeVideoId) {
        mountedVideoIdRef.current = activeVideoId;
        try {
          ytPlayerRef.current.loadVideoById(activeVideoId);
        } catch {
          // ignore if player is still initializing
        }
      }
      return;
    }

    setIsApiLoading(true);
    void loadYouTubeIframeApi()
      .then((YT) => {
        if (cancelled || !playerHostRef.current) return;
        // Clear host node cleanly before YT.Player replaces/mounts iframe
        playerHostRef.current.innerHTML = '';
        const mountTarget = document.createElement('div');
        mountTarget.className = 'w-full h-full';
        playerHostRef.current.appendChild(mountTarget);

        mountedVideoIdRef.current = activeVideoId;
        ytPlayerRef.current = new YT.Player(mountTarget, {
          videoId: activeVideoId,
          width: '100%',
          height: '100%',
          playerVars: {
            autoplay: 1,
            rel: 0,
            modestbranding: 1,
            playsinline: 1,
          },
          events: {
            onReady: (e) => {
              if (!cancelled) {
                setIsApiLoading(false);
                try {
                  e.target.playVideo();
                } catch {
                  // autoplay fallback handled by YouTube controls
                }
              }
            },
            onError: () => {
              if (!cancelled) {
                setIsApiLoading(false);
                setPlayerInitError(
                  'This video cannot be embedded by its uploader. Try another YouTube link or video.'
                );
              }
            },
          },
        });
      })
      .catch((err) => {
        if (!cancelled) {
          setIsApiLoading(false);
          setPlayerInitError(
            err instanceof Error ? err.message : 'Unable to load YouTube IFrame Player.'
          );
        }
      });

    return () => {
      cancelled = true;
    };
  }, [activeVideoId, isOpen]);

  const loadVideo = (videoId: string, title?: string) => {
    setSearchMessage(null);
    setPlayerInitError(null);
    setActiveVideoId(videoId);
    setActiveVideoTitle(title || `YouTube · ${videoId}`);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = inputValue.trim();
    if (!raw) return;

    const extracted = extractYouTubeVideoId(raw);
    if (extracted) {
      setSearchResults([]);
      setShowResultsList(true);
      loadVideo(extracted, `Video (${extracted})`);
      return;
    }

    setIsSearching(true);
    setSearchMessage(null);
    setShowResultsList(true);
    try {
      const resp = await searchYouTubeBackend(raw);
      setSearchResults(resp.results);
      setFailedThumbIds({});
      if (resp.message) {
        setSearchMessage(resp.message);
      }
    } finally {
      setIsSearching(false);
    }
  };

  if (!isOpen) return null;

  return createPortal(
    <div
      role="dialog"
      aria-label="Independent YouTube Player"
      aria-modal={isMaximized ? 'true' : undefined}
      className={
        isMaximized
          ? 'fixed inset-0 z-[75] flex flex-col bg-[#070709]/98 backdrop-blur-2xl p-3 sm:p-6'
          : 'fixed bottom-20 sm:bottom-4 right-3 sm:right-4 z-[68] w-[348px] sm:w-[404px] max-w-[calc(100vw-1.5rem)]'
      }
    >
      <div
        className={`flex flex-col border border-[#D4AF37]/40 bg-[#121216] text-[#F5F3EE] shadow-[0_24px_80px_rgba(0,0,0,0.88)] overflow-hidden ${
          isMaximized ? 'mx-auto w-full max-w-5xl flex-1 min-h-0 rounded-3xl' : 'rounded-2xl max-h-[82vh]'
        }`}
      >
        {/* Header Bar */}
        <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 border-b border-white/10 bg-[#0B0B0F] shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[#D4AF37]/40 bg-[#D4AF37]/15 text-[#E5C158] shrink-0">
              <Video className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <div className="text-xs font-semibold text-[#F5F3EE] truncate">
                {activeVideoTitle || 'YouTube'}
              </div>
              <div className="text-[10px] text-[#9E988E] truncate">
                Independent player · Audio deck keeps playing
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setIsMaximized((prev) => !prev)}
              title={isMaximized ? 'Minimize to corner mini-window' : 'Maximize YouTube window'}
              aria-label={isMaximized ? 'Minimize YouTube window' : 'Maximize YouTube window'}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/15 bg-white/5 text-[#C8C2B6] hover:border-[#E5C158]/50 hover:text-[#E5C158] transition-colors cursor-pointer"
            >
              {isMaximized ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
            </button>
            <button
              type="button"
              onClick={() => {
                setIsMaximized(false);
                onClose();
              }}
              title="Close YouTube"
              aria-label="Close YouTube"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/15 bg-white/5 text-[#C8C2B6] hover:border-red-400/50 hover:text-red-300 transition-colors cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Link / Shorts / Video ID / Search Input */}
        <form
          onSubmit={handleSubmit}
          className="flex items-center gap-2 px-3.5 py-2.5 border-b border-white/8 bg-[#0E0E12] shrink-0"
        >
          <div className="relative flex-1 min-w-0">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#8C867C]"
              aria-hidden="true"
            />
            <input
              type="text"
              value={inputValue}
              onChange={(e) => {
                setInputValue(e.target.value);
                if (searchMessage) setSearchMessage(null);
              }}
              placeholder="Paste YouTube link, Shorts, ID, or search..."
              aria-label="YouTube link or search query"
              className="w-full min-h-[38px] rounded-xl border border-[#D4AF37]/25 bg-[#070709] pl-8 pr-3 py-1.5 text-xs text-[#F5F3EE] placeholder:text-[#6E685F] focus:border-[#E5C158] focus:outline-none"
            />
          </div>

          <button
            type="submit"
            disabled={isSearching || !inputValue.trim()}
            className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-[#E5C158]/55 bg-[#D4AF37]/20 px-3.5 py-1.5 text-xs font-semibold text-[#F4D97B] hover:bg-[#D4AF37]/30 disabled:opacity-45 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            {isSearching ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : extractYouTubeVideoId(inputValue) ? (
              <>
                <Play className="h-3.5 w-3.5" />
                <span>Play</span>
              </>
            ) : (
              <span>Search</span>
            )}
          </button>
        </form>

        {/* Scrollable Content Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-3.5 space-y-3">
          {playerInitError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-red-500/40 bg-red-950/55 px-3 py-2 text-xs text-red-200"
            >
              <AlertCircle className="h-4 w-4 shrink-0 text-red-400 mt-0.5" />
              <span>{playerInitError}</span>
            </div>
          )}

          {/* Persistent 16:9 YouTube Player Container (kept mounted across Maximize/Minimize) */}
          <div
            className={`${activeVideoId ? 'block' : 'hidden'} relative w-full overflow-hidden rounded-xl border border-white/10 bg-black ${
              isMaximized ? 'aspect-video max-h-[64vh] mx-auto' : 'aspect-video'
            }`}
          >
            <div ref={playerHostRef} className="w-full h-full" />
            {isApiLoading && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/70 text-xs text-[#C8C2B6] gap-2">
                <Loader2 className="h-4 w-4 animate-spin text-[#E5C158]" />
                <span>Loading YouTube player...</span>
              </div>
            )}
          </div>

          {!activeVideoId && searchResults.length === 0 && !searchMessage && (
            <div className="rounded-xl border border-white/10 bg-[#070709] p-4 text-center space-y-1.5">
              <p className="text-xs font-medium text-[#F5F3EE]">
                Watch or preview YouTube separately
              </p>
              <p className="text-[11px] text-[#9E988E]">
                Paste any YouTube URL, Shorts link, or 11-character Video ID — or search keywords above. Event Media Player stays playing uninterrupted.
              </p>
            </div>
          )}

          {searchMessage && (
            <div className="rounded-xl border border-[#D4AF37]/25 bg-[#070709] px-3 py-2.5 text-xs text-[#B8B2A6]">
              {searchMessage}
            </div>
          )}

          {searchResults.length > 0 && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-[#9E988E]">
                <span>Search Results ({searchResults.length})</span>
                {activeVideoId && (
                  <button
                    type="button"
                    onClick={() => setShowResultsList((prev) => !prev)}
                    className="text-[#E5C158] hover:underline cursor-pointer"
                  >
                    {showResultsList ? 'Hide results' : `Show results (${searchResults.length})`}
                  </button>
                )}
              </div>
              {showResultsList && (
                <div className="divide-y divide-white/8 rounded-xl border border-white/10 bg-[#070709] overflow-hidden">
                  {searchResults.map((item) => {
                    const isActive = activeVideoId === item.id;
                    const thumbBroken = Boolean(failedThumbIds[item.id]);
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          loadVideo(item.id, item.title);
                        }}
                        className={`w-full flex items-center gap-2.5 p-2 text-left transition-colors cursor-pointer ${
                          isActive ? 'bg-[#D4AF37]/15' : 'hover:bg-white/[0.04]'
                        }`}
                      >
                        <div className="relative h-11 w-20 rounded-lg overflow-hidden bg-black border border-white/10 shrink-0 flex items-center justify-center">
                          {!thumbBroken ? (
                            <img
                              src={item.thumbnail || `https://i.ytimg.com/vi/${item.id}/mqdefault.jpg`}
                              alt=""
                              referrerPolicy="no-referrer"
                              onError={() =>
                                setFailedThumbIds((prev) => ({ ...prev, [item.id]: true }))
                              }
                              className="h-full w-full object-cover"
                              loading="lazy"
                            />
                          ) : (
                            <Video className="h-4 w-4 text-[#E5C158]/70" aria-hidden="true" />
                          )}
                          {isActive && (
                            <span className="absolute inset-0 flex items-center justify-center bg-black/50">
                              <Play className="h-3.5 w-3.5 text-[#E5C158] fill-[#E5C158]" />
                            </span>
                          )}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="text-xs font-medium text-[#F5F3EE] line-clamp-2">
                            {item.title}
                          </div>
                          <div className="text-[10px] text-[#9E988E] truncate mt-0.5">
                            {[item.channel, item.duration].filter(Boolean).join(' · ') || item.id}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
