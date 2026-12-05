import { promises as fs } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { isBrain } from "./formato/manifesto.js";

/**
 * Arquivo, na raiz de um projeto de código, que o vincula a um cérebro.
 * Deve ser versionado junto com o projeto: é ele que permite a outra
 * pessoa da equipe se conectar ao mesmo cérebro. O cérebro em si não
 * sabe nada sobre os projetos que o usam.
 */
export const CONFIG_FILE = ".cerebro.json";

/** Caminho padrão do cérebro dentro do projeto. */
export const DEFAULT_BRAIN_PATH = "cerebro";

export const projectConfigSchema = z.object({
  versao: z.literal(1).default(1),
  /**
   * local  = o cérebro é um diretório versionado no próprio projeto
   * github = o cérebro é um repositório próprio, clonado em `caminho`
   *          (ignorado pelo Git do projeto)
   */
  modo: z.enum(["local", "github"]),
  /** Relativo à raiz do projeto (ou absoluto). */
  caminho: z.string().min(1).default(DEFAULT_BRAIN_PATH),
  /** owner/nome do repositório do cérebro, no modo github. */
  remoto: z.string().optional(),
});
export type ProjectConfig = z.infer<typeof projectConfigSchema>;

export async function readProjectConfig(repoRoot: string): Promise<ProjectConfig | undefined> {
  let raw: string;
  try {
    raw = await fs.readFile(path.join(repoRoot, CONFIG_FILE), "utf8");
  } catch {
    return undefined;
  }
  const parsed = projectConfigSchema.safeParse(JSON.parse(raw));
  if (!parsed.success) {
    throw new Error(`${CONFIG_FILE} inválido: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  }
  return parsed.data;
}

/**
 * Grava a configuração. No modo github, também garante que o clone do
 * cérebro fique fora do Git do projeto (.gitignore).
 */
export async function writeProjectConfig(repoRoot: string, input: z.input<typeof projectConfigSchema>): Promise<{ config: ProjectConfig; gitignore: boolean }> {
  const config = projectConfigSchema.parse(input);
  if (config.modo === "github" && !config.remoto) {
    throw new Error("No modo github, informe o repositório remoto (owner/nome).");
  }
  await fs.writeFile(path.join(repoRoot, CONFIG_FILE), JSON.stringify(config, null, 2) + "\n", "utf8");
  let gitignore = false;
  const rel = path.relative(repoRoot, path.resolve(repoRoot, config.caminho));
  if (config.modo === "github" && !rel.startsWith("..") && !path.isAbsolute(rel)) {
    gitignore = await ensureGitignored(repoRoot, `/${rel.split(path.sep).join("/")}/`);
  }
  return { config, gitignore };
}

async function ensureGitignored(repoRoot: string, entry: string): Promise<boolean> {
  const file = path.join(repoRoot, ".gitignore");
  let text = "";
  try {
    text = await fs.readFile(file, "utf8");
  } catch {
    /* sem .gitignore ainda */
  }
  if (text.split(/\r?\n/).some((l) => l.trim() === entry)) return false;
  const sep = text && !text.endsWith("\n") ? "\n" : "";
  await fs.writeFile(file, `${text}${sep}# clone do cérebro (repositório próprio, ver ${CONFIG_FILE})\n${entry}\n`, "utf8");
  return true;
}

export type BrainResolution =
  | {
      configurado: true;
      brainRoot: string;
      /** argumento: --brain/BRAIN_DIR · arquivo: .cerebro.json · diretorio: o próprio diretório é um cérebro */
      origem: "argumento" | "arquivo" | "diretorio";
      /** Raiz do código do projeto, quando conhecida (para conferir evidências). */
      codigo?: string;
      config?: ProjectConfig;
    }
  | { configurado: false; motivo: string };

/**
 * Descobre onde está o cérebro, nesta ordem:
 * 1. argumento/variável de ambiente;
 * 2. .cerebro.json do projeto (o cérebro vinculado a um código);
 * 3. o próprio diretório, se for um cérebro (manutenção direto no repositório do cérebro).
 */
export async function resolveBrain(root: string, override?: string): Promise<BrainResolution> {
  if (override) return { configurado: true, brainRoot: path.resolve(root, override), origem: "argumento", codigo: root };
  const config = await readProjectConfig(root);
  if (config) {
    return { configurado: true, brainRoot: path.resolve(root, config.caminho), origem: "arquivo", codigo: root, config };
  }
  if (await isBrain(root)) return { configurado: true, brainRoot: root, origem: "diretorio" };
  return { configurado: false, motivo: `Nenhum ${CONFIG_FILE} em ${root}, e o diretório não é um cérebro.` };
}
