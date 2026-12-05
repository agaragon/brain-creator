import { promises as fs } from "node:fs";
import path from "node:path";
import { resolveInside, toPosix } from "./fs-utils.js";
import { firstHeading, humanize, parseMarkdown, stringifyMarkdown } from "./format/markdown.js";
import { BrainGraph } from "./graph.js";
import { renderConceptIndex, renderRootIndex } from "./indexes.js";
import { AGENTS_MD, CLAUDE_MD, renderConventions } from "./format/self-description.js";
import { searchDocuments, type SearchOptions, type SearchResult } from "./search.js";
import {
  assertSupported,
  FORMAT_VERSION,
  isBrain,
  type Manifest,
  OutdatedFormatError,
  MANIFEST_FILE,
  readManifest,
  writeManifest,
} from "./format/manifest.js";
import {
  type BrainDocument,
  cleanRelations,
  type DetailFile,
  dirFor,
  type DocType,
  type Frontmatter,
  frontmatterSchema,
  INDEX_FILE,
  MAIN_FILE,
  slugSchema,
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

export interface InitResult {
  created: string[];
  /** Present when an older format was upgraded. */
  upgraded?: { from: number; to: number; moved: string[]; note: string };
}

const RESERVED_DETAIL_NAMES = new Set(["main", "readme"]);

/**
 * Brain persistence as Markdown files with YAML frontmatter, one folder per
 * concept. The files are the source of truth; there is no database.
 */
export class BrainStore {
  constructor(readonly root: string) {}

  async exists(): Promise<boolean> {
    return isBrain(this.root);
  }

  /**
   * Creates the structure of an empty brain, or upgrades one in an older
   * format (idempotent). CONVENTIONS.md is always regenerated; AGENTS.md and
   * CLAUDE.md are only written if missing (or, for AGENTS.md, on an upgrade).
   */
  async init(project: string, description?: string): Promise<InitResult> {
    const created: string[] = [];
    let upgraded: InitResult["upgraded"];
    for (const dir of ["contexts", "decisions"]) {
      await fs.mkdir(path.join(this.root, dir), { recursive: true });
    }
    const manifest = await readManifest(this.root);
    if (!manifest) {
      await writeManifest(this.root, {
        format: FORMAT_VERSION,
        project,
        description: description ?? "",
        created_at: new Date().toISOString().slice(0, 10),
      });
      created.push(MANIFEST_FILE);
    } else {
      assertSupported(manifest);
      if (manifest.format < FORMAT_VERSION) {
        const moved = await this.upgradeToFolders();
        await writeManifest(this.root, { ...manifest, format: FORMAT_VERSION });
        await fs.writeFile(path.join(this.root, "AGENTS.md"), AGENTS_MD, "utf8");
        upgraded = {
          from: manifest.format,
          to: FORMAT_VERSION,
          moved,
          note:
            "Every document now lives in its own folder (main.md). AGENTS.md was rewritten for the new format: if it " +
            "had been customized, restore those parts from the diff. Review and submit the result as a pull request.",
        };
      }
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
    const hadIndex = await fileExists(path.join(this.root, INDEX_FILE));
    await this.rebuildIndex();
    if (!hadIndex) created.push(INDEX_FILE);
    return upgraded ? { created, upgraded } : { created };
  }

  /** Format 1 → 2: `x.md` becomes `x/main.md`; a context's `README.md` becomes `main.md`. */
  private async upgradeToFolders(): Promise<string[]> {
    const moved: string[] = [];
    const files = [
      ...(await listMarkdown(path.join(this.root, "contexts"))),
      ...(await listMarkdown(path.join(this.root, "decisions"))),
    ];
    for (const file of files) {
      const { data } = parseMarkdown(await fs.readFile(file, "utf8"));
      if (data === undefined) continue; // not a document; validation will report it
      const name = path.basename(file);
      if (name === MAIN_FILE) continue;
      const target =
        name === INDEX_FILE
          ? path.join(path.dirname(file), MAIN_FILE)
          : path.join(path.dirname(file), name.replace(/\.md$/, ""), MAIN_FILE);
      if (await fileExists(target)) continue;
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.rename(file, target);
      moved.push(`${toPosix(path.relative(this.root, file))} → ${toPosix(path.relative(this.root, target))}`);
    }
    return moved;
  }

  async loadAll(): Promise<{ docs: BrainDocument[]; issues: LoadIssue[] }> {
    const manifest = await readManifest(this.root).catch(() => undefined);
    if (manifest && manifest.format < FORMAT_VERSION) throw new OutdatedFormatError(manifest.format);
    const docs: BrainDocument[] = [];
    const issues: LoadIssue[] = [];
    for (const top of ["contexts", "decisions"]) await this.walk(path.join(this.root, top), docs, issues);
    docs.sort((a, b) => a.path.localeCompare(b.path));
    return { docs, issues };
  }

  private async walk(dir: string, docs: BrainDocument[], issues: LoadIssue[]): Promise<void> {
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    const relDir = toPosix(path.relative(this.root, dir));
    const markdown = entries.filter((e) => e.isFile() && e.name.endsWith(".md") && e.name.toLowerCase() !== "readme.md");
    const main = markdown.find((e) => e.name === MAIN_FILE);

    if (main) {
      const mainRel = `${relDir}/${MAIN_FILE}`;
      const { data, body } = parseMarkdown(await fs.readFile(path.join(dir, MAIN_FILE), "utf8"));
      const parsed = data === undefined ? undefined : frontmatterSchema.safeParse(data);
      if (!parsed) issues.push({ path: mainRel, message: "main.md has no YAML frontmatter" });
      else if (!parsed.success) {
        issues.push({
          path: mainRel,
          message: parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; "),
        });
      } else {
        const details: DetailFile[] = [];
        for (const e of markdown) {
          if (e.name === MAIN_FILE) continue;
          const text = await fs.readFile(path.join(dir, e.name), "utf8");
          const name = e.name.replace(/\.md$/, "");
          details.push({ name, path: `${relDir}/${e.name}`, title: firstHeading(text) ?? humanize(name), body: text });
        }
        docs.push({ meta: parsed.data, body, path: mainRel, dir: relDir, details });
      }
    } else {
      for (const e of markdown) {
        issues.push({
          path: `${relDir}/${e.name}`,
          message: `not inside a concept folder: every document is a folder with a ${MAIN_FILE} (e.g. ${e.name.replace(/\.md$/, "")}/${MAIN_FILE})`,
        });
      }
    }
    for (const e of entries) {
      if (e.isDirectory() && !e.name.startsWith(".")) await this.walk(path.join(dir, e.name), docs, issues);
    }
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

  private async require(id: string): Promise<BrainDocument> {
    const doc = await this.get(id);
    if (!doc) throw new Error(`Document not found: ${id}`);
    return doc;
  }

  /**
   * Creates or updates a concept's main.md. If the concept already exists in
   * another folder (e.g. it moved to another context), the whole folder moves,
   * details included.
   */
  async save(input: Omit<Frontmatter, "updated_at"> & { body?: string }): Promise<BrainDocument> {
    await this.readManifest(); // only writes into an initialized brain of a supported format
    const { body: newBody, ...rest } = input;
    const meta = frontmatterSchema.parse({ ...rest, updated_at: new Date().toISOString().slice(0, 10) });
    if (meta.type === "context" || meta.type === "decision") delete meta.context;
    meta.related = [...new Set(meta.related)];
    meta.relations = cleanRelations(meta.relations);
    if (!meta.relations) delete meta.relations;
    const dir = dirFor(meta);
    const existing = await this.get(meta.id);
    if (existing && existing.meta.type !== meta.type) {
      throw new Error(`A document "${meta.id}" of type "${existing.meta.type}" already exists. Ids are unique in the brain.`);
    }
    const body = newBody?.trim() ? newBody : existing?.body ?? templateBody(meta.type);
    const absDir = resolveInside(this.root, dir);
    if (existing && existing.dir !== dir) {
      if (await fileExists(path.join(absDir, MAIN_FILE))) throw new Error(`Cannot move "${meta.id}": ${dir} already holds a concept.`);
      await fs.mkdir(path.dirname(absDir), { recursive: true });
      await fs.rename(resolveInside(this.root, existing.dir), absDir);
    }
    await fs.mkdir(absDir, { recursive: true });
    await fs.writeFile(path.join(absDir, MAIN_FILE), stringifyMarkdown(meta, body), "utf8");
    await this.rebuildIndex();
    return this.require(meta.id);
  }

  async setStatus(id: string, status: Status, origin?: Frontmatter["origin"]): Promise<BrainDocument> {
    const doc = await this.require(id);
    return this.save({ ...doc.meta, status, origin: origin ?? doc.meta.origin, body: doc.body });
  }

  /** Creates or replaces a detail file (`<name>.md`) in a concept folder. */
  async saveDetail(id: string, name: string, title: string, body: string): Promise<DetailFile> {
    await this.readManifest();
    const slug = slugSchema.safeParse(name);
    if (!slug.success || RESERVED_DETAIL_NAMES.has(name)) {
      throw new Error(`Invalid detail name "${name}": use kebab-case, not "main" or "readme".`);
    }
    const doc = await this.require(id);
    const content = body.trim().replace(/^#\s.*\n*/, ""); // the title is written from `title`
    await fs.writeFile(resolveInside(this.root, `${doc.dir}/${name}.md`), `# ${title.trim()}\n\n${content}\n`, "utf8");
    await this.rebuildIndex();
    return (await this.require(id)).details.find((d) => d.name === name)!;
  }

  async getDetail(id: string, name: string): Promise<DetailFile> {
    const doc = await this.require(id);
    const detail = doc.details.find((d) => d.name === name);
    if (!detail) throw new Error(`"${id}" has no detail "${name}". Details: ${doc.details.map((d) => d.name).join(", ") || "none"}.`);
    return detail;
  }

  async deleteDetail(id: string, name: string): Promise<string> {
    const detail = await this.getDetail(id, name);
    await fs.rm(resolveInside(this.root, detail.path));
    await this.rebuildIndex();
    return detail.path;
  }

  /** Ranked search over main documents and details (see search.ts). */
  async search(query: string, opts: SearchOptions = {}): Promise<SearchResult> {
    const { docs } = await this.loadAll();
    return searchDocuments(docs, query, opts);
  }

  async readManifest(): Promise<Manifest> {
    const m = await readManifest(this.root);
    if (!m) throw new Error(`Not a brain (no ${MANIFEST_FILE}): ${this.root}`);
    assertSupported(m);
    if (m.format < FORMAT_VERSION) throw new OutdatedFormatError(m.format);
    return m;
  }

  /** Regenerates the indexes: the brain's README.md and one README.md per concept folder (written only if changed). */
  async rebuildIndex(): Promise<void> {
    const { project, description } = await this.readManifest();
    const { docs } = await this.loadAll();
    await writeIfChanged(path.join(this.root, INDEX_FILE), renderRootIndex(project, description, docs));
    const graph = new BrainGraph(docs);
    for (const d of docs) await writeIfChanged(resolveInside(this.root, `${d.dir}/${INDEX_FILE}`), renderConceptIndex(d, graph));
  }
}

async function writeIfChanged(file: string, content: string): Promise<void> {
  const current = await fs.readFile(file, "utf8").catch(() => undefined);
  if (current !== content) await fs.writeFile(file, content, "utf8");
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
