import { CONFIG_FILE, resolveBrain, writeProjectConfig } from "./config.js";
import { inspect } from "./status.js";
import { BrainStore } from "./store.js";
import { validateBrain } from "./validate.js";

export interface CliOptions {
  root: string;
  brainOverride?: string;
  modo?: string;
  caminho?: string;
  remoto?: string;
  projeto?: string;
  descricao?: string;
}

/** Resultado de um comando; `falhou` define o código de saída (útil em CI). */
export interface CliResult {
  saida: unknown;
  falhou?: boolean;
}

export async function runCommand(command: string, o: CliOptions): Promise<CliResult> {
  switch (command) {
    case "status":
      return { saida: await inspect(o.root, o.brainOverride) };

    case "validar": {
      const res = await resolveBrain(o.root, o.brainOverride);
      if (!res.configurado) throw new Error(res.motivo);
      const issues = await validateBrain(new BrainStore(res.brainRoot), res.codigo);
      const erros = issues.filter((i) => i.nivel === "erro");
      return { saida: { erros, avisos: issues.filter((i) => i.nivel === "aviso") }, falhou: erros.length > 0 };
    }

    case "conectar": {
      if (o.modo !== "local" && o.modo !== "github") throw new Error("--modo deve ser 'local' ou 'github'.");
      const { config, gitignore } = await writeProjectConfig(o.root, { modo: o.modo, caminho: o.caminho, remoto: o.remoto });
      return { saida: { arquivo: CONFIG_FILE, config, gitignore_atualizado: gitignore } };
    }

    case "init": {
      if (!o.projeto) throw new Error("Informe --projeto.");
      const res = await resolveBrain(o.root, o.brainOverride);
      if (!res.configurado) throw new Error(`${res.motivo} Rode 'conectar' antes.`);
      return { saida: { cerebro: res.brainRoot, criados: await new BrainStore(res.brainRoot).init(o.projeto, o.descricao) } };
    }

    default:
      throw new Error(`Comando desconhecido: ${command}. Use --help.`);
  }
}
