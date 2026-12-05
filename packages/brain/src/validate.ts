import { promises as fs } from "node:fs";
import path from "node:path";
import { CONTEXTUAL_TYPES, SECTIONS, pathFor } from "./format/model.js";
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
  return issues;
}

/** "src/a.ts:10-20" or "src/a.ts#L10" → "src/a.ts" */
export function evidencePath(evidence: string): string {
  return evidence.split("#")[0]!.replace(/:\d+(-\d+)?$/, "");
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
