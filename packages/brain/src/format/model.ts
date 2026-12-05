import { z } from "zod";

/**
 * Brain document types, inspired by DDD: each bounded context groups its
 * ubiquitous language, rules, model and use cases.
 */
export const DOC_TYPES = ["context", "term", "rule", "aggregate", "event", "use-case", "decision"] as const;
export type DocType = (typeof DOC_TYPES)[number];

/** Types that must belong to a bounded context. */
export const CONTEXTUAL_TYPES: readonly DocType[] = ["term", "rule", "aggregate", "event", "use-case"];

/**
 * draft     = not yet validated by a person (e.g. inferred from code)
 * confirmed = validated by a person
 * obsolete  = kept for history, no longer valid
 */
export const STATUSES = ["draft", "confirmed", "obsolete"] as const;
export type Status = (typeof STATUSES)[number];

/** Where the knowledge came from. */
export const ORIGINS = ["inferred", "user", "manual"] as const;
export type Origin = (typeof ORIGINS)[number];

export const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const slugSchema = z.string().regex(SLUG_RE, "use kebab-case: lowercase letters, digits and hyphens");

/**
 * Typed relations between documents, forming the brain's knowledge graph.
 * `from`/`to` say which document types each relation is meant for; other
 * combinations are allowed but reported as warnings. Every relation is
 * navigable in both directions (`inverse` names the reverse direction).
 */
export const RELATIONS = {
  applies_to: {
    inverse: "constrained_by",
    from: ["rule"],
    to: ["aggregate", "term", "use-case", "event"],
    hint: "What the rule constrains.",
  },
  uses: {
    inverse: "used_by",
    from: ["use-case"],
    to: ["aggregate", "rule", "term"],
    hint: "What the use case relies on.",
  },
  emits: {
    inverse: "emitted_by",
    from: ["aggregate", "use-case"],
    to: ["event"],
    hint: "Events produced.",
  },
  triggered_by: {
    inverse: "triggers",
    from: ["use-case"],
    to: ["event"],
    hint: "Events that start the use case.",
  },
  part_of: {
    inverse: "has_part",
    from: ["aggregate", "term"],
    to: ["aggregate"],
    hint: "Composition: this belongs to a larger aggregate.",
  },
  depends_on: {
    inverse: "depended_on_by",
    from: ["context"],
    to: ["context"],
    hint: "Context map: this context is downstream of (depends on) the target.",
  },
  decided_by: {
    inverse: "decides",
    from: ["context", "term", "rule", "aggregate", "event", "use-case"],
    to: ["decision"],
    hint: "The decision that explains this document.",
  },
  supersedes: {
    inverse: "superseded_by",
    from: [...DOC_TYPES],
    to: [...DOC_TYPES],
    hint: "Replaces an older (usually obsolete) document.",
  },
} as const satisfies Record<string, { inverse: string; from: readonly DocType[]; to: readonly DocType[]; hint: string }>;
export type RelationName = keyof typeof RELATIONS;
export const RELATION_NAMES = Object.keys(RELATIONS) as RelationName[];
export type Relations = Partial<Record<RelationName, string[]>>;

export const relationsSchema = z.partialRecord(z.enum(RELATION_NAMES as [RelationName, ...RelationName[]]), z.array(slugSchema));

export const frontmatterSchema = z.object({
  id: slugSchema,
  type: z.enum(DOC_TYPES),
  title: z.string().min(1),
  context: slugSchema.optional(),
  status: z.enum(STATUSES).default("draft"),
  origin: z.enum(ORIGINS).default("inferred"),
  /** Paths in the code repository that support the document (path[:line]). */
  evidence: z.array(z.string()).default([]),
  /** Ids of other brain documents. */
  related: z.array(slugSchema).default([]),
  /** Typed links to other documents (see RELATIONS). */
  relations: relationsSchema.optional(),
  updated_at: z.string().optional(),
});
export type Frontmatter = z.infer<typeof frontmatterSchema>;

/**
 * Every concept is a folder: `main.md` holds the frontmatter and a concise
 * description, `README.md` is the folder's generated index, and any other
 * Markdown file in the folder is a detail (examples, history, edge cases...).
 */
export const MAIN_FILE = "main.md";
export const INDEX_FILE = "README.md";
/** Soft limit for main.md: above it, validation suggests moving content to detail files. */
export const MAIN_WORD_TARGET = 500;

/** A supporting file in a concept folder (plain Markdown, no frontmatter). */
export interface DetailFile {
  /** File name without ".md" (kebab-case). */
  name: string;
  /** Path relative to the brain root. */
  path: string;
  /** First "# " heading, or the name. */
  title: string;
  body: string;
}

