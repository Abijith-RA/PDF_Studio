import type { PageState } from '../types/pdf';

const DB_NAME = 'pdf-studio-tab-sessions';
const DB_VERSION = 1;
const STORE_NAME = 'sessions';

const TAB_ID_KEY = 'pdf-studio-tab-id';
const TAB_CRYPTO_KEY = 'pdf-studio-tab-key';
const LOCK_PREFIX = 'pdf-studio-tab-lock:';

export interface PersistedSessionMeta {
  pages: PageState[];
  activePageIndex: number;
  zoom: number;
  outputFilename: string;
}

export interface PersistedSessionData extends PersistedSessionMeta {
  sources: Record<string, ArrayBuffer>;
}

interface StoredEncryptedRecord {
  id: string;
  iv: ArrayBuffer;
  ciphertext: ArrayBuffer;
}

function getOrCreateTabId(): { tabId: string; isReloadCandidate: boolean } {
  try {
    const existing = window.sessionStorage.getItem(TAB_ID_KEY);
    if (existing && /^[a-f0-9-]{16,64}$/i.test(existing)) {
      return { tabId: existing, isReloadCandidate: true };
    }
    const fresh = crypto.randomUUID();
    window.sessionStorage.setItem(TAB_ID_KEY, fresh);
    return { tabId: fresh, isReloadCandidate: false };
  } catch {
    return { tabId: crypto.randomUUID(), isReloadCandidate: false };
  }
}

async function getOrCreateTabKey(): Promise<CryptoKey | null> {
  if (typeof window === 'undefined' || !window.crypto?.subtle) {
    return null;
  }

  try {
    const storedJwk = window.sessionStorage.getItem(TAB_CRYPTO_KEY);
    if (storedJwk) {
      const parsed = JSON.parse(storedJwk) as JsonWebKey;
      return await window.crypto.subtle.importKey(
        'jwk',
        parsed,
        { name: 'AES-GCM' },
        true,
        ['encrypt', 'decrypt'],
      );
    }

    const key = await window.crypto.subtle.generateKey(
      { name: 'AES-GCM', length: 256 },
      true,
      ['encrypt', 'decrypt'],
    );
    const exported = await window.crypto.subtle.exportKey('jwk', key);
    window.sessionStorage.setItem(TAB_CRYPTO_KEY, JSON.stringify(exported));
    return key;
  } catch {
    return null;
  }
}

function openSessionDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      reject(new Error('IndexedDB unavailable'));
      return;
    }

    const req = window.indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'));
  });
}

function idbGetRecord(db: IDBDatabase, id: string): Promise<StoredEncryptedRecord | null> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const req = store.get(id);
    req.onsuccess = () =>
      resolve((req.result as StoredEncryptedRecord | undefined) ?? null);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB read error'));
  });
}

function idbPutRecord(db: IDBDatabase, record: StoredEncryptedRecord): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.put(record);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error ?? new Error('IndexedDB write error'));
  });
}

function idbDeleteRecord(db: IDBDatabase, id: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.delete(id);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error ?? new Error('IndexedDB delete error'));
  });
}

function idbGetAllKeys(db: IDBDatabase): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const req = store.getAllKeys();
    req.onsuccess = () =>
      resolve(req.result.map((key) => String(key)));
    req.onerror = () => reject(req.error ?? new Error('IndexedDB keys error'));
  });
}

/**
 * Packs metadata JSON + source PDF ArrayBuffers into one compact Uint8Array.
 */
