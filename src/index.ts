#!/usr/bin/env node
import path from "node:path";
import { parseArgs } from "node:util";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer, SERVER_VERSION } from "./mcp/server.js";
import { runCommand } from "./cli.js";

const HELP = `brain-creator ${SERVER_VERSION}: cria e serve o cérebro de um projeto.

Uso:
  brain-creator [serve] [--repo <dir>] [--brain <dir>]   servidor MCP (stdio)
  brain-creator status [--repo <dir>]                    situação do cérebro (JSON)
  brain-creator configurar --modo local|github [--caminho <dir>] [--remoto owner/nome] [--repo <dir>]
                                                         grava .cerebro.json no projeto
  brain-creator init --projeto <nome> [--descricao <txt>] [--repo <dir>]
                                                         cria a estrutura do cérebro configurado

  --repo   Projeto analisado (padrão: BRAIN_REPO ou o diretório atual)
  --brain  Força o local do cérebro (padrão: BRAIN_DIR ou o que diz .cerebro.json)
`;

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      repo: { type: "string" },
      brain: { type: "string" },
      modo: { type: "string" },
      caminho: { type: "string" },
      remoto: { type: "string" },
      projeto: { type: "string" },
      descricao: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) {
    process.stdout.write(HELP);
    return;
  }
  const repoRoot = path.resolve(values.repo ?? process.env.BRAIN_REPO ?? process.cwd());
  const brainOverride = values.brain ?? process.env.BRAIN_DIR;
  const command = positionals[0] ?? "serve";

  if (command === "serve") {
    const server = createServer({ repoRoot, brainOverride });
    await server.connect(new StdioServerTransport());
    // stdout é o canal do protocolo: logs vão para stderr.
    console.error(`brain-creator: repo=${repoRoot}`);
    return;
  }
  const result = await runCommand(command, { ...values, repoRoot, brainOverride });
  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
}

main().catch((err) => {
  console.error(`Erro: ${(err as Error).message}`);
  process.exit(1);
});
