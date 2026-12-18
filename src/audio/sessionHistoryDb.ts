import type {
  AutoDjSettings,
  PlayerSoundSettings,
  PlayerTrack,
  SavedPlayerSession,
  SavedSessionTrackRef,
} from '../types/audio';

const DB_NAME = 'studio2o_player_sessions_db';
const DB_VERSION = 2;
const STORE_NAME = 'sessions';
const TRACK_BLOBS_STORE = 'track_blobs';
const MAX_SAVED_SESSIONS = 20;

interface StoredTrackBlobRecord {
  blobKey: string;
  sessionId: string;
  trackId: string;
  fileName: string;
  mimeType: string;
  blob: Blob;
}

export interface SaveSessionResult {
  saved: boolean;
  quotaExceeded: boolean;
  storedBlobTrackIds: string[];
}

function makeBlobKey(sessionId: string, trackId: string): string {
  return `${sessionId}::${trackId}`;
}

function openSessionsDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !('indexedDB' in window)) {
      reject(new Error('IndexedDB is unavailable in this browser.'));
      return;
    }

    const request = window.indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex('updatedAt', 'updatedAt', { unique: false });
      }
      if (!db.objectStoreNames.contains(TRACK_BLOBS_STORE)) {
        const blobStore = db.createObjectStore(TRACK_BLOBS_STORE, { keyPath: 'blobKey' });
        blobStore.createIndex('sessionId', 'sessionId', { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Failed to open session history.'));
  });
}

function deleteSessionBlobsInTx(blobStore: IDBObjectStore, sessionId: string): void {
  try {
    const idx = blobStore.index('sessionId');
    const req = idx.openKeyCursor(IDBKeyRange.only(sessionId));
    req.onsuccess = () => {
      const cursor = req.result;
      if (cursor) {
        blobStore.delete(cursor.primaryKey);
        cursor.continue();
      }
    };
  } catch {
    // Fallback if index missing
  }
}

export async function listSavedSessions(): Promise<SavedPlayerSession[]> {
  try {
    const db = await openSessionsDb();
    return await new Promise<SavedPlayerSession[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const items = (req.result as SavedPlayerSession[]) || [];
        items.sort((a, b) => b.updatedAt - a.updatedAt);
        resolve(items);
      };
      req.onerror = () => reject(req.error || new Error('Failed to read session history.'));
      tx.oncomplete = () => db.close();
    });
  } catch {
    return [];
  }
}

async function getExistingBlobKeysForSession(
  db: IDBDatabase,
  sessionId: string
): Promise<Set<string>> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(TRACK_BLOBS_STORE, 'readonly');
      const idx = tx.objectStore(TRACK_BLOBS_STORE).index('sessionId');
      const req = idx.getAllKeys(IDBKeyRange.only(sessionId));
      req.onsuccess = () => {
        const keys = (req.result as string[]) || [];
        resolve(new Set(keys));
      };
      req.onerror = () => resolve(new Set());
    } catch {
      resolve(new Set());
    }
  });
}

function isQuotaError(err: unknown): boolean {
  if (!err) return false;
  const domErr = err as { name?: string; code?: number };
  return (
    domErr.name === 'QuotaExceededError' ||
    domErr.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    domErr.code === 22
  );
}

/**
 * Saves lightweight session metadata and stores missing audio Blobs into IndexedDB
 * separately so listing History stays instant and uses near-zero RAM.
 */