export function packSessionBinary(data: PersistedSessionData): Uint8Array {
  const encoder = new TextEncoder();
  const meta: PersistedSessionMeta = {
    pages: data.pages,
    activePageIndex: data.activePageIndex,
    zoom: data.zoom,
    outputFilename: data.outputFilename,
  };
  const metaBytes = encoder.encode(JSON.stringify(meta));
  const entries = Object.entries(data.sources).map(([id, buf]) => ({
    idBytes: encoder.encode(id),
    bufBytes: new Uint8Array(buf),
  }));

  let totalBytes = 4 + metaBytes.byteLength + 4;
  for (const entry of entries) {
    totalBytes += 4 + entry.idBytes.byteLength + 4 + entry.bufBytes.byteLength;
  }

  const out = new Uint8Array(totalBytes);
  const view = new DataView(out.buffer);
  let offset = 0;

  view.setUint32(offset, metaBytes.byteLength, true);
  offset += 4;
  out.set(metaBytes, offset);
  offset += metaBytes.byteLength;

  view.setUint32(offset, entries.length, true);
  offset += 4;

  for (const entry of entries) {
    view.setUint32(offset, entry.idBytes.byteLength, true);
    offset += 4;
    out.set(entry.idBytes, offset);
    offset += entry.idBytes.byteLength;

    view.setUint32(offset, entry.bufBytes.byteLength, true);
    offset += 4;
    out.set(entry.bufBytes, offset);
    offset += entry.bufBytes.byteLength;
  }

  return out;
}

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_UNPACK_SOURCES = 50;

function readUint32Bounded(
  view: DataView,
  offset: number,
  totalLength: number,
): number {
  if (offset + 4 > totalLength) {
    throw new Error('Truncated session header');
  }
  return view.getUint32(offset, true);
}

/**
 * Unpacks the binary session frame produced by `packSessionBinary` with strict bounds checks.
 */
export function unpackSessionBinary(bytes: Uint8Array): PersistedSessionData {
  const decoder = new TextDecoder();
  const totalLength = bytes.byteLength;
  const view = new DataView(bytes.buffer, bytes.byteOffset, totalLength);
  let offset = 0;

  const metaLen = readUint32Bounded(view, offset, totalLength);
  offset += 4;
  if (metaLen > totalLength - offset) {
    throw new Error('Invalid session metadata length');
  }

  const metaJson = decoder.decode(bytes.subarray(offset, offset + metaLen));
  offset += metaLen;

  const meta = JSON.parse(metaJson) as PersistedSessionMeta;
  if (!meta || typeof meta !== 'object' || !Array.isArray(meta.pages)) {
    throw new Error('Invalid session metadata');
  }

  const sourceCount = readUint32Bounded(view, offset, totalLength);
  offset += 4;
  if (sourceCount > MAX_UNPACK_SOURCES) {
    throw new Error('Too many sources in session');
  }

  const sources: Record<string, ArrayBuffer> = Object.create(null) as Record<
    string,
    ArrayBuffer
  >;
  for (let i = 0; i < sourceCount; i += 1) {
    const idLen = readUint32Bounded(view, offset, totalLength);
    offset += 4;
    if (idLen === 0 || idLen > 128 || idLen > totalLength - offset) {
      throw new Error('Invalid source ID length');
    }
    const sourceId = decoder.decode(bytes.subarray(offset, offset + idLen));
    offset += idLen;
    if (FORBIDDEN_KEYS.has(sourceId)) {
      throw new Error('Invalid source ID');
    }

    const bufLen = readUint32Bounded(view, offset, totalLength);
    offset += 4;
    if (bufLen > totalLength - offset) {
      throw new Error('Invalid source buffer length');
    }
    const slice = bytes.slice(offset, offset + bufLen);
    offset += bufLen;
    sources[sourceId] = slice.buffer;
  }

  return {
    pages: meta.pages,
    activePageIndex: meta.activePageIndex,
    zoom: meta.zoom,
    outputFilename: meta.outputFilename,
    sources,
  };
}

/**
 * Holds an exclusive Web Lock for this tab so other/new tabs can safely sweep
 * and delete IndexedDB entries belonging to closed tabs.
 */
