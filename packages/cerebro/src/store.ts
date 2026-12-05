import { promises as fs } from "node:fs";
import path from "node:path";
import { resolveInside, toPosix } from "./fs-utils.js";
import { parseMarkdown, stringifyMarkdown } from "./formato/markdown.js";
import { AGENTS_MD, CLAUDE_MD, renderConvencoes } from "./formato/autodescricao.js";
import {
  assertSupported,
  FORMAT_VERSION,
  isBrain,
  type Manifest,
  MANIFEST_FILE,
  readManifest,
  writeManifest,
} from "./formato/manifesto.js";
import {
  type BrainDocument,
  type DocType,
  DOC_TYPES,
  type Frontmatter,
  frontmatterSchema,
  pathFor,
  type Status,
  templateBody,
} from "./formato/model.js";

export interface DocFilter {
  tipo?: DocType;
  contexto?: string;
  status?: Status;
}

export interface LoadIssue {
  path: string;
  mensagem: string;
}

/**
 * Persistência do cérebro em arquivos Markdown com frontmatter YAML.
 * Os arquivos são a fonte da verdade; não há banco de dados.
 */
export class BrainStore {
  constructor(readonly root: string) {}

  async exists(): Promise<boolean> {
    return isBrain(this.root);
  }

  /**
   * Cria a estrutura de um cérebro vazio (idempotente). Os arquivos de
   * autodescrição (CONVENCOES.md, AGENTS.md) são sempre regenerados.
   */
  async init(projeto: string, descricao?: string): Promise<string[]> {
    const created: string[] = [];
    for (const dir of ["contextos", "decisoes"]) {
      await fs.mkdir(path.join(this.root, dir), { recursive: true });
    }
    if (!(await readManifest(this.root))) {
      await writeManifest(this.root, {
        formato: FORMAT_VERSION,
        projeto,
        descricao: descricao ?? "",
        criado_em: new Date().toISOString().slice(0, 10),
      });
      created.push(MANIFEST_FILE);
    }
    const files: [string, string, boolean][] = [
      ["CONVENCOES.md", renderConvencoes(), true],
      ["AGENTS.md", AGENTS_MD, false],
      ["CLAUDE.md", CLAUDE_MD, false],
    ];
    for (const [name, content, overwrite] of files) {
      const abs = path.join(this.root, name);
      if (!overwrite && (await fileExists(abs))) continue;
      const before = await fileExists(abs);
      await fs.writeFile(abs, content, "utf8");
      if (!before) created.push(name);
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
      ...(await listMarkdown(path.join(this.root, "contextos"))),
      ...(await listMarkdown(path.join(this.root, "decisoes"))),
    ];
    for (const file of files) {
      const rel = toPosix(path.relative(this.root, file));
      const text = await fs.readFile(file, "utf8");
      const { data, body } = parseMarkdown(text);
      if (data === undefined) {
        issues.push({ path: rel, mensagem: "arquivo sem frontmatter YAML" });
        continue;
      }
      const parsed = frontmatterSchema.safeParse(data);
      if (!parsed.success) {
        issues.push({
          path: rel,
          mensagem: parsed.error.issues
            .map((i) => `${i.path.join(".") || "(raiz)"}: ${i.message}`)
            .join("; "),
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
        (!filter.tipo || d.meta.tipo === filter.tipo) &&
        (!filter.contexto || d.meta.contexto === filter.contexto ||
          (d.meta.tipo === "contexto" && d.meta.id === filter.contexto)) &&
        (!filter.status || d.meta.status === filter.status),
    );
  }

  async get(id: string): Promise<BrainDocument | undefined> {
    const { docs } = await this.loadAll();
    return docs.find((d) => d.meta.id === id);
  }

  /**
   * Cria ou atualiza um documento. Se o id já existe com outro caminho
   * (ex.: mudou de contexto), o arquivo antigo é removido.
   */
  async save(input: Omit<Frontmatter, "atualizado_em"> & { corpo?: string }): Promise<BrainDocument> {
    await this.readManifest(); // só escreve em um cérebro inicializado e de formato suportado
    const { corpo, ...rest } = input;
    const meta = frontmatterSchema.parse({
      ...rest,
      atualizado_em: new Date().toISOString().slice(0, 10),
    });
    if (meta.tipo === "contexto" || meta.tipo === "decisao") delete meta.contexto;
    const rel = pathFor(meta);
    const existing = await this.get(meta.id);
    if (existing && existing.meta.tipo !== meta.tipo) {
      throw new Error(
        `Já existe um documento "${meta.id}" do tipo "${existing.meta.tipo}". Ids são únicos no cérebro.`,
      );
    }
    const body = corpo?.trim() ? corpo : existing?.body ?? templateBody(meta.tipo);
    const abs = resolveInside(this.root, rel);
    await fs.mkdir(path.dirname(abs), { recursive: true });
    await fs.writeFile(abs, stringifyMarkdown(meta, body), "utf8");
    if (existing && existing.path !== rel) {
      await fs.rm(resolveInside(this.root, existing.path), { force: true });
    }
    await this.rebuildIndex();
    return { meta, body, path: rel };
  }

  async setStatus(id: string, status: Status, origem?: Frontmatter["origem"]): Promise<BrainDocument> {
    const doc = await this.get(id);
    if (!doc) throw new Error(`Documento não encontrado: ${id}`);
    return this.save({ ...doc.meta, status, origem: origem ?? doc.meta.origem, corpo: doc.body });
  }

  async search(query: string, filter: DocFilter = {}, limit = 10) {
    const terms = normalize(query).split(/\s+/).filter(Boolean);
    const results = [];
    for (const d of await this.list(filter)) {
      const title = normalize(d.meta.titulo);
      const body = normalize(d.body);
      let score = 0;
      for (const t of terms) {
        if (d.meta.id.includes(t)) score += 3;
        if (title.includes(t)) score += 3;
        score += Math.min(occurrences(body, t), 5);
      }
      if (score > 0) results.push({ doc: d, score, trecho: snippet(d.body, terms) });
    }
    return results.sort((a, b) => b.score - a.score).slice(0, limit);
  }

  async readManifest(): Promise<Manifest> {
    const m = await readManifest(this.root);
    if (!m) throw new Error(`Não é um cérebro (sem ${MANIFEST_FILE}): ${this.root}`);
    assertSupported(m);
    return m;
  }

  /** Regenera o README.md com o índice navegável para humanos. */
  async rebuildIndex(): Promise<void> {
    const { projeto, descricao } = await this.readManifest();
    const { docs } = await this.loadAll();
    await fs.writeFile(path.join(this.root, "README.md"), renderIndex(projeto, descricao, docs), "utf8");
  }
}

function renderIndex(projeto: string, descricao: string | undefined, docs: BrainDocument[]): string {
  const lines = [
    `# Cérebro: ${projeto}`,
    "",
    descricao?.trim() || "_Fonte da verdade sobre o domínio e as regras de negócio deste projeto._",
    "",
    "> Índice gerado automaticamente. Edite os documentos, não este arquivo. Formato: [CONVENCOES.md](CONVENCOES.md).",
    "",
    "Legenda: ✅ confirmado · 📝 rascunho (inferido, precisa de validação) · 🗄️ obsoleto",
    "",
  ];
  const icon = (s: Status) => (s === "confirmado" ? "✅" : s === "rascunho" ? "📝" : "🗄️");
  const link = (d: BrainDocument) => `- ${icon(d.meta.status)} [${d.meta.titulo}](${d.path}) \`${d.meta.id}\``;

  const contexts = docs.filter((d) => d.meta.tipo === "contexto");
  lines.push("## Contextos delimitados", "");
  if (contexts.length === 0) lines.push("_Nenhum contexto ainda._", "");
  for (const c of contexts) {
    lines.push(`### [${c.meta.titulo}](${c.path}) ${icon(c.meta.status)}`, "");
    for (const tipo of DOC_TYPES) {
      if (tipo === "contexto" || tipo === "decisao") continue;
      const items = docs.filter((d) => d.meta.tipo === tipo && d.meta.contexto === c.meta.id);
      if (items.length === 0) continue;
      lines.push(`**${tipo}**`, "", ...items.map(link), "");
    }
  }
  const orphans = docs.filter(
    (d) => d.meta.contexto && !contexts.some((c) => c.meta.id === d.meta.contexto),
  );
  if (orphans.length) lines.push("## Sem contexto cadastrado", "", ...orphans.map(link), "");
  const adrs = docs.filter((d) => d.meta.tipo === "decisao");
  if (adrs.length) lines.push("## Decisões", "", ...adrs.map(link), "");
  return lines.join("\n");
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

function normalize(s: string): string {
  return s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
}

function occurrences(haystack: string, needle: string): number {
  if (!needle) return 0;
  let n = 0;
  let i = haystack.indexOf(needle);
  while (i !== -1) {
    n++;
    i = haystack.indexOf(needle, i + needle.length);
  }
  return n;
}

function snippet(body: string, terms: string[]): string {
  const norm = normalize(body);
  const idx = terms.map((t) => norm.indexOf(t)).filter((i) => i >= 0).sort((a, b) => a - b)[0] ?? 0;
  const start = Math.max(0, idx - 80);
  return body.slice(start, start + 240).replace(/\s+/g, " ").trim();
}
