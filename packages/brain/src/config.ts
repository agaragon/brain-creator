import { promises as fs } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { isBrain } from "./format/manifest.js";

/**
 * File at the root of a code project that links it to a brain. It should be
 * committed with the project: it is what lets other team members connect to
 * the same brain. The brain itself knows nothing about the projects using it.
 */
export const LINK_FILE = ".brain.json";

/** Default brain path inside the project. */
export const DEFAULT_BRAIN_PATH = "brain";

export const projectLinkSchema = z.object({
  version: z.literal(1).default(1),
  /**
   * local  = the brain is a directory committed with the project (or any local directory)
   * github = the brain is its own repository, cloned at `path` (ignored by the project's Git)
   */
  mode: z.enum(["local", "github"]),
  /** Relative to the project root (or absolute). */
  path: z.string().min(1).default(DEFAULT_BRAIN_PATH),
  /** owner/name of the brain repository, in github mode. */
  remote: z.string().optional(),
});
export type ProjectLink = z.infer<typeof projectLinkSchema>;

export async function readProjectLink(projectRoot: string): Promise<ProjectLink | undefined> {
  let raw: string;
  try {
    raw = await fs.readFile(path.join(projectRoot, LINK_FILE), "utf8");
  } catch {
    return undefined;
  }
  const parsed = projectLinkSchema.safeParse(JSON.parse(raw));
  if (!parsed.success) {
    throw new Error(`Invalid ${LINK_FILE}: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  }
  return parsed.data;
}

/**
 * Writes the link. In github mode, also keeps the brain clone out of the
 * project's Git (.gitignore).
 */
export async function writeProjectLink(
  projectRoot: string,
  input: z.input<typeof projectLinkSchema>,
): Promise<{ link: ProjectLink; gitignoreUpdated: boolean }> {
  const link = projectLinkSchema.parse(input);
  if (link.mode === "github" && !link.remote) throw new Error("In github mode, the remote repository (owner/name) is required.");
  await fs.writeFile(path.join(projectRoot, LINK_FILE), JSON.stringify(link, null, 2) + "\n", "utf8");
  let gitignoreUpdated = false;
  const rel = path.relative(projectRoot, path.resolve(projectRoot, link.path));
  if (link.mode === "github" && !rel.startsWith("..") && !path.isAbsolute(rel)) {
    gitignoreUpdated = await ensureGitignored(projectRoot, `/${rel.split(path.sep).join("/")}/`);
  }
  return { link, gitignoreUpdated };
}

async function ensureGitignored(projectRoot: string, entry: string): Promise<boolean> {
  const file = path.join(projectRoot, ".gitignore");
  let text = "";
  try {
    text = await fs.readFile(file, "utf8");
  } catch {
    /* no .gitignore yet */
  }
  if (text.split(/\r?\n/).some((l) => l.trim() === entry)) return false;
  const sep = text && !text.endsWith("\n") ? "\n" : "";
  await fs.writeFile(file, `${text}${sep}# brain clone (its own repository, see ${LINK_FILE})\n${entry}\n`, "utf8");
  return true;
}

export type BrainResolution =
  | {
      found: true;
      brainRoot: string;
      /** argument: --brain/BRAIN_DIR · link: .brain.json · directory: the directory itself is a brain */
      source: "argument" | "link" | "directory";
      /** Code project root, when known (used to check evidence). */
      codeRoot?: string;
      link?: ProjectLink;
    }
  | { found: false; reason: string };

/**
 * Finds the brain, in this order:
 * 1. argument / environment variable;
 * 2. the project's .brain.json (a brain linked to a code project);
 * 3. the directory itself, if it is a brain (maintenance straight from the brain repository).
 */
export async function resolveBrain(root: string, override?: string): Promise<BrainResolution> {
  if (override) return { found: true, brainRoot: path.resolve(root, override), source: "argument", codeRoot: root };
  const link = await readProjectLink(root);
  if (link) return { found: true, brainRoot: path.resolve(root, link.path), source: "link", codeRoot: root, link };
  if (await isBrain(root)) return { found: true, brainRoot: root, source: "directory" };
  return { found: false, reason: `No ${LINK_FILE} in ${root}, and the directory is not a brain.` };
}
