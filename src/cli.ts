import { BrainStore } from "./core/brain/store.js";
import { CONFIG_FILE, resolveBrain, writeProjectConfig } from "./core/config.js";
import { inspect } from "./core/status.js";

export interface CliOptions {
  repoRoot: string;
  brainOverride?: string;
  modo?: string;
  caminho?: string;
  remoto?: string;
  projeto?: string;
  descricao?: string;
}

/**
 * Comandos determinísticos usados pela skill de setup. Tudo que exige
 * decisão do usuário (criar repositório no GitHub, clonar) fica na skill.
 */
export async function runCommand(command: string, o: CliOptions): Promise<unknown> {
  switch (command) {
    case "status":
      return inspect(o.repoRoot, o.brainOverride);

    case "configurar": {
      if (o.modo !== "local" && o.modo !== "github") throw new Error("--modo deve ser 'local' ou 'github'.");
      const { config, gitignore } = await writeProjectConfig(o.repoRoot, {
        modo: o.modo,
        caminho: o.caminho,
        remoto: o.remoto,
      });
      return { arquivo: CONFIG_FILE, config, gitignore_atualizado: gitignore };
    }

    case "init": {
      if (!o.projeto) throw new Error("Informe --projeto.");
      const res = await resolveBrain(o.repoRoot, o.brainOverride);
      if (!res.configurado) throw new Error(`${res.motivo} Rode 'configurar' antes.`);
      const criados = await new BrainStore(res.brainRoot).init(o.projeto, o.descricao);
      return { cerebro: res.brainRoot, criados };
    }

    default:
      throw new Error(`Comando desconhecido: ${command}. Use --help.`);
  }
}
