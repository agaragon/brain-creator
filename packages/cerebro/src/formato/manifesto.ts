import { promises as fs } from "node:fs";
import path from "node:path";
import { z } from "zod";

/**
 * Todo cérebro tem um manifesto. É o contrato entre o cérebro e qualquer
 * ferramenta que o leia ou escreva: quem o criou não importa, só a versão
 * do formato.
 */
export const MANIFEST_DIR = ".cerebro";
export const MANIFEST_FILE = `${MANIFEST_DIR}/manifesto.json`;

/** Versão do formato descrito em CONVENCOES.md. */
export const FORMAT_VERSION = 1;

export const manifestSchema = z.object({
  formato: z.number().int().positive(),
  projeto: z.string().min(1),
  descricao: z.string().default(""),
  criado_em: z.string().optional(),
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

/** Garante que esta versão da ferramenta entende o cérebro. */
export function assertSupported(m: Manifest): void {
  if (m.formato > FORMAT_VERSION) {
    throw new Error(
      `Este cérebro usa o formato ${m.formato}, mas esta ferramenta só entende até o ${FORMAT_VERSION}. Atualize o plugin cerebro.`,
    );
  }
}
