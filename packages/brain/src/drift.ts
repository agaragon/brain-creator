import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import type { BrainStore } from "./store.js";
import { evidencePath } from "./validate.js";

const run = promisify(execFile);

export interface DriftItem {
  id: string;
  title: string;
  status: string;
  updated_at?: string;
  reason: "evidence_removed" | "evidence_changed";
  evidence: string;
  changed_at?: string;
}

/**
 * Points out documents that may be out of date relative to the code:
 * evidence that no longer exists, or that changed (according to Git) after
 * the document was last updated. It is a hint, not a certainty.
 */
export async function detectDrift(store: BrainStore, codeRoot: string): Promise<{ items: DriftItem[]; git: boolean }> {
  const git = await isGitRepo(codeRoot);
  const items: DriftItem[] = [];
  const { docs } = await store.loadAll();
  const lastChange = new Map<string, string | undefined>();

  for (const d of docs) {
    if (d.meta.status === "obsolete") continue;
    for (const ev of d.meta.evidence) {
      const file = evidencePath(ev);
      const base = { id: d.meta.id, title: d.meta.title, status: d.meta.status, updated_at: d.meta.updated_at, evidence: ev };
      if (!(await exists(path.resolve(codeRoot, file)))) {
        items.push({ ...base, reason: "evidence_removed" });
        continue;
      }
      if (!git || !d.meta.updated_at) continue;
      if (!lastChange.has(file)) lastChange.set(file, await lastCommitDate(codeRoot, file));
      const changed = lastChange.get(file);
      if (changed && changed > d.meta.updated_at) items.push({ ...base, reason: "evidence_changed", changed_at: changed });
    }
  }
  return { items, git };
}

async function isGitRepo(dir: string): Promise<boolean> {
  try {
    await run("git", ["-C", dir, "rev-parse", "--is-inside-work-tree"]);
    return true;
  } catch {
    return false;
  }
}

async function lastCommitDate(dir: string, file: string): Promise<string | undefined> {
  try {
    const { stdout } = await run("git", ["-C", dir, "log", "-1", "--format=%cs", "--", file]);
    return stdout.trim() || undefined;
  } catch {
    return undefined;
  }
}

async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}
