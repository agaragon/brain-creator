import { promises as fs } from "node:fs";
import path from "node:path";
import { CONFIG_FILE, resolveBrain } from "./config.js";
import { isBrain, readManifest } from "./formato/manifesto.js";
import { BrainStore } from "./store.js";

export type Situacao =
  /** nem .cerebro.json nem um cérebro no diretório: é preciso conectar ou criar */
  | "nao_configurado"
  /** vinculado, mas o diretório não existe (ex.: colega que ainda não clonou o cérebro) */
  | "ausente"
  /** o diretório existe mas não é um cérebro */
  | "nao_inicializado"
  /** cérebro sem documentos */
  | "vazio"
  | "com_conteudo";

export interface BrainStatus {
  situacao: Situacao;
  raiz: string;
  arquivo_vinculo: string;
  cerebro?: string;
  origem?: "argumento" | "arquivo" | "diretorio";
  modo?: "local" | "github";
  remoto?: string;
  projeto?: string;
  formato?: number;
  git_no_cerebro?: boolean;
  documentos?: number;
  rascunhos?: number;
  confirmados?: number;
  obsoletos?: number;
  mensagem: string;
}

export async function inspect(root: string, override?: string): Promise<BrainStatus> {
  const base = { raiz: root, arquivo_vinculo: path.join(root, CONFIG_FILE) };
  const res = await resolveBrain(root, override);
  if (!res.configurado) return { ...base, situacao: "nao_configurado", mensagem: res.motivo };

  const info = { ...base, cerebro: res.brainRoot, origem: res.origem, modo: res.config?.modo, remoto: res.config?.remoto };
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
  if (!(await isBrain(res.brainRoot))) {
    return { ...info, git_no_cerebro: git, situacao: "nao_inicializado", mensagem: "O diretório existe, mas não é um cérebro." };
  }
  const manifest = (await readManifest(res.brainRoot))!;
  const { docs } = await new BrainStore(res.brainRoot).loadAll();
  const count = (s: string) => docs.filter((d) => d.meta.status === s).length;
  const [rascunhos, confirmados, obsoletos] = [count("rascunho"), count("confirmado"), count("obsoleto")];
  return {
    ...info,
    projeto: manifest.projeto,
    formato: manifest.formato,
    git_no_cerebro: git,
    situacao: docs.length === 0 ? "vazio" : "com_conteudo",
    documentos: docs.length,
    rascunhos,
    confirmados,
    obsoletos,
    mensagem:
      docs.length === 0
        ? "Cérebro inicializado e sem documentos."
        : `${docs.length} documentos (${confirmados} confirmados, ${rascunhos} rascunhos, ${obsoletos} obsoletos).`,
  };
}

async function isDir(p: string): Promise<boolean> {
  try {
    return (await fs.stat(p)).isDirectory();
  } catch {
    return false;
  }
}
