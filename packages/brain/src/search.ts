import type { BrainDocument, DetailFile, DocType, Status } from "./format/model.js";

/**
 * Lexical search tuned for a brain: tens to a few hundred documents, written
 * in any language, queried by agents.
 *
 * - BM25 ranking, with the id and title weighing more than the body.
 * - Tolerant word matching: "orders" finds "order", "cancel" finds "cancellation".
 * - The glossary is the synonym dictionary: a query mentioning a term (or one of
 *   its synonyms) is expanded with the others, at half weight.
 * - Confirmed documents rank above drafts; obsolete ones are left out unless asked.
 * - A concept's main.md and each of its detail files are searched separately; a
 *   concept appears once, through its best-matching file.
 */

export interface SearchOptions {
  type?: DocType;
  context?: string;
  includeObsolete?: boolean;
  limit?: number;
}

export interface SearchHit {
  doc: BrainDocument;
  /** The detail file that matched best, when it was not main.md. */
  detail?: DetailFile;
  /** Other files of the concept that also matched ("main" or detail names). */
  also_in: string[];
  score: number;
  excerpt: string;
  /** Query (or expansion) words found in the document. */
  matched: string[];
}

export interface SearchResult {
  hits: SearchHit[];
  /** Synonyms from the glossary added to the query. */
  expanded_with: string[];
}

const K1 = 1.2;
const B = 0.75;
const TITLE_WEIGHT = 3;
const EXPANSION_WEIGHT = 0.5;
const STATUS_WEIGHT: Record<Status, number> = { confirmed: 1.2, draft: 1, obsolete: 0.5 };
const SYNONYMS_SECTION = "Synonyms and terms to avoid";
/** Details rank slightly below main.md on equal matches: main.md is the entry point. */
const DETAIL_WEIGHT = 0.8;

interface Indexed {
  doc: BrainDocument;
  detail?: DetailFile;
  text: string;
  title: Map<string, number>;
  body: Map<string, number>;
  length: number;
}

export function searchDocuments(all: BrainDocument[], query: string, opts: SearchOptions = {}): SearchResult {
  const queryTerms = unique(tokenize(query));
  if (!queryTerms.length) return { hits: [], expanded_with: [] };
  const { concepts, phrases } = expand(all, queryTerms);
  const allTerms = unique(concepts.flatMap((c) => c.map((a) => a.term)));

  // statistics over the whole brain, so that filters do not change the ranking
  const index = all.flatMap((d) => [indexDoc(d), ...d.details.map((x) => indexDetail(d, x))]);
  const avgLength = index.reduce((n, d) => n + d.length, 0) / Math.max(index.length, 1);
  const df = new Map(allTerms.map((term) => [term, index.filter((d) => tf(d, term) > 0).length]));

  const best = new Map<string, SearchHit>();
  const matchedFiles = new Map<string, string[]>();
  for (const d of index) {
    const { meta } = d.doc;
    if (opts.type && meta.type !== opts.type) continue;
    if (opts.context && meta.context !== opts.context && !(meta.type === "context" && meta.id === opts.context)) continue;
    if (meta.status === "obsolete" && !opts.includeObsolete) continue;

    // each query word is a concept: the word itself or one of its synonyms; only the best alternative counts
    let score = 0;
    const matched: string[] = [];
    let covered = 0;
    for (const alternatives of concepts) {
      let best = 0;
      for (const { term, weight } of alternatives) {
        const f = tf(d, term);
        if (!f) continue;
        const n = df.get(term)!;
        const idf = Math.log(1 + (index.length - n + 0.5) / (n + 0.5));
        best = Math.max(best, weight * idf * ((f * (K1 + 1)) / (f + K1 * (1 - B + (B * d.length) / avgLength))));
        if (!matched.includes(term)) matched.push(term);
      }
      score += best;
      if (best) covered++;
    }
    if (!score) continue;
    const coverage = covered / concepts.length;
    score *= (0.5 + 0.5 * coverage) * STATUS_WEIGHT[meta.status] * (d.detail ? DETAIL_WEIGHT : 1);
    const file = d.detail?.name ?? "main";
    matchedFiles.set(meta.id, [...(matchedFiles.get(meta.id) ?? []), file]);
    const current = best.get(meta.id);
    if (!current || score > current.score) {
      best.set(meta.id, { doc: d.doc, detail: d.detail, also_in: [], score: round(score), excerpt: excerpt(d.text, matched), matched });
    }
  }
  const hits = [...best.values()].map((h) => ({
    ...h,
    also_in: matchedFiles.get(h.doc.meta.id)!.filter((f) => f !== (h.detail?.name ?? "main")),
  }));
  hits.sort((a, b) => b.score - a.score || a.doc.meta.id.localeCompare(b.doc.meta.id));
  return { hits: hits.slice(0, opts.limit ?? 10), expanded_with: phrases };
}

// ------------------------------------------------------------------ text

export function normalize(s: string): string {
  return s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
}

export function tokenize(s: string): string[] {
  return normalize(s).match(/[\p{L}\p{N}]+/gu)?.filter((t) => t.length > 1) ?? [];
}

/** Exact match, a word starting with the query ("cancel" → "cancellation"), or a short inflection ("orders" → "order"). */
export function wordMatches(queryTerm: string, word: string): boolean {
  if (word === queryTerm) return true;
  if (queryTerm.length >= 4 && word.startsWith(queryTerm)) return true;
  return word.length >= 4 && queryTerm.startsWith(word) && queryTerm.length - word.length <= 2;
}

