import { ROOM_API_BASE } from './roomApi';

export interface YouTubeSearchResult {
  id: string;
  title: string;
  channel?: string;
  duration?: string;
  thumbnail?: string;
}

export interface YouTubeSearchResponse {
  results: YouTubeSearchResult[];
  searchUnavailable?: boolean;
  message?: string;
}

const YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{11}$/;

export function extractYouTubeVideoId(rawInput: string): string | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  if (YOUTUBE_ID_RE.test(trimmed)) {
    return trimmed;
  }

  let url: URL;
  try {
    url = new URL(trimmed.startsWith('http') ? trimmed : `https://${trimmed}`);
  } catch {
    return null;
  }

  const host = url.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '');
  if (host === 'youtu.be') {
    const seg = url.pathname.split('/').filter(Boolean)[0];
    return seg && YOUTUBE_ID_RE.test(seg) ? seg : null;
  }

  if (
    host === 'youtube.com' ||
    host === 'music.youtube.com' ||
    host === 'youtube-nocookie.com'
  ) {
    const vParam = url.searchParams.get('v');
    if (vParam && YOUTUBE_ID_RE.test(vParam)) return vParam;

    const parts = url.pathname.split('/').filter(Boolean);
    if (
      parts.length >= 2 &&
      (parts[0] === 'shorts' || parts[0] === 'embed' || parts[0] === 'live' || parts[0] === 'v')
    ) {
      if (YOUTUBE_ID_RE.test(parts[1])) return parts[1];
    }
  }

  return null;
}

