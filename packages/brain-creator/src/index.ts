#!/usr/bin/env node
import path from "node:path";
import { parseArgs } from "node:util";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CREATOR_VERSION, createCreatorServer } from "./mcp/server.js";

const HELP = `brain-creator ${CREATOR_VERSION}: servidor MCP para criar o cérebro de um projeto a partir do código.

Uso: brain-creator [--repo <dir>]

  --repo   Projeto analisado (padrão: BRAIN_REPO ou o diretório atual)

A escrita no cérebro é feita pelo servidor 'cerebro', que precisa estar disponível para o agente.
`;

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { repo: { type: "string" }, help: { type: "boolean", short: "h" } } });
  if (values.help) {
    process.stdout.write(HELP);
    return;
  }
  const repoRoot = path.resolve(values.repo ?? process.env.BRAIN_REPO ?? process.cwd());
  await createCreatorServer({ repoRoot }).connect(new StdioServerTransport());
  console.error(`brain-creator: repo=${repoRoot}`);
}

main().catch((err) => {
  console.error(`Erro: ${(err as Error).message}`);
  process.exit(1);
});
