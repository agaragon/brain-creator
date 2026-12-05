import type { BrainDocument, DocType, Status } from "./format/model.js";
import { RELATIONS, RELATION_NAMES } from "./format/model.js";
import { evidencePath } from "./validate.js";

/**
 * The brain as a knowledge graph, derived from the documents on every read
 * (the Markdown files stay the only source of truth).
 *
 * Edges come from:
 * - typed `relations` (applies_to, emits, depends_on...);
 * - the untyped `related` list;
 * - membership: every contextual document is `in_context` of its context.
 * Evidence links documents to code files, which `byCode` searches.
 */

export type EdgeKind = "relation" | "related" | "membership";

export interface Edge {
  from: string;
  relation: string;
  to: string;
  kind: EdgeKind;
}

export interface NodeSummary {
  id: string;
  type: DocType;
  title: string;
  status: Status;
  context?: string;
}

/** An edge seen from one of its ends: `relation` reads from that end ("constrained_by" for an incoming applies_to). */
export interface Link extends NodeSummary {
  relation: string;
  direction: "out" | "in";
}

const INVERSE: Record<string, string> = {
  ...Object.fromEntries(RELATION_NAMES.map((r) => [r, RELATIONS[r].inverse])),
  related: "related",
  in_context: "contains",
};

export function summary(d: BrainDocument): NodeSummary {
  return { id: d.meta.id, type: d.meta.type, title: d.meta.title, status: d.meta.status, context: d.meta.context };
}

export class BrainGraph {
  readonly byId = new Map<string, BrainDocument>();
  readonly edges: Edge[] = [];
  private readonly out = new Map<string, Edge[]>();
  private readonly in = new Map<string, Edge[]>();

  constructor(readonly docs: BrainDocument[]) {
    for (const d of docs) this.byId.set(d.meta.id, d);
    for (const d of docs) {
      const from = d.meta.id;
      for (const r of RELATION_NAMES) for (const to of d.meta.relations?.[r] ?? []) this.add({ from, relation: r, to, kind: "relation" });
      for (const to of d.meta.related) this.add({ from, relation: "related", to, kind: "related" });
      if (d.meta.context && d.meta.type !== "context") this.add({ from, relation: "in_context", to: d.meta.context, kind: "membership" });
    }
  }

  private add(e: Edge): void {
    if (!this.byId.has(e.to) || e.to === e.from) return; // dangling links are reported by validation
    if (this.edges.some((x) => x.from === e.from && x.to === e.to && x.relation === e.relation)) return;
    this.edges.push(e);
    push(this.out, e.from, e);
    push(this.in, e.to, e);
  }

  /** Direct links of a document, in both directions, labelled from its point of view. */
  links(id: string, opts: { includeObsolete?: boolean } = {}): Link[] {
    const result: Link[] = [];
    const seen = new Set<string>();
    const visit = (e: Edge, other: string, direction: Link["direction"]) => {
      const doc = this.byId.get(other)!;
      if (doc.meta.status === "obsolete" && !opts.includeObsolete) return;
      const relation = direction === "out" ? e.relation : INVERSE[e.relation]!;
      const key = `${relation}|${other}`;
      if (seen.has(key)) return;
      seen.add(key);
      result.push({ ...summary(doc), relation, direction });
    };
    for (const e of this.out.get(id) ?? []) visit(e, e.to, "out");
    for (const e of this.in.get(id) ?? []) visit(e, e.from, "in");
    return result;
  }

  /**
   * Breadth-first neighbourhood of a document. Contexts reached along the way
   * are not expanded through their members (that would pull in whole
   * contexts), only through the context map (depends_on).
   */
  explore(id: string, opts: { depth?: number; includeObsolete?: boolean; maxNodes?: number } = {}) {
    const center = this.byId.get(id);
    if (!center) throw new Error(`Document not found: ${id}`);
    const depth = opts.depth ?? 1;
    const maxNodes = opts.maxNodes ?? 50;
    const distance = new Map<string, number>([[id, 0]]);
    const edges: Edge[] = [];
    let frontier = [id];
    let truncated = false;

    for (let level = 1; level <= depth && frontier.length; level++) {
      const next: string[] = [];
      for (const node of frontier) {
        const contextOnly = node !== id && this.byId.get(node)!.meta.type === "context";
        const incident = [...(this.out.get(node) ?? []), ...(this.in.get(node) ?? [])];
        for (const e of incident) {
          if (contextOnly && e.relation !== "depends_on") continue;
          const other = e.from === node ? e.to : e.from;
          const doc = this.byId.get(other)!;
          if (doc.meta.status === "obsolete" && !opts.includeObsolete && other !== id) continue;
          if (!distance.has(other)) {
            if (distance.size >= maxNodes) {
              truncated = true;
              continue;
            }
            distance.set(other, level);
            next.push(other);
          }
          if (!edges.includes(e)) edges.push(e);
        }
      }
      frontier = next;
    }

    return {
      center: summary(center),
      links: this.links(id, opts),
      nodes: [...distance].map(([n, d]) => ({ ...summary(this.byId.get(n)!), distance: d })),
      edges: edges.map(({ from, relation, to }) => ({ from, relation, to })),
      truncated,
    };
  }

  /**
   * Documents whose evidence points at a code path (a file, or any file under a
   * directory), plus the documents directly linked to them by typed relations:
   * what a change to that code may affect.
   */
  byCode(codePath: string, opts: { includeObsolete?: boolean } = {}) {
    const target = normalizePath(codePath);
    const matches: (NodeSummary & { evidence: string[] })[] = [];
    for (const d of this.docs) {
      if (d.meta.status === "obsolete" && !opts.includeObsolete) continue;
      const evidence = d.meta.evidence.filter((ev) => {
        const file = normalizePath(evidencePath(ev));
        return target === "" || file === target || file.startsWith(`${target}/`);
      });
      if (evidence.length) matches.push({ ...summary(d), evidence });
    }
    const matched = new Set(matches.map((m) => m.id));
    const linked = new Map<string, Link & { via: string }>();
    for (const m of matches) {
      for (const l of this.links(m.id, opts)) {
        if (matched.has(l.id) || l.relation === "in_context" || l.relation === "contains" || linked.has(l.id)) continue;
        linked.set(l.id, { ...l, via: m.id });
      }
    }
    return { path: target || ".", documents: matches, linked_documents: [...linked.values()] };
  }
}

function push(map: Map<string, Edge[]>, key: string, e: Edge): void {
  const list = map.get(key);
  if (list) list.push(e);
  else map.set(key, [e]);
}

function normalizePath(p: string): string {
  return p.trim().replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "").replace(/^\.$/, "");
}
