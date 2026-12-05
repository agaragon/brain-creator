import path from "node:path";
import { type BrainDocument, DOC_TYPES, INDEX_FILE, MAIN_FILE, type Status, wordCount } from "./format/model.js";
import { summarize } from "./format/markdown.js";
import { BrainGraph } from "./graph.js";

/**
 * Generated navigation for people: the brain's README.md (every concept, by
 * context) and one README.md per concept folder (main document, details and
 * links). Agents use the MCP tools instead.
 */

const icon = (s: Status) => (s === "confirmed" ? "✅" : s === "draft" ? "📝" : "🗄️");
const LEGEND = "Legend: ✅ confirmed · 📝 draft (needs validation) · 🗄️ obsolete";
const rel = (fromDir: string, to: string) => path.posix.relative(fromDir, to) || ".";

export function renderRootIndex(project: string, description: string | undefined, docs: BrainDocument[]): string {
  const lines = [
    `# Brain: ${project}`,
    "",
    description?.trim() || "_Source of truth about this project's domain and business rules._",
    "",
    "> Generated index. Edit the documents, not this file. Format: [CONVENTIONS.md](CONVENTIONS.md).",
    "",
    LEGEND,
    "",
  ];
  const entry = (d: BrainDocument) =>
    `- ${icon(d.meta.status)} [${d.meta.title}](${d.path}) \`${d.meta.id}\`` +
    (d.details.length ? ` · [${d.details.length} detail${d.details.length > 1 ? "s" : ""}](${d.dir}/${INDEX_FILE})` : "");

  const contexts = docs.filter((d) => d.meta.type === "context");
  lines.push("## Bounded contexts", "");
  if (contexts.length === 0) lines.push("_No contexts yet._", "");
  else lines.push(...renderContextMap(contexts), "");
  for (const c of contexts) {
    lines.push(`### [${c.meta.title}](${c.dir}/${INDEX_FILE}) ${icon(c.meta.status)}`, "");
    for (const type of DOC_TYPES) {
      if (type === "context" || type === "decision") continue;
      const items = docs.filter((d) => d.meta.type === type && d.meta.context === c.meta.id);
      if (items.length) lines.push(`**${type}**`, "", ...items.map(entry), "");
    }
  }
  const orphans = docs.filter((d) => d.meta.context && !contexts.some((c) => c.meta.id === d.meta.context));
  if (orphans.length) lines.push("## Without a registered context", "", ...orphans.map(entry), "");
  const decisions = docs.filter((d) => d.meta.type === "decision");
  if (decisions.length) lines.push("## Decisions", "", ...decisions.map(entry), "");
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

export function renderConceptIndex(doc: BrainDocument, graph: BrainGraph): string {
  const { meta, dir } = doc;
  const context = meta.context ? graph.byId.get(meta.context) : undefined;
  const where = context ? ` · context [${context.meta.title}](${rel(dir, context.path)})` : "";
  const lines = [
    `# ${meta.title}`,
    "",
    `> Generated index of this folder: edit \`${MAIN_FILE}\` and the other files, not this one.`,
    "",
    `${icon(meta.status)} ${meta.status} · ${meta.type} \`${meta.id}\`${where}`,
    "",
    `**[Main document](${MAIN_FILE})** (${wordCount(doc.body)} words)` + (summarize(doc.body) ? `: ${summarize(doc.body)}` : ""),
    "",
  ];
  if (doc.details.length) {
    lines.push("## Details", "");
    for (const d of doc.details) {
      const s = summarize(d.body.replace(/^#\s.*$/m, ""));
      lines.push(`- [${d.title}](${d.name}.md)${s ? `: ${s}` : ""}`);
    }
    lines.push("");
  }
  if (meta.type === "context") {
    for (const type of DOC_TYPES) {
      const members = graph.docs.filter((d) => d.meta.type === type && d.meta.context === meta.id);
      if (!members.length) continue;
      lines.push(`## ${type}`, "", ...members.map((m) => `- ${icon(m.meta.status)} [${m.meta.title}](${rel(dir, m.path)})`), "");
    }
  }
  const links = graph
    .links(meta.id, { includeObsolete: true })
    .filter((l) => l.relation !== "in_context" && l.relation !== "contains");
  if (links.length) {
    lines.push("## Links", "");
    for (const l of links) {
      const target = graph.byId.get(l.id)!;
      lines.push(`- **${l.relation}** ${icon(l.status)} [${l.title}](${rel(dir, target.path)}) (${l.type})`);
    }
    lines.push("");
  }
  return lines.join("\n");
}
