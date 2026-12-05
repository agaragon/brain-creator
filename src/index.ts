#!/usr/bin/env node
import path from "node:path";
import { parseArgs } from "node:util";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer, SERVER_VERSION } from "./mcp/server.js";
import { defaultBrainRoot } from "./mcp/tools.js";

const HELP = `brain-creator ${SERVER_VERSION}: servidor MCP para criar e consultar o cérebro de um projeto.

Uso: brain-creator [--repo <dir>] [--brain <dir>]

  --repo   Repositório a analisar (padrão: BRAIN_REPO ou o diretório atual)
  --brain  Onde o cérebro é escrito (padrão: BRAIN_DIR ou <repo>/brain)
`;

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      repo: { type: "string" },
      brain: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) {
    process.stdout.write(HELP);
    return;
  }
  const repoRoot = path.resolve(values.repo ?? process.env.BRAIN_REPO ?? process.cwd());
  const brainRoot = path.resolve(repoRoot, values.brain ?? process.env.BRAIN_DIR ?? defaultBrainRoot(repoRoot));

  const server = createServer({ repoRoot, brainRoot });
  await server.connect(new StdioServerTransport());
  // stdout é o canal do protocolo: logs vão para stderr.
  console.error(`brain-creator: repo=${repoRoot} brain=${brainRoot}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