export async function savePlayerSession(
  session: SavedPlayerSession,
  sourceTracks?: PlayerTrack[]
): Promise<SaveSessionResult> {
  let quotaExceeded = false;
  const storedBlobTrackIds: string[] = [];

  try {
    const db = await openSessionsDb();

    // 1. Save lightweight metadata first & prune stale sessions (including their Blobs)
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_NAME, TRACK_BLOBS_STORE], 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const blobStore = tx.objectStore(TRACK_BLOBS_STORE);

      store.put(session);

      const getAllReq = store.getAll();
      getAllReq.onsuccess = () => {
        const all = ((getAllReq.result as SavedPlayerSession[]) || []).sort(
          (a, b) => b.updatedAt - a.updatedAt
        );
        if (all.length > MAX_SAVED_SESSIONS) {
          for (const stale of all.slice(MAX_SAVED_SESSIONS)) {
            store.delete(stale.id);
            deleteSessionBlobsInTx(blobStore, stale.id);
          }
        }
      };

      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Failed to save session metadata.'));
    });

    // 2. Sync track Blobs incrementally (only write tracks not yet stored in track_blobs)
    if (sourceTracks && sourceTracks.length > 0) {
      const existingKeys = await getExistingBlobKeysForSession(db, session.id);
      const activeKeys = new Set<string>();

      for (const trk of sourceTracks) {
        const blobKey = makeBlobKey(session.id, trk.id);
        activeKeys.add(blobKey);
        if (existingKeys.has(blobKey)) {
          storedBlobTrackIds.push(trk.id);
          continue;
        }
        if (quotaExceeded) continue;

        let fileObj: File | undefined = trk.file;
        if (!fileObj && trk.handle) {
          try {
            fileObj = await trk.handle.getFile();
          } catch {
            fileObj = undefined;
          }
        }
        if (!fileObj && trk.storedSessionId && trk.storedSessionId !== session.id) {
          const copied = await loadStoredTrackFile(trk.storedSessionId, trk);
          if (copied) fileObj = copied;
        }
        if (!fileObj) continue;

        try {
          await new Promise<void>((resolve, reject) => {
            const tx = db.transaction(TRACK_BLOBS_STORE, 'readwrite');
            const record: StoredTrackBlobRecord = {
              blobKey,
              sessionId: session.id,
              trackId: trk.id,
              fileName: trk.fileName || fileObj.name || `${trk.name}.mp3`,
              mimeType: fileObj.type || 'audio/mpeg',
              blob: fileObj,
            };
            tx.objectStore(TRACK_BLOBS_STORE).put(record);
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error || new Error('Failed to store track audio.'));
            tx.onabort = () => reject(tx.error || new Error('Transaction aborted.'));
          });
          storedBlobTrackIds.push(trk.id);
        } catch (err) {
          if (isQuotaError(err)) {
            quotaExceeded = true;
          }
        }
      }

      // Remove Blobs for tracks deleted from the session queue
      const staleKeys = Array.from(existingKeys).filter((k) => !activeKeys.has(k));
      if (staleKeys.length > 0) {
        await new Promise<void>((resolve) => {
          const tx = db.transaction(TRACK_BLOBS_STORE, 'readwrite');
          const blobStore = tx.objectStore(TRACK_BLOBS_STORE);
          for (const k of staleKeys) {
            blobStore.delete(k);
          }
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        });
      }
    }

    db.close();
    return { saved: true, quotaExceeded, storedBlobTrackIds };
  } catch (err) {
    return {
      saved: false,
      quotaExceeded: isQuotaError(err),
      storedBlobTrackIds,
    };
  }
}

export async function loadStoredTrackFile(
  sessionId: string,
  track: Pick<PlayerTrack, 'id' | 'name' | 'fileName'>
): Promise<File | null> {
  try {
    const db = await openSessionsDb();
    return await new Promise<File | null>((resolve) => {
      const tx = db.transaction(TRACK_BLOBS_STORE, 'readonly');
      const req = tx.objectStore(TRACK_BLOBS_STORE).get(makeBlobKey(sessionId, track.id));
      req.onsuccess = () => {
        const rec = req.result as StoredTrackBlobRecord | undefined;
        if (!rec || !rec.blob) {
          resolve(null);
          return;
        }
        const safeName = rec.fileName || track.fileName || `${track.name}.mp3`;
        const file =
          rec.blob instanceof File
            ? rec.blob
            : new File([rec.blob], safeName, {
                type: rec.mimeType || rec.blob.type || 'audio/mpeg',
              });
        resolve(file);
      };
      req.onerror = () => resolve(null);
      tx.oncomplete = () => db.close();
      tx.onerror = () => {
        db.close();
        resolve(null);
      };
    });
  } catch {
    return null;
  }
}

export async function deleteSavedSession(sessionId: string): Promise<void> {
  try {
    const db = await openSessionsDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_NAME, TRACK_BLOBS_STORE], 'readwrite');
      tx.objectStore(STORE_NAME).delete(sessionId);
      deleteSessionBlobsInTx(tx.objectStore(TRACK_BLOBS_STORE), sessionId);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error || new Error('Failed to delete session.'));
      };
    });
  } catch {
    // Ignore storage errors
  }
}