export interface BrainDocument {
  meta: Frontmatter;
  /** Body of main.md. */
  body: string;
  /** Path of main.md, relative to the brain root. */
  path: string;
  /** The concept folder, relative to the brain root. */
  dir: string;
  details: DetailFile[];
}

const TYPE_FOLDER: Record<DocType, string> = {
  context: "",
  term: "glossary",
  rule: "rules",
  aggregate: "model",
  event: "events",
  "use-case": "use-cases",
  decision: "",
};

/** Canonical folder of a concept inside the brain. */
export function dirFor(meta: Pick<Frontmatter, "id" | "type" | "context">): string {
  if (meta.type === "context") return `contexts/${meta.id}`;
  if (meta.type === "decision") return `decisions/${meta.id}`;
  if (!meta.context) throw new Error(`Documents of type "${meta.type}" need a context.`);
  return `contexts/${meta.context}/${TYPE_FOLDER[meta.type]}/${meta.id}`;
}

/** Canonical path of a concept's main.md. */
export function pathFor(meta: Pick<Frontmatter, "id" | "type" | "context">): string {
  return `${dirFor(meta)}/${MAIN_FILE}`;
}

/** Detail files worth considering for each type, when main.md grows. Suggestions only. */
export const DETAIL_SUGGESTIONS: Record<DocType, string[]> = {
  context: ["history", "integrations", "team-and-processes"],
  term: ["examples", "history"],
  rule: ["examples", "edge-cases", "history", "legal-basis"],
  aggregate: ["lifecycle", "invariants", "examples"],
  event: ["payload", "consumers"],
  "use-case": ["alternative-flows", "examples"],
  decision: ["alternatives-considered", "follow-ups"],
};

/** Words of a Markdown text, ignoring HTML comments (template hints). */
export function wordCount(markdown: string): number {
  return markdown.replace(/<!--[\s\S]*?-->/g, " ").match(/\S+/g)?.length ?? 0;
}

/** Expected sections in the body of each type (used by templates and validation). */
export const SECTIONS: Record<DocType, { title: string; hint: string }[]> = {
  context: [
    { title: "Purpose", hint: "Which business problem does this context solve?" },
    { title: "Responsibilities", hint: "What is decided here." },
    { title: "Out of scope", hint: "What looks like it belongs here but does not." },
    { title: "Relationships with other contexts", hint: "Who consumes / who supplies, and how." },
  ],
  term: [
    { title: "Definition", hint: "The business meaning, not the code meaning." },
    { title: "Synonyms and terms to avoid", hint: "Other words used for the same thing." },
    { title: "In the code", hint: "Classes, tables or fields that represent the term." },
  ],
  rule: [
    { title: "Rule", hint: "Short, verifiable statement." },
    { title: "Rationale", hint: "Why the rule exists (legal, financial, operational...)." },
    { title: "Examples and edge cases", hint: "Concrete situations, including exceptions." },
    { title: "Where it is enforced", hint: "Code paths or processes that guarantee the rule." },
  ],
  aggregate: [
    { title: "Description", hint: "What the aggregate represents." },
    { title: "Invariants", hint: "What must always be true." },
    { title: "Lifecycle", hint: "States and allowed transitions." },
    { title: "Composition", hint: "Internal entities and value objects." },
  ],
  event: [
    { title: "When it happens", hint: "The business fact the event represents." },
    { title: "Data", hint: "Information carried by the event." },
    { title: "Who reacts", hint: "Consumers and effects." },
  ],
  "use-case": [
    { title: "Actor and goal", hint: "Who starts it and what they want to achieve." },
    { title: "Main flow", hint: "Steps, in business language." },
    { title: "Rules involved", hint: "Links to rule documents." },
    { title: "Outcome", hint: "Final state and emitted events." },
  ],
  decision: [
    { title: "Context", hint: "The situation that required a decision." },
    { title: "Decision", hint: "What was decided." },
    { title: "Consequences", hint: "Gains, costs and resulting constraints." },
  ],
};

/** Relations a document of this type is expected to use. */
export function relationsFor(type: DocType): RelationName[] {
  return RELATION_NAMES.filter((r) => (RELATIONS[r].from as readonly DocType[]).includes(type));
}

/** Removes empty and duplicate entries; undefined when nothing is left. */
export function cleanRelations(relations: Relations | undefined): Relations | undefined {
  if (!relations) return undefined;
  const out: Relations = {};
  for (const r of RELATION_NAMES) {
    const ids = [...new Set(relations[r] ?? [])];
    if (ids.length) out[r] = ids;
  }
  return Object.keys(out).length ? out : undefined;
}

export function templateBody(type: DocType): string {
  return SECTIONS[type].map((s) => `## ${s.title}\n\n<!-- ${s.hint} -->\n`).join("\n");
}
