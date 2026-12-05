import { promises as fs } from "node:fs";
import path from "node:path";
import {
  type BrainDocument,
  CONTEXTUAL_TYPES,
  type DocType,
  MAIN_WORD_TARGET,
  RELATIONS,
  RELATION_NAMES,
  SECTIONS,
  SLUG_RE,
  pathFor,
  wordCount,
} from "./format/model.js";
import { MANIFEST_FILE } from "./format/manifest.js";
import type { BrainStore } from "./store.js";

export interface ValidationIssue {
  level: "error" | "warning";
  document: string;
  message: string;
}

/**
 * Checks the brain's integrity. Errors break navigation or querying;
 * warnings point to incomplete content. Evidence is only checked when the
 * code repository is known (`codeRoot`).
 */
export async function validateBrain(store: BrainStore, codeRoot?: string): Promise<ValidationIssue[]> {
  const issues: ValidationIssue[] = [];
  try {
    await store.readManifest();
  } catch (e) {
    return [{ level: "error", document: MANIFEST_FILE, message: (e as Error).message }];
  }
  const { docs, issues: loadIssues } = await store.loadAll();
  for (const li of loadIssues) issues.push({ level: "error", document: li.path, message: li.message });

  const ids = new Map<string, string>();
  const byId = new Map(docs.map((d) => [d.meta.id, d]));
  for (const d of docs) {
    const prev = ids.get(d.meta.id);
    if (prev) issues.push({ level: "error", document: d.path, message: `duplicate id "${d.meta.id}" (also in ${prev})` });
    ids.set(d.meta.id, d.path);
  }
  const contexts = new Set(docs.filter((d) => d.meta.type === "context").map((d) => d.meta.id));

  for (const d of docs) {
    const { meta } = d;
    if (CONTEXTUAL_TYPES.includes(meta.type)) {
      if (!meta.context) {
        issues.push({ level: "error", document: d.path, message: `type "${meta.type}" requires a context` });
      } else if (!contexts.has(meta.context)) {
        issues.push({ level: "error", document: d.path, message: `context "${meta.context}" does not exist` });
      }
    }
    try {
      const expected = pathFor(meta);
      if (expected !== d.path) issues.push({ level: "warning", document: d.path, message: `expected location: ${expected}` });
    } catch {
      /* already reported above */
    }
    for (const r of meta.related) {
      if (!ids.has(r)) issues.push({ level: "error", document: d.path, message: `related document "${r}" does not exist` });
    }
    issues.push(...checkRelations(d, byId));
    issues.push(...(await checkFolder(store.root, d)));
    for (const s of SECTIONS[meta.type]) {
      const re = new RegExp(`^##\\s+${escapeRe(s.title)}\\s*\\n([\\s\\S]*?)(?=^##\\s|$(?![\\s\\S]))`, "m");
      const m = re.exec(d.body);
      if (!m) {
        issues.push({ level: "warning", document: d.path, message: `missing section: "${s.title}"` });
      } else if (!m[1]!.replace(/<!--[\s\S]*?-->/g, "").trim()) {
        issues.push({ level: "warning", document: d.path, message: `empty section: "${s.title}"` });
      }
    }
    if (meta.status === "confirmed" && meta.origin === "inferred") {
      issues.push({ level: "warning", document: d.path, message: "confirmed but with origin 'inferred'" });
    }
    if (codeRoot) {
      for (const ev of meta.evidence) {
        const file = evidencePath(ev);
        try {
          await fs.access(path.resolve(codeRoot, file));
        } catch {
          issues.push({ level: "warning", document: d.path, message: `evidence not found in the code repository: ${ev}` });
        }
      }
    }
  }
  issues.push(...contextCycles(docs));
  return issues;
}

