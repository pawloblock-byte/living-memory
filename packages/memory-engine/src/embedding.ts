export const EMBEDDING_DIM = 1536;

const STOPWORDS = new Set(
  (
    'a an the and or but if then than so of to in on at by for with from as is are was were be been being ' +
    'it its this that these those i you he she we they me my your our their do does did done have has had ' +
    'will would can could should may might must not no nor very just also into over under again more most ' +
    'about after before between during through because while both each few other some such only own same ' +
    'من في على إلى عن مع هذا هذه ذلك تلك هو هي هم أن إن كان كانت يكون التي الذي الذين ما لا لم لن قد كل بعض ' +
    'ثم أو و لكن إذا حتى بين عند بعد قبل خلال أيضا حيث كما وقد وكان وهو وهي'
  ).split(/\s+/),
);

export function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_+.-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function tokenize(text: string): string[] {
  return normalizeText(text)
    .split(/[\s_+./-]+/)
    .filter((t) => t.length >= 2 && !STOPWORDS.has(t));
}

export function tokenSet(text: string): Set<string> {
  return new Set(tokenize(text));
}

export function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 1;
  let inter = 0;
  const [small, large] = a.size < b.size ? [a, b] : [b, a];
  for (const t of small) if (large.has(t)) inter++;
  return inter / (a.size + b.size - inter);
}

function fnv1a(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/**
 * Deterministic, dependency-free embedding.
 *
 * It hashes word unigrams, bigrams and character trigrams into a fixed 1536-dim
 * space with a signed trick (the "hashing trick"). This is good enough for
 * local-first semantic recall, dedup and contradiction detection, and it runs
 * identically in the browser, Node, tests and offline. Production deployments
 * can swap in OpenAI / local embeddings through the `Embedder` interface.
 */
export function embed(text: string, dims = EMBEDDING_DIM): number[] {
  const vec = new Float32Array(dims);
  const tokens = tokenize(text);
  const grams: string[] = [];
  for (const t of tokens) grams.push(t);
  for (let i = 0; i < tokens.length - 1; i++) grams.push(tokens[i] + '_' + tokens[i + 1]);
  const compact = normalizeText(text).replace(/\s/g, '');
  const maxTrigrams = 4000;
  for (let i = 0; i < compact.length - 2 && i < maxTrigrams; i++) {
    grams.push(compact.slice(i, i + 3));
  }
  for (const g of grams) {
    if (!g) continue;
    const h = fnv1a(g);
    const idx = h % dims;
    const sign = (h >>> 31) & 1 ? 1 : -1;
    vec[idx] += sign * (1 + Math.log(1 + g.length));
  }
  let norm = 0;
  for (let i = 0; i < dims; i++) norm += vec[i] * vec[i];
  norm = Math.sqrt(norm) || 1;
  const out = new Array<number>(dims);
  for (let i = 0; i < dims; i++) out[i] = vec[i] / norm;
  return out;
}

export function cosine(a: number[], b: number[]): number {
  if (!a || !b || a.length === 0 || b.length === 0) return 0;
  const n = Math.min(a.length, b.length);
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < n; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

export interface Embedder {
  dims: number;
  embed(text: string): Promise<number[]> | number[];
}