export async function searchYouTubeBackend(query: string): Promise<YouTubeSearchResponse> {
  const trimmed = query.trim();
  if (!trimmed) {
    return { results: [] };
  }

  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 18000);

  try {
    const res = await fetch(
      `${ROOM_API_BASE}/youtube/search?q=${encodeURIComponent(trimmed)}`,
      {
        method: 'GET',
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      }
    );

    if (res.status === 404 || res.status === 405 || res.status === 501) {
      return {
        results: [],
        searchUnavailable: true,
        message:
          'YouTube keyword search is not enabled on the backend yet. Paste any YouTube link, Shorts URL, or Video ID above to play immediately.',
      };
    }

    if (!res.ok) {
      return {
        results: [],
        searchUnavailable: true,
        message:
          'YouTube search is currently unavailable on the server. Paste any YouTube link or Video ID directly to play immediately.',
      };
    }

    const payload = (await res.json()) as unknown;
    const root = (payload ?? {}) as Record<string, unknown>;
    const rawList = Array.isArray(payload)
      ? payload
      : Array.isArray(root.results)
        ? root.results
        : Array.isArray(root.items)
          ? root.items
          : Array.isArray(root.videos)
            ? root.videos
            : [];

    const results: YouTubeSearchResult[] = [];
    for (const item of rawList) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      const nestedIdObj =
        obj.id && typeof obj.id === 'object' ? (obj.id as Record<string, unknown>) : null;
      const snippetObj =
        obj.snippet && typeof obj.snippet === 'object'
          ? (obj.snippet as Record<string, unknown>)
          : null;
      const authorObj =
        obj.author && typeof obj.author === 'object'
          ? (obj.author as Record<string, unknown>)
          : null;

      const rawId =
        typeof obj.id === 'string'
          ? obj.id
          : typeof nestedIdObj?.videoId === 'string'
            ? nestedIdObj.videoId
            : typeof obj.videoId === 'string'
              ? obj.videoId
              : typeof obj.url === 'string'
                ? extractYouTubeVideoId(obj.url) || ''
                : '';
      const id = extractYouTubeVideoId(rawId) || rawId;
      if (!id || !YOUTUBE_ID_RE.test(id)) continue;

      const thumbObj =
        snippetObj?.thumbnails && typeof snippetObj.thumbnails === 'object'
          ? (snippetObj.thumbnails as Record<string, Record<string, unknown>>)
          : null;
      const thumbUrl =
        (typeof obj.thumbnail === 'string' && obj.thumbnail) ||
        (typeof thumbObj?.medium?.url === 'string' && thumbObj.medium.url) ||
        (typeof thumbObj?.default?.url === 'string' && thumbObj.default.url) ||
        `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;

      results.push({
        id,
        title:
          (typeof obj.title === 'string' && obj.title.trim()) ||
          (typeof snippetObj?.title === 'string' && snippetObj.title.trim()) ||
          (typeof obj.name === 'string' && obj.name.trim()) ||
          `YouTube Video (${id})`,
        channel:
          (typeof obj.channel === 'string' && obj.channel.trim()) ||
          (typeof obj.channelName === 'string' && obj.channelName.trim()) ||
          (typeof obj.channelTitle === 'string' && obj.channelTitle.trim()) ||
          (typeof snippetObj?.channelTitle === 'string' && snippetObj.channelTitle.trim()) ||
          (typeof obj.author === 'string' && obj.author.trim()) ||
          (typeof authorObj?.name === 'string' && authorObj.name.trim()) ||
          undefined,
        duration:
          typeof obj.duration === 'string'
            ? obj.duration
            : typeof obj.lengthText === 'string'
              ? obj.lengthText
              : typeof obj.timestamp === 'string'
                ? obj.timestamp
                : undefined,
        thumbnail: thumbUrl,
      });
    }

    return {
      results,
      message:
        results.length === 0
          ? 'No search results found. You can also paste any YouTube URL, Shorts link, or Video ID directly.'
          : undefined,
    };
  } catch {
    return {
      results: [],
      searchUnavailable: true,
      message:
        'Could not reach YouTube search right now. Paste any YouTube link, Shorts link, or Video ID directly to play immediately.',
    };
  } finally {
    window.clearTimeout(timeout);
  }
}

export interface YTPlayerInstance {
  loadVideoById: (videoId: string) => void;
  cueVideoById: (videoId: string) => void;
  playVideo: () => void;
  pauseVideo: () => void;
  stopVideo: () => void;
  destroy: () => void;
}

export interface YTNamespace {
  Player: new (
    elementId: string | HTMLElement,
    options: {
      videoId?: string;
      width?: string | number;
      height?: string | number;
      playerVars?: Record<string, string | number>;
      events?: {
        onReady?: (event: { target: YTPlayerInstance }) => void;
        onStateChange?: (event: { data: number; target: YTPlayerInstance }) => void;
        onError?: (event: { data: number }) => void;
      };
    }
  ) => YTPlayerInstance;
}

let ytApiPromise: Promise<YTNamespace> | null = null;

export function loadYouTubeIframeApi(): Promise<YTNamespace> {
  const win = window as unknown as {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  };

  if (win.YT && typeof win.YT.Player === 'function') {
    return Promise.resolve(win.YT);
  }

  if (ytApiPromise) return ytApiPromise;

  ytApiPromise = new Promise<YTNamespace>((resolve, reject) => {
    const existingReady = win.onYouTubeIframeAPIReady;
    const timeout = window.setTimeout(() => {
      reject(new Error('YouTube player script took too long to load.'));
    }, 15000);

    win.onYouTubeIframeAPIReady = () => {
      window.clearTimeout(timeout);
      if (typeof existingReady === 'function') {
        try {
          existingReady();
        } catch {
          // ignore
        }
      }
      if (win.YT && typeof win.YT.Player === 'function') {
        resolve(win.YT);
      } else {
        reject(new Error('YouTube IFrame API failed to initialize.'));
      }
    };

    const existingScript = document.querySelector<HTMLScriptElement>(
      'script[src*="youtube.com/iframe_api"]'
    );
    if (!existingScript) {
      const script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      script.onerror = () => {
        window.clearTimeout(timeout);
        ytApiPromise = null;
        reject(new Error('Failed to load YouTube player API.'));
      };
      document.head.appendChild(script);
    }
  });

  return ytApiPromise;
}
