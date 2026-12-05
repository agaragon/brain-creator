import { promises as fs } from "node:fs";
import path from "node:path";
import { resolveInside, toPosix } from "./fs-utils.js";
import { parseMarkdown, stringifyMarkdown } from "./format/markdown.js";
import { AGENTS_MD, CLAUDE_MD, renderConventions } from "./format/self-description.js";
import { searchDocuments, type SearchOptions, type SearchResult } from "./search.js";
import {
  assertSupported,
  FORMAT_VERSION,
  isBrain,
  type Manifest,
  MANIFEST_FILE,
  readManifest,
  writeManifest,
} from "./format/manifest.js";
import {
  type BrainDocument,
  cleanRelations,
  type DocType,
  DOC_TYPES,
  type Frontmatter,
  frontmatterSchema,
  pathFor,
  type Status,
  templateBody,
} from "./format/model.js";

export interface DocFilter {
  type?: DocType;
  context?: string;
  status?: Status;
}

export interface LoadIssue {
  path: string;
  message: string;
}

/**
 * Brain persistence as Markdown files with YAML frontmatter.
 * The files are the source of truth; there is no database.
 */
export class BrainStore {
  constructor(readonly root: string) {}

  async exists(): Promise<boolean> {
    return isBrain(this.root);
  }

  /**
   * Creates the structure of an empty brain (idempotent). CONVENTIONS.md is
   * always regenerated; AGENTS.md and CLAUDE.md are only written if missing.
   */
  async init(project: string, description?: string): Promise<string[]> {
    const created: string[] = [];
    for (const dir of ["contexts", "decisions"]) {
      await fs.mkdir(path.join(this.root, dir), { recursive: true });
    }
    if (!(await readManifest(this.root))) {
      await writeManifest(this.root, {
        format: FORMAT_VERSION,
        project,
        description: description ?? "",
        created_at: new Date().toISOString().slice(0, 10),
      });
      created.push(MANIFEST_FILE);
    }
    const files: [string, string, boolean][] = [
      ["CONVENTIONS.md", renderConventions(), true],
      ["AGENTS.md", AGENTS_MD, false],
      ["CLAUDE.md", CLAUDE_MD, false],
    ];
    for (const [name, content, overwrite] of files) {
      const abs = path.join(this.root, name);
      const existed = await fileExists(abs);
      if (existed && !overwrite) continue;
      await fs.writeFile(abs, content, "utf8");
      if (!existed) created.push(name);
    }
    const hadIndex = await fileExists(path.join(this.root, "README.md"));
    await this.rebuildIndex();
    if (!hadIndex) created.push("README.md");
    return created;
  }

  async loadAll(): Promise<{ docs: BrainDocument[]; issues: LoadIssue[] }> {
    const docs: BrainDocument[] = [];
    const issues: LoadIssue[] = [];
    const files = [
      ...(await listMarkdown(path.join(this.root, "contexts"))),
      ...(await listMarkdown(path.join(this.root, "decisions"))),
    ];
    for (const file of files) {
      const rel = toPosix(path.relative(this.root, file));
      const { data, body } = parseMarkdown(await fs.readFile(file, "utf8"));
      if (data === undefined) {
        issues.push({ path: rel, message: "file has no YAML frontmatter" });
        continue;
      }
      const parsed = frontmatterSchema.safeParse(data);
      if (!parsed.success) {
        issues.push({
          path: rel,
          message: parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; "),
        });
        continue;
      }
      docs.push({ meta: parsed.data, body, path: rel });
    }
    docs.sort((a, b) => a.path.localeCompare(b.path));
    return { docs, issues };
  }

  async list(filter: DocFilter = {}): Promise<BrainDocument[]> {
    const { docs } = await this.loadAll();
    return docs.filter(
      (d) =>
        (!filter.type || d.meta.type === filter.type) &&
        (!filter.context ||
          d.meta.context === filter.context ||
          (d.meta.type === "context" && d.meta.id === filter.context)) &&
        (!filter.status || d.meta.status === filter.status),
    );
  }

  async get(id: string): Promise<BrainDocument | undefined> {
    const { docs } = await this.loadAll();
    return docs.find((d) => d.meta.id === id);
  }