export async function clearAllSavedSessions(): Promise<void> {
  try {
    const db = await openSessionsDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_NAME, TRACK_BLOBS_STORE], 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.objectStore(TRACK_BLOBS_STORE).clear();
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error || new Error('Failed to clear history.'));
      };
    });
  } catch {
    // Ignore storage errors
  }
}

export async function renameSavedSession(sessionId: string, newName: string): Promise<void> {
  const trimmed = newName.trim();
  if (!trimmed) return;
  try {
    const db = await openSessionsDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(sessionId);
      req.onsuccess = () => {
        const existing = req.result as SavedPlayerSession | undefined;
        if (existing) {
          store.put({
            ...existing,
            name: trimmed,
            updatedAt: Date.now(),
          });
        }
      };
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error || new Error('Failed to rename session.'));
      };
    });
  } catch {
    // Ignore storage errors
  }
}

export function buildSessionTrackRefs(tracks: PlayerTrack[]): SavedSessionTrackRef[] {
  return tracks.map((t) => ({
    id: t.id,
    name: t.name,
    fileName: t.fileName || t.file?.name || t.name,
    relativePath: t.relativePath,
    duration: Number.isFinite(t.duration) ? t.duration : 0,
    handle: t.handle,
  }));
}

export function formatDefaultSessionName(folderName?: string): string {
  const now = new Date();
  const datePart = now.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });
  const timePart = now.toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
  });
  if (folderName && folderName.trim()) {
    return `${folderName.trim()} (${datePart})`;
  }
  return `Event Set · ${datePart}, ${timePart}`;
}

export interface SessionRestoreOutcome {
  status: 'restored' | 'needs-reselect';
  restoredTracks: PlayerTrack[];
  missingCount: number;
  sound: PlayerSoundSettings;
  autoDj: AutoDjSettings;
  lastTrackIndex: number;
  sessionName: string;
}

type PermissionHandle = FileSystemHandle & {
  queryPermission?: (desc?: { mode?: 'read' | 'readwrite' }) => Promise<PermissionState>;
  requestPermission?: (desc?: { mode?: 'read' | 'readwrite' }) => Promise<PermissionState>;
};

async function ensureHandleReadPermission(handle?: FileSystemHandle): Promise<boolean> {
  if (!handle) return false;
  const permHandle = handle as PermissionHandle;
  try {
    if (typeof permHandle.queryPermission === 'function') {
      const state = await permHandle.queryPermission({ mode: 'read' });
      if (state === 'granted') return true;
    }
    if (typeof permHandle.requestPermission === 'function') {
      const next = await permHandle.requestPermission({ mode: 'read' });
      return next === 'granted';
    }
    return true;
  } catch {
    return false;
  }
}

async function indexDirectoryByNameAndPath(
  dirHandle: FileSystemDirectoryHandle,
  prefix = '',
  depth = 0,
  map = new Map<string, FileSystemFileHandle>()
): Promise<Map<string, FileSystemFileHandle>> {
  if (depth > 4 || map.size >= 600) return map;
  const iterable = dirHandle as unknown as {
    values: () => AsyncIterable<FileSystemHandle>;
  };
  for await (const entry of iterable.values()) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.kind === 'file') {
      const fh = entry as FileSystemFileHandle;
      map.set(`path:${rel.toLowerCase()}`, fh);
      if (!map.has(`name:${entry.name.toLowerCase()}`)) {
        map.set(`name:${entry.name.toLowerCase()}`, fh);
      }
    } else if (entry.kind === 'directory') {
      await indexDirectoryByNameAndPath(entry as FileSystemDirectoryHandle, rel, depth + 1, map);
    }
  }
  return map;
}

/**
 * Restores a session lazily from IndexedDB stored Blobs first (loading 0 Blobs into RAM here),
 * falling back to FileSystem handles only when a track Blob wasn't stored.
 */
