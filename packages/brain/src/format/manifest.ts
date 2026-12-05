import { promises as fs } from "node:fs";
import path from "node:path";
import { z } from "zod";

/**
 * Every brain has a manifest. It is the contract between the brain and any
 * tool that reads or writes it: who created the brain does not matter, only
 * the format version does.
 */
export const MANIFEST_DIR = ".brain";
export const MANIFEST_FILE = `${MANIFEST_DIR}/manifest.json`;

/**
 * Version of the format described in CONVENTIONS.md.
 * 1: one Markdown file per document. 2: one folder per concept (main.md + details).
 */
export const FORMAT_VERSION = 2;

export const manifestSchema = z.object({
  format: z.number().int().positive(),
  project: z.string().min(1),
  description: z.string().default(""),
  created_at: z.string().optional(),
});
export type Manifest = z.infer<typeof manifestSchema>;

export async function readManifest(brainRoot: string): Promise<Manifest | undefined> {
  let raw: string;
  try {
    raw = await fs.readFile(path.join(brainRoot, MANIFEST_FILE), "utf8");
  } catch {
    return undefined;
  }
  return manifestSchema.parse(JSON.parse(raw));
}

export async function writeManifest(brainRoot: string, m: Manifest): Promise<void> {
  await fs.mkdir(path.join(brainRoot, MANIFEST_DIR), { recursive: true });
  await fs.writeFile(path.join(brainRoot, MANIFEST_FILE), JSON.stringify(m, null, 2) + "\n", "utf8");
}

export async function isBrain(dir: string): Promise<boolean> {
  try {
    await fs.access(path.join(dir, MANIFEST_FILE));
    return true;
  } catch {
    return false;
  }
}

/** A brain in an older format: init_brain upgrades it. */
export class OutdatedFormatError extends Error {
  constructor(readonly format: number) {
    super(
      `This brain uses format ${format}; the current format is ${FORMAT_VERSION}. Upgrade it with init_brain (or ` +
        "'brain init'): it moves every document into its own folder. Review the result and submit it as a pull request.",
    );
  }
}

/** Ensures this version of the tool understands the brain. */
export function assertSupported(m: Manifest): void {
  if (m.format > FORMAT_VERSION) {
    throw new Error(
      `This brain uses format ${m.format}, but this tool only supports up to ${FORMAT_VERSION}. Update the brain plugin.`,
    );
  }
}
