import { promises as fs } from "node:fs";
import path from "node:path";
import { LINK_FILE, resolveBrain } from "./config.js";
import { FORMAT_VERSION, isBrain, readManifest } from "./format/manifest.js";
import { BrainStore } from "./store.js";

export type BrainState =
  /** neither .brain.json nor a brain in the directory: connect or create one */
  | "not_configured"
  /** linked, but the directory does not exist (e.g. a teammate who has not cloned the brain yet) */
  | "missing"
  /** the directory exists but is not a brain */
  | "not_initialized"
  /** a brain in an older format: init_brain upgrades it */
  | "outdated_format"
  /** a brain with no documents */
  | "empty"
  | "has_content";

export interface BrainStatus {
  state: BrainState;
  root: string;
  link_file: string;
  brain?: string;
  source?: "argument" | "link" | "directory";
  mode?: "local" | "github";
  remote?: string;
  project?: string;
  format?: number;
  brain_is_git_repo?: boolean;
  documents?: number;
  drafts?: number;
  confirmed?: number;
  obsolete?: number;
  message: string;
}

export async function inspect(root: string, override?: string): Promise<BrainStatus> {
  const base = { root, link_file: path.join(root, LINK_FILE) };
  const res = await resolveBrain(root, override);
  if (!res.found) return { ...base, state: "not_configured", message: res.reason };

  const info = { ...base, brain: res.brainRoot, source: res.source, mode: res.link?.mode, remote: res.link?.remote };
  if (!(await isDir(res.brainRoot))) {
    return {
      ...info,
      state: "missing",
      message:
        res.link?.mode === "github"
          ? `The brain lives in the ${res.link.remote} repository, which has not been cloned to ${res.brainRoot} yet.`
          : `The brain directory does not exist: ${res.brainRoot}.`,
    };
  }
  const git = await isDir(path.join(res.brainRoot, ".git"));
  if (!(await isBrain(res.brainRoot))) {
    return { ...info, brain_is_git_repo: git, state: "not_initialized", message: "The directory exists but is not a brain." };
  }
  const manifest = (await readManifest(res.brainRoot))!;
  if (manifest.format < FORMAT_VERSION) {
    return {
      ...info,
      project: manifest.project,
      format: manifest.format,
      brain_is_git_repo: git,
      state: "outdated_format",
      message: `The brain uses format ${manifest.format}; the current format is ${FORMAT_VERSION} (one folder per concept).`,
    };
  }
  const { docs } = await new BrainStore(res.brainRoot).loadAll();
  const count = (s: string) => docs.filter((d) => d.meta.status === s).length;
  const [drafts, confirmed, obsolete] = [count("draft"), count("confirmed"), count("obsolete")];
  return {
    ...info,
    project: manifest.project,
    format: manifest.format,
    brain_is_git_repo: git,
    state: docs.length === 0 ? "empty" : "has_content",
    documents: docs.length,
    drafts,
    confirmed,
    obsolete,
    message:
      docs.length === 0
        ? "Brain initialized, with no documents."
        : `${docs.length} documents (${confirmed} confirmed, ${drafts} drafts, ${obsolete} obsolete).`,
  };
}

async function isDir(p: string): Promise<boolean> {
  try {
    return (await fs.stat(p)).isDirectory();
  } catch {
    return false;
  }
}