/** main.md stays concise; details are well named and not empty; relative links between files resolve. */
async function checkFolder(root: string, d: BrainDocument): Promise<ValidationIssue[]> {
  const issues: ValidationIssue[] = [];
  const words = wordCount(d.body);
  if (words > MAIN_WORD_TARGET) {
    issues.push({
      level: "warning",
      document: d.path,
      message: `main.md has ${words} words (aim for about ${MAIN_WORD_TARGET}): move supporting material to detail files in the folder`,
    });
  }
  for (const x of d.details) {
    if (!SLUG_RE.test(x.name)) issues.push({ level: "warning", document: x.path, message: "detail file names should be kebab-case" });
    if (!x.body.replace(/^#\s.*$/m, "").replace(/<!--[\s\S]*?-->/g, "").trim()) {
      issues.push({ level: "warning", document: x.path, message: "empty detail file" });
    }
  }
  for (const file of [{ path: d.path, body: d.body }, ...d.details]) {
    for (const m of file.body.matchAll(/\]\(([^)\s#]+\.md)(?:#[^)]*)?\)/g)) {
      const target = m[1]!;
      if (/^[a-z]+:/i.test(target)) continue; // absolute URL
      try {
        await fs.access(path.resolve(root, path.dirname(file.path), target));
      } catch {
        issues.push({ level: "warning", document: file.path, message: `broken link: ${target}` });
      }
    }
  }
  return issues;
}

function checkRelations(d: BrainDocument, byId: Map<string, BrainDocument>): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const add = (level: ValidationIssue["level"], message: string) => issues.push({ level, document: d.path, message });
  for (const r of RELATION_NAMES) {
    const spec = RELATIONS[r];
    const targets = d.meta.relations?.[r] ?? [];
    if (targets.length && !(spec.from as readonly DocType[]).includes(d.meta.type)) {
      add("warning", `relation "${r}" is meant for ${spec.from.join(", ")}, not ${d.meta.type}`);
    }
    for (const id of targets) {
      const target = byId.get(id);
      if (id === d.meta.id) add("error", `relation "${r}" points to the document itself`);
      else if (!target) add("error", `${r}: document "${id}" does not exist`);
      else {
        if (!(spec.to as readonly DocType[]).includes(target.meta.type)) {
          add("warning", `${r} → "${id}": expected ${spec.to.join(", ")}, found ${target.meta.type}`);
        }
        if (r !== "supersedes" && target.meta.status === "obsolete" && d.meta.status !== "obsolete") {
          add("warning", `${r} → "${id}": the target is obsolete`);
        }
      }
    }
  }
  return issues;
}

/** Cycles in the context map (A depends on B depends on A) usually mean the boundaries need another look. */
function contextCycles(docs: BrainDocument[]): ValidationIssue[] {
  const deps = new Map(docs.filter((d) => d.meta.type === "context").map((d) => [d.meta.id, d.meta.relations?.depends_on ?? []]));
  const issues: ValidationIssue[] = [];
  const state = new Map<string, "visiting" | "done">();
  const reported = new Set<string>();
  const visit = (id: string, trail: string[]) => {
    if (state.get(id) === "done") return;
    if (state.get(id) === "visiting") {
      const cycle = [...trail.slice(trail.indexOf(id)), id];
      const key = [...new Set(cycle)].sort().join(",");
      if (!reported.has(key)) {
        reported.add(key);
        const doc = docs.find((d) => d.meta.id === id)!;
        issues.push({ level: "warning", document: doc.path, message: `context map cycle: ${cycle.join(" → ")}` });
      }
      return;
    }
    state.set(id, "visiting");
    for (const up of deps.get(id) ?? []) if (deps.has(up)) visit(up, [...trail, id]);
    state.set(id, "done");
  };
  for (const id of deps.keys()) visit(id, []);
  return issues;
}

/** "src/a.ts:10-20" or "src/a.ts#L10" → "src/a.ts" */
export function evidencePath(evidence: string): string {
  return evidence.split("#")[0]!.replace(/:\d+(-\d+)?$/, "");
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