export function acquireTabSessionLock(): {
  tabId: string;
  isReloadCandidate: boolean;
  release: () => void;
} {
  const { tabId, isReloadCandidate } = getOrCreateTabId();
  let releaseLock: (() => void) | null = null;

  if (typeof navigator !== 'undefined' && navigator.locks?.request) {
    void navigator.locks
      .request(
        `${LOCK_PREFIX}${tabId}`,
        { mode: 'exclusive' },
        () =>
          new Promise<void>((resolve) => {
            releaseLock = resolve;
          }),
      )
      .catch(() => {
        // Ignore Web Locks errors in unsupported contexts
      });
  }

  return {
    tabId,
    isReloadCandidate,
    release: () => {
      releaseLock?.();
      releaseLock = null;
    },
  };
}

export function packSourcesBinary(sources: Record<string, ArrayBuffer>): Uint8Array {
  const encoder = new TextEncoder();
  const entries = Object.entries(sources).map(([id, buf]) => ({
    idBytes: encoder.encode(id),
    bufBytes: new Uint8Array(buf),
  }));

  let totalBytes = 4;
  for (const entry of entries) {
    totalBytes += 4 + entry.idBytes.byteLength + 4 + entry.bufBytes.byteLength;
  }

  const out = new Uint8Array(totalBytes);
  const view = new DataView(out.buffer);
  let offset = 0;

  view.setUint32(offset, entries.length, true);
  offset += 4;

  for (const entry of entries) {
    view.setUint32(offset, entry.idBytes.byteLength, true);
    offset += 4;
    out.set(entry.idBytes, offset);
    offset += entry.idBytes.byteLength;

    view.setUint32(offset, entry.bufBytes.byteLength, true);
    offset += 4;
    out.set(entry.bufBytes, offset);
    offset += entry.bufBytes.byteLength;
  }

  return out;
}

export function unpackSourcesBinary(bytes: Uint8Array): Record<string, ArrayBuffer> {
  const decoder = new TextDecoder();
  const totalLength = bytes.byteLength;
  const view = new DataView(bytes.buffer, bytes.byteOffset, totalLength);
  let offset = 0;

  const sourceCount = readUint32Bounded(view, offset, totalLength);
  offset += 4;
  if (sourceCount > MAX_UNPACK_SOURCES) {
    throw new Error('Too many sources in session');
  }

  const sources: Record<string, ArrayBuffer> = Object.create(null) as Record<
    string,
    ArrayBuffer
  >;
  for (let i = 0; i < sourceCount; i += 1) {
    const idLen = readUint32Bounded(view, offset, totalLength);
    offset += 4;
    if (idLen === 0 || idLen > 128 || idLen > totalLength - offset) {
      throw new Error('Invalid source ID length');
    }
    const sourceId = decoder.decode(bytes.subarray(offset, offset + idLen));
    offset += idLen;
    if (FORBIDDEN_KEYS.has(sourceId)) {
      throw new Error('Invalid source ID');
    }

    const bufLen = readUint32Bounded(view, offset, totalLength);
    offset += 4;
    if (bufLen > totalLength - offset) {
      throw new Error('Invalid source buffer length');
    }
    const slice = bytes.slice(offset, offset + bufLen);
    offset += bufLen;
    sources[sourceId] = slice.buffer;
  }

  return sources;
}

/**
 * Deletes any IndexedDB session records whose owning tab is no longer open
 * (detected via non-blocking Web Lock availability check).
 */
export async function sweepClosedTabSessions(currentTabId: string): Promise<void> {
  if (typeof navigator === 'undefined' || !navigator.locks?.request) {
    return;
  }

  let db: IDBDatabase | null = null;
  try {
    db = await openSessionDb();
    const keys = await idbGetAllKeys(db);

    for (const storedId of keys) {
      const ownerTabId = storedId.replace(/:(meta|sources)$/, '');
      if (ownerTabId === currentTabId) {
        continue;
      }
      await navigator.locks.request(
        `${LOCK_PREFIX}${ownerTabId}`,
        { mode: 'exclusive', ifAvailable: true },
        async (lock) => {
          if (lock && db) {
            await idbDeleteRecord(db, storedId);
          }
        },
      );
    }
  } catch {
    // Ignore cleanup errors
  } finally {
    db?.close();
  }
}