  /**
   * Creates or updates a document. If the id already exists at another path
   * (e.g. it moved to another context), the old file is removed.
   */
  async save(input: Omit<Frontmatter, "updated_at"> & { body?: string }): Promise<BrainDocument> {
    await this.readManifest(); // only writes into an initialized brain of a supported format
    const { body: newBody, ...rest } = input;
    const meta = frontmatterSchema.parse({ ...rest, updated_at: new Date().toISOString().slice(0, 10) });
    if (meta.type === "context" || meta.type === "decision") delete meta.context;
    meta.related = [...new Set(meta.related)];
    meta.relations = cleanRelations(meta.relations);
    if (!meta.relations) delete meta.relations;
    const rel = pathFor(meta);
    const existing = await this.get(meta.id);
    if (existing && existing.meta.type !== meta.type) {
      throw new Error(`A document "${meta.id}" of type "${existing.meta.type}" already exists. Ids are unique in the brain.`);
    }
    const body = newBody?.trim() ? newBody : existing?.body ?? templateBody(meta.type);
    const abs = resolveInside(this.root, rel);
    await fs.mkdir(path.dirname(abs), { recursive: true });
    await fs.writeFile(abs, stringifyMarkdown(meta, body), "utf8");
    if (existing && existing.path !== rel) {
      await fs.rm(resolveInside(this.root, existing.path), { force: true });
    }
    await this.rebuildIndex();
    return { meta, body, path: rel };
  }

  async setStatus(id: string, status: Status, origin?: Frontmatter["origin"]): Promise<BrainDocument> {
    const doc = await this.get(id);
    if (!doc) throw new Error(`Document not found: ${id}`);
    return this.save({ ...doc.meta, status, origin: origin ?? doc.meta.origin, body: doc.body });
  }

  /** Ranked search (see search.ts); statistics are computed over the whole brain. */
  async search(query: string, opts: SearchOptions = {}): Promise<SearchResult> {
    const { docs } = await this.loadAll();
    return searchDocuments(docs, query, opts);
  }

  async readManifest(): Promise<Manifest> {
    const m = await readManifest(this.root);
    if (!m) throw new Error(`Not a brain (no ${MANIFEST_FILE}): ${this.root}`);
    assertSupported(m);
    return m;
  }

  /** Regenerates README.md, the human-navigable index. */
  async rebuildIndex(): Promise<void> {
    const { project, description } = await this.readManifest();
    const { docs } = await this.loadAll();
    await fs.writeFile(path.join(this.root, "README.md"), renderIndex(project, description, docs), "utf8");
  }
}

function renderIndex(project: string, description: string | undefined, docs: BrainDocument[]): string {
  const lines = [
    `# Brain: ${project}`,
    "",
    description?.trim() || "_Source of truth about this project's domain and business rules._",
    "",
    "> Generated index. Edit the documents, not this file. Format: [CONVENTIONS.md](CONVENTIONS.md).",
    "",
    "Legend: ✅ confirmed · 📝 draft (needs validation) · 🗄️ obsolete",
    "",
  ];
  const icon = (s: Status) => (s === "confirmed" ? "✅" : s === "draft" ? "📝" : "🗄️");
  const link = (d: BrainDocument) => `- ${icon(d.meta.status)} [${d.meta.title}](${d.path}) \`${d.meta.id}\``;

  const contexts = docs.filter((d) => d.meta.type === "context");
  lines.push("## Bounded contexts", "");
  if (contexts.length === 0) lines.push("_No contexts yet._", "");
  else lines.push(...renderContextMap(contexts), "");
  for (const c of contexts) {
    lines.push(`### [${c.meta.title}](${c.path}) ${icon(c.meta.status)}`, "");
    for (const type of DOC_TYPES) {
      if (type === "context" || type === "decision") continue;
      const items = docs.filter((d) => d.meta.type === type && d.meta.context === c.meta.id);
      if (items.length === 0) continue;
      lines.push(`**${type}**`, "", ...items.map(link), "");
    }
  }
  const orphans = docs.filter((d) => d.meta.context && !contexts.some((c) => c.meta.id === d.meta.context));
  if (orphans.length) lines.push("## Without a registered context", "", ...orphans.map(link), "");
  const decisions = docs.filter((d) => d.meta.type === "decision");
  if (decisions.length) lines.push("## Decisions", "", ...decisions.map(link), "");
  return lines.join("\n");
}

/** Mermaid diagram of the contexts and their `depends_on` relations (downstream --> upstream). */
function renderContextMap(contexts: BrainDocument[]): string[] {
  const node = new Map(contexts.map((c, i) => [c.meta.id, `c${i}`]));
  const label = (t: string) => t.replace(/"/g, "#quot;");
  const lines = ["```mermaid", "flowchart LR"];
  for (const c of contexts) lines.push(`  ${node.get(c.meta.id)}["${label(c.meta.title)}"]`);
  for (const c of contexts) {
    for (const up of c.meta.relations?.depends_on ?? []) {
      if (node.has(up)) lines.push(`  ${node.get(c.meta.id)} -->|depends on| ${node.get(up)}`);
    }
  }
  lines.push("```");
  return lines;
}

async function fileExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function listMarkdown(dir: string): Promise<string[]> {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const e of entries) {
    if (e.name.startsWith(".")) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...(await listMarkdown(full)));
    else if (e.name.endsWith(".md")) out.push(full);
  }
  return out;
}