export async function restoreSavedSessionFromPointers(
  session: SavedPlayerSession
): Promise<SessionRestoreOutcome> {
  let existingBlobKeys = new Set<string>();
  try {
    const db = await openSessionsDb();
    existingBlobKeys = await getExistingBlobKeysForSession(db, session.id);
    db.close();
  } catch {
    existingBlobKeys = new Set();
  }

  const needsHandleFallback = session.tracks.some(
    (ref) => !existingBlobKeys.has(makeBlobKey(session.id, ref.id))
  );

  let dirMap: Map<string, FileSystemFileHandle> | null = null;
  if (needsHandleFallback && session.directoryHandle) {
    const granted = await ensureHandleReadPermission(session.directoryHandle);
    if (granted) {
      try {
        dirMap = await indexDirectoryByNameAndPath(session.directoryHandle);
      } catch {
        dirMap = null;
      }
    }
  }

  const restoredTracks: PlayerTrack[] = [];
  let missingCount = 0;

  for (const ref of session.tracks) {
    const hasBlob = existingBlobKeys.has(makeBlobKey(session.id, ref.id));
    if (hasBlob) {
      restoredTracks.push({
        id: ref.id,
        name: ref.name,
        fileName: ref.fileName,
        relativePath: ref.relativePath,
        duration: ref.duration,
        handle: ref.handle,
        storedSessionId: session.id,
      });
      continue;
    }

    let resolvedHandle: FileSystemFileHandle | undefined = ref.handle;
    if (resolvedHandle) {
      const ok = await ensureHandleReadPermission(resolvedHandle);
      if (ok) {
        try {
          await resolvedHandle.getFile();
        } catch {
          resolvedHandle = undefined;
        }
      } else {
        resolvedHandle = undefined;
      }
    }

    if (!resolvedHandle && dirMap) {
      if (ref.relativePath) {
        resolvedHandle = dirMap.get(`path:${ref.relativePath.toLowerCase()}`);
      }
      if (!resolvedHandle) {
        resolvedHandle = dirMap.get(`name:${ref.fileName.toLowerCase()}`);
      }
    }

    if (resolvedHandle) {
      restoredTracks.push({
        id: ref.id,
        name: ref.name,
        fileName: ref.fileName,
        relativePath: ref.relativePath,
        duration: ref.duration,
        handle: resolvedHandle,
      });
    } else {
      missingCount += 1;
      restoredTracks.push({
        id: ref.id,
        name: ref.name,
        fileName: ref.fileName,
        relativePath: ref.relativePath,
        duration: ref.duration,
      });
    }
  }

  const allPlayable =
    restoredTracks.length > 0 &&
    restoredTracks.every((t) => Boolean(t.storedSessionId || t.handle || t.file));

  return {
    status: allPlayable ? 'restored' : 'needs-reselect',
    restoredTracks,
    missingCount,
    sound: session.sound,
    autoDj: session.autoDj,
    lastTrackIndex: Math.max(0, Math.min(restoredTracks.length - 1, session.lastTrackIndex || 0)),
    sessionName: session.name,
  };
}

/**
 * Re-matches newly selected local Files onto a restored session's exact track order by filename.
 */
export function rematchFilesToSavedOrder(
  savedTracks: SavedSessionTrackRef[],
  pickedFiles: FileList | File[]
): { matchedTracks: PlayerTrack[]; matchedCount: number } {
  const files = Array.from(pickedFiles);
  const byRelPath = new Map<string, File>();
  const byName = new Map<string, File>();
  const byBaseName = new Map<string, File>();

  for (const file of files) {
    const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
    if (rel) {
      byRelPath.set(rel.toLowerCase(), file);
    }
    byName.set(file.name.toLowerCase(), file);
    const base = file.name.replace(/\.[^.]+$/, '').toLowerCase();
    if (!byBaseName.has(base)) {
      byBaseName.set(base, file);
    }
  }

  let matchedCount = 0;
  const matchedTracks: PlayerTrack[] = [];

  for (const ref of savedTracks) {
    const relMatch = ref.relativePath ? byRelPath.get(ref.relativePath.toLowerCase()) : undefined;
    const nameMatch = byName.get(ref.fileName.toLowerCase());
    const baseMatch = byBaseName.get(ref.name.toLowerCase());
    const found = relMatch || nameMatch || baseMatch;
    if (found) {
      matchedCount += 1;
      matchedTracks.push({
        id: ref.id,
        name: ref.name,
        fileName: found.name,
        relativePath:
          (found as File & { webkitRelativePath?: string }).webkitRelativePath || ref.relativePath,
        duration: ref.duration,
        file: found,
      });
    }
  }

  return { matchedTracks, matchedCount };
}