function stripComments(body: string): string {
  return body.replace(/<!--[\s\S]*?-->/g, " ");
}

function counts(tokens: string[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const t of tokens) m.set(t, (m.get(t) ?? 0) + 1);
  return m;
}

function indexDoc(doc: BrainDocument): Indexed {
  const titleTokens = [...tokenize(doc.meta.id), ...tokenize(doc.meta.title)];
  const bodyTokens = tokenize(stripComments(doc.body));
  return { doc, text: doc.body, title: counts(titleTokens), body: counts(bodyTokens), length: titleTokens.length + bodyTokens.length };
}

function indexDetail(doc: BrainDocument, detail: DetailFile): Indexed {
  const text = detail.body.replace(/^#\s.*$/m, ""); // the heading is the title
  const titleTokens = [...tokenize(detail.title), ...tokenize(doc.meta.title)];
  const bodyTokens = tokenize(stripComments(text));
  return { doc, detail, text, title: counts(titleTokens), body: counts(bodyTokens), length: titleTokens.length + bodyTokens.length };
}

function tf(d: Indexed, term: string): number {
  let f = 0;
  for (const [w, n] of d.title) if (wordMatches(term, w)) f += TITLE_WEIGHT * n;
  for (const [w, n] of d.body) if (wordMatches(term, w)) f += n;
  return f;
}

function excerpt(body: string, terms: string[]): string {
  const text = stripComments(body).normalize("NFC");
  // per-character normalization keeps indexes aligned with the original text
  const norm = Array.from(text, (c) => {
    const n = normalize(c);
    return n.length === c.length ? n : c.toLowerCase();
  }).join("");
  let idx = 0;
  for (const m of norm.matchAll(/[\p{L}\p{N}]+/gu)) {
    if (terms.some((t) => wordMatches(t, m[0]))) {
      idx = m.index;
      break;
    }
  }
  const start = Math.max(0, idx - 80);
  return text.slice(start, start + 240).replace(/\s+/g, " ").trim();
}

// -------------------------------------------------------------- synonyms

/** Groups of equivalent phrases taken from the glossary: the term's title, its id and its listed synonyms. */
export function synonymGroups(docs: BrainDocument[]): string[][] {
  const groups: string[][] = [];
  for (const d of docs) {
    if (d.meta.type !== "term" || d.meta.status === "obsolete") continue;
    const phrases = [d.meta.title, d.meta.id.replace(/-/g, " "), ...parseSynonyms(section(d.body, SYNONYMS_SECTION))];
    const seen = new Set<string>();
    const group = phrases.filter((p) => {
      const key = tokenize(p).join(" ");
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    if (group.length > 1) groups.push(group);
  }
  return groups;
}

function section(body: string, title: string): string {
  const lines = stripComments(body).split("\n");
  const start = lines.findIndex((l) => /^##\s/.test(l) && l.replace(/^##\s+/, "").trim().toLowerCase() === title.toLowerCase());
  if (start < 0) return "";
  const end = lines.findIndex((l, i) => i > start && /^##\s/.test(l));
  return lines.slice(start + 1, end < 0 ? undefined : end).join("\n");
}

function parseSynonyms(text: string): string[] {
  return text
    .split(/\n|[,;]/)
    .map((s) =>
      s
        .replace(/^\s*(?:[-*+]|\d+\.)\s+/, "")
        .replace(/^[^:]{1,25}:\s*/, "") // "Avoid: client"
        .replace(/\([^)]*\)/g, "") // explanations in parentheses
        .replace(/[*_`"]/g, "")
        .trim(),
    )
    .filter((s) => s && s.split(/\s+/).length <= 4);
}

interface Alternative {
  term: string;
  weight: number;
}

/** One concept per query word: the word (weight 1) plus the words of its glossary synonyms (half weight). */
function expand(docs: BrainDocument[], queryTerms: string[]): { concepts: Alternative[][]; phrases: string[] } {
  const related = (a: string, b: string) => wordMatches(a, b) || wordMatches(b, a);
  const concepts: Alternative[][] = queryTerms.map((term) => [{ term, weight: 1 }]);
  const phrases: string[] = [];
  for (const group of synonymGroups(docs)) {
    // the query words that mention this group (all the words of one of its phrases must be in the query)
    const triggers = new Set<number>();
    for (const p of group) {
      const words = tokenize(p);
      const hits = words.map((w) => queryTerms.findIndex((q) => related(q, w)));
      if (words.length && hits.every((i) => i >= 0)) hits.forEach((i) => triggers.add(i));
    }
    if (!triggers.size) continue;
    for (const p of group) {
      const fresh = tokenize(p).filter((t) => !queryTerms.some((q) => related(q, t)));
      if (!fresh.length) continue;
      if (!phrases.includes(p)) phrases.push(p);
      for (const i of triggers) {
        for (const term of fresh) if (!concepts[i]!.some((a) => a.term === term)) concepts[i]!.push({ term, weight: EXPANSION_WEIGHT });
      }
    }
  }
  return { concepts, phrases };
}

function unique<T>(xs: T[]): T[] {
  return [...new Set(xs)];
}

function round(n: number): number {
  return Math.round(n * 1000) / 1000;
}
