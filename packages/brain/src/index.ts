#!/usr/bin/env node
import path from "node:path";
import { parseArgs } from "node:util";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { runCommand } from "./cli.js";
import { BRAIN_VERSION, createBrainServer } from "./mcp/server.js";

const HELP = `brain ${BRAIN_VERSION}: query and maintain a project's brain.

Usage:
  brain [serve]                       MCP server (stdio)
  brain status                        brain status (JSON)
  brain validate                      validates the brain; exits with code 1 on errors (CI)
  brain connect --mode local|github [--path <dir>] [--remote owner/name]
                                      links the project to a brain (.brain.json)
  brain init --project <name> [--description <text>]
                                      creates the structure of an empty brain

General options:
  --root   Code project or the brain itself (default: BRAIN_ROOT or the current directory)
  --brain  Forces the brain location (default: BRAIN_DIR, .brain.json or the directory itself)
`;

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      root: { type: "string" },
      brain: { type: "string" },
      mode: { type: "string" },
      path: { type: "string" },
      remote: { type: "string" },
      project: { type: "string" },
      description: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) {
    process.stdout.write(HELP);
    return;
  }
  const root = path.resolve(values.root ?? process.env.BRAIN_ROOT ?? process.cwd());
  const brainOverride = values.brain ?? process.env.BRAIN_DIR;
  const command = positionals[0] ?? "serve";

  if (command === "serve") {
    await createBrainServer({ root, brainOverride }).connect(new StdioServerTransport());
    console.error(`brain: root=${root}`);
    return;
  }
  const { output, failed } = await runCommand(command, { ...values, root, brainOverride });
  process.stdout.write(JSON.stringify(output, null, 2) + "\n");
  if (failed) process.exitCode = 1;
}

main().catch((err) => {
  console.error(`Error: ${(err as Error).message}`);
  process.exit(1);
});