async function encryptAndPutRecord(
  recordId: string,
  plainBytes: Uint8Array,
): Promise<void> {
  const key = await getOrCreateTabKey();
  if (!key) {
    return;
  }

  let db: IDBDatabase | null = null;
  try {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ciphertext = await window.crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      key,
      plainBytes.slice(),
    );
    db = await openSessionDb();
    await idbPutRecord(db, {
      id: recordId,
      iv: iv.buffer,
      ciphertext,
    });
  } catch {
    // Ignore storage quota or private-mode errors gracefully
  } finally {
    db?.close();
  }
}

export async function saveTabSources(
  tabId: string,
  sources: Record<string, ArrayBuffer>,
): Promise<void> {
  await encryptAndPutRecord(`${tabId}:sources`, packSourcesBinary(sources));
}

export async function saveTabMeta(
  tabId: string,
  meta: PersistedSessionMeta,
): Promise<void> {
  const metaBytes = new TextEncoder().encode(JSON.stringify(meta));
  await encryptAndPutRecord(`${tabId}:meta`, metaBytes);
}

export async function saveTabSession(
  tabId: string,
  data: PersistedSessionData,
): Promise<void> {
  await saveTabSources(tabId, data.sources);
  await saveTabMeta(tabId, {
    pages: data.pages,
    activePageIndex: data.activePageIndex,
    zoom: data.zoom,
    outputFilename: data.outputFilename,
  });
}

export async function restoreTabSession(
  tabId: string,
): Promise<PersistedSessionData | null> {
  const key = await getOrCreateTabKey();
  if (!key) {
    return null;
  }

  let db: IDBDatabase | null = null;
  try {
    db = await openSessionDb();
    const metaRec = await idbGetRecord(db, `${tabId}:meta`);
    const sourcesRec = await idbGetRecord(db, `${tabId}:sources`);

    if (metaRec && sourcesRec) {
      const [metaPlain, sourcesPlain] = await Promise.all([
        window.crypto.subtle.decrypt(
          { name: 'AES-GCM', iv: new Uint8Array(metaRec.iv) },
          key,
          metaRec.ciphertext,
        ),
        window.crypto.subtle.decrypt(
          { name: 'AES-GCM', iv: new Uint8Array(sourcesRec.iv) },
          key,
          sourcesRec.ciphertext,
        ),
      ]);

      const meta = JSON.parse(
        new TextDecoder().decode(new Uint8Array(metaPlain)),
      ) as PersistedSessionMeta;
      if (!meta || typeof meta !== 'object' || !Array.isArray(meta.pages)) {
        return null;
      }

      const sources = unpackSourcesBinary(new Uint8Array(sourcesPlain));
      return {
        pages: meta.pages,
        activePageIndex: meta.activePageIndex,
        zoom: meta.zoom,
        outputFilename: meta.outputFilename,
        sources,
      };
    }

    const legacyRecord = await idbGetRecord(db, tabId);
    if (!legacyRecord) {
      return null;
    }

    const plaintext = await window.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: new Uint8Array(legacyRecord.iv) },
      key,
      legacyRecord.ciphertext,
    );

    return unpackSessionBinary(new Uint8Array(plaintext));
  } catch {
    // If key or data is invalid/corrupted, treat as fresh session
    return null;
  } finally {
    db?.close();
  }
}

export async function clearTabSession(tabId: string): Promise<void> {
  let db: IDBDatabase | null = null;
  try {
    window.sessionStorage.removeItem(TAB_CRYPTO_KEY);
    db = await openSessionDb();
    await Promise.all([
      idbDeleteRecord(db, tabId),
      idbDeleteRecord(db, `${tabId}:meta`),
      idbDeleteRecord(db, `${tabId}:sources`),
    ]);
  } catch {
    // Ignore storage errors
  } finally {
    db?.close();
  }
}
