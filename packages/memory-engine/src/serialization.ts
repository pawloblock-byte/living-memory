import type { EngineState, Memory, MemoryLink } from '@living-memory/shared-types';

const QUANT_PREFIX = 'q8:';

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array {
  if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(value, 'base64'));
  const binary = atob(value);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

/** Quantize a float embedding to signed bytes: ~10x smaller on disk, cosine-safe. */
export function encodeEmbedding(embedding: number[]): string {
  const bytes = new Uint8Array(embedding.length);
  for (let i = 0; i < embedding.length; i++) {
    const v = Math.max(-1, Math.min(1, embedding[i] ?? 0));
    bytes[i] = Math.round(v * 127) & 0xff;
  }
  return QUANT_PREFIX + bytesToBase64(bytes);
}

export function decodeEmbedding(value: unknown): number[] {
  if (Array.isArray(value)) return value as number[];
  if (typeof value !== 'string' || !value.startsWith(QUANT_PREFIX)) return [];
  const bytes = base64ToBytes(value.slice(QUANT_PREFIX.length));
  const signed = new Int8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = new Array<number>(signed.length);
  for (let i = 0; i < signed.length; i++) out[i] = signed[i] / 127;
  return out;
}

/** Compact engine state for storage: embeddings become small base64 strings. */
export function encodeState(state: EngineState): EngineState {
  return {
    ...state,
    memories: state.memories.map((m: Memory) => ({ ...m, embedding: encodeEmbedding(m.embedding) as unknown as number[] })),
    meta: { ...state.meta, codec: 'q8' },
  };
}

/** Accept both the compact format and legacy plain float arrays. */
export function decodeState(state: EngineState): EngineState {
  return {
    ...state,
    memories: state.memories.map((m: Memory) => ({ ...m, embedding: decodeEmbedding(m.embedding) })),
  };
}

/**
 * Small append-only change set. The hot `retain` path persists one of these
 * instead of re-encoding the whole shard; a full snapshot periodically
 * compacts the journal.
 */
export interface StatePatch {
  memories?: Memory[];
  links?: MemoryLink[];
  deleteMemories?: string[];
}

export function encodePatch(patch: StatePatch): StatePatch {
  return {
    ...patch,
    memories: patch.memories?.map((m) => ({ ...m, embedding: encodeEmbedding(m.embedding) as unknown as number[] })),
  };
}

export function decodePatch(patch: StatePatch): StatePatch {
  return {
    ...patch,
    memories: patch.memories?.map((m) => ({ ...m, embedding: decodeEmbedding(m.embedding) })),
  };
}

export function applyStatePatch(state: EngineState, patch: StatePatch): EngineState {
  const removed = new Set(patch.deleteMemories ?? []);
  const byId = new Map<string, Memory>();
  for (const memory of state.memories) {
    if (!removed.has(memory.id)) byId.set(memory.id, memory);
  }
  for (const memory of patch.memories ?? []) {
    if (!removed.has(memory.id)) byId.set(memory.id, memory);
  }
  const links = state.links.slice();
  const knownLinks = new Set(links.map((l) => l.id));
  for (const link of patch.links ?? []) {
    if (!knownLinks.has(link.id)) {
      links.push(link);
      knownLinks.add(link.id);
    }
  }
  return { ...state, memories: [...byId.values()], links };
}
