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
  updated_at: z.string().optional(),
});
export type Frontmatter = z.infer<typeof frontmatterSchema>;

export interface BrainDocument {
  meta: Frontmatter;
  body: string;
  /** Path relative to the brain root. */
  path: string;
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

/** Canonical path of a document inside the brain. */
export function pathFor(meta: Pick<Frontmatter, "id" | "type" | "context">): string {
  if (meta.type === "context") return `contexts/${meta.id}/README.md`;
  if (meta.type === "decision") return `decisions/${meta.id}.md`;
  if (!meta.context) throw new Error(`Documents of type "${meta.type}" need a context.`);
  return `contexts/${meta.context}/${TYPE_FOLDER[meta.type]}/${meta.id}.md`;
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

export function templateBody(type: DocType): string {
  return SECTIONS[type].map((s) => `## ${s.title}\n\n<!-- ${s.hint} -->\n`).join("\n");
}
