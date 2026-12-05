import { promises as fs } from "node:fs";
import path from "node:path";
import { CONFIG_FILE, resolveBrain } from "./config.js";
import { BrainStore, STATE_DIR } from "./brain/store.js";
import { QuestionStore } from "./questions/store.js";

export type Situacao =
  /** não há .cerebro.json: é preciso escolher entre criar no GitHub, conectar ou criar localmente */
  | "nao_configurado"
  /** configurado, mas o diretório não existe (ex.: colega que ainda não clonou o cérebro) */
  | "ausente"
  /** o diretório existe mas não tem a estrutura do cérebro */
  | "nao_inicializado"
  /** cérebro inicializado e sem documentos */
  | "vazio"
  | "em_construcao";

export interface BrainStatus {
  situacao: Situacao;
  projeto_raiz: string;
  arquivo_config: string;
  cerebro?: string;
  modo?: "local" | "github";
  remoto?: string;
  git_no_cerebro?: boolean;
  documentos?: number;
  rascunhos?: number;
  confirmados?: number;
  perguntas_abertas?: number;
  mensagem: string;
}

export async function inspect(repoRoot: string, override?: string): Promise<BrainStatus> {
  const base = { projeto_raiz: repoRoot, arquivo_config: path.join(repoRoot, CONFIG_FILE) };
  const res = await resolveBrain(repoRoot, override);
  if (!res.configurado) {
    return { ...base, situacao: "nao_configurado", mensagem: `${res.motivo} Execute a skill de setup do cérebro.` };
  }
  const info = { ...base, cerebro: res.brainRoot, modo: res.config?.modo, remoto: res.config?.remoto };
  if (!(await isDir(res.brainRoot))) {
    return {
      ...info,
      situacao: "ausente",
      mensagem:
        res.config?.modo === "github"
          ? `O cérebro fica no repositório ${res.config.remoto}, que ainda não foi clonado em ${res.brainRoot}.`
          : `O diretório do cérebro não existe: ${res.brainRoot}.`,
    };
  }
  const git = await isDir(path.join(res.brainRoot, ".git"));
  if (!(await isDir(path.join(res.brainRoot, STATE_DIR)))) {
    return { ...info, git_no_cerebro: git, situacao: "nao_inicializado", mensagem: "Diretório existe, mas o cérebro não foi inicializado." };
  }
  const { docs } = await new BrainStore(res.brainRoot).loadAll();
  const abertas = (await new QuestionStore(res.brainRoot).open()).length;
  const rascunhos = docs.filter((d) => d.meta.status === "rascunho").length;
  const confirmados = docs.filter((d) => d.meta.status === "confirmado").length;
  return {
    ...info,
    git_no_cerebro: git,
    situacao: docs.length === 0 ? "vazio" : "em_construcao",
    documentos: docs.length,
    rascunhos,
    confirmados,
    perguntas_abertas: abertas,
    mensagem:
      docs.length === 0
        ? "Cérebro inicializado e vazio: siga o método de criação."
        : `${docs.length} documentos (${confirmados} confirmados, ${rascunhos} rascunhos), ${abertas} perguntas abertas.`,
  };
}

async function isDir(p: string): Promise<boolean> {
  try {
    return (await fs.stat(p)).isDirectory();
  } catch {
    return false;
  }
}
