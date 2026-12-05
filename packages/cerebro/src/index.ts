#!/usr/bin/env node
import path from "node:path";
import { parseArgs } from "node:util";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { runCommand } from "./cli.js";
import { CEREBRO_VERSION, createCerebroServer } from "./mcp/server.js";

const HELP = `cerebro ${CEREBRO_VERSION}: consulta e manutenção do cérebro de um projeto.

Uso:
  cerebro [serve]                     servidor MCP (stdio)
  cerebro status                      situação do cérebro (JSON)
  cerebro validar                     valida o cérebro; sai com código 1 se houver erros (CI)
  cerebro conectar --modo local|github [--caminho <dir>] [--remoto owner/nome]
                                      vincula o projeto a um cérebro (.cerebro.json)
  cerebro init --projeto <nome> [--descricao <txt>]
                                      cria a estrutura de um cérebro vazio

Opções gerais:
  --raiz   Projeto de código ou o próprio cérebro (padrão: CEREBRO_RAIZ ou o diretório atual)
  --brain  Força o local do cérebro (padrão: BRAIN_DIR, .cerebro.json ou o próprio diretório)
`;

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      raiz: { type: "string" },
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
  const root = path.resolve(values.raiz ?? process.env.CEREBRO_RAIZ ?? process.cwd());
  const brainOverride = values.brain ?? process.env.BRAIN_DIR;
  const command = positionals[0] ?? "serve";

  if (command === "serve") {
    await createCerebroServer({ root, brainOverride }).connect(new StdioServerTransport());
    console.error(`cerebro: raiz=${root}`);
    return;
  }
  const { saida, falhou } = await runCommand(command, { ...values, root, brainOverride });
  process.stdout.write(JSON.stringify(saida, null, 2) + "\n");
  if (falhou) process.exitCode = 1;
}

main().catch((err) => {
  console.error(`Erro: ${(err as Error).message}`);
  process.exit(1);
});
