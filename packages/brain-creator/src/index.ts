#!/usr/bin/env node
import path from "node:path";
import { parseArgs } from "node:util";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CREATOR_VERSION, createCreatorServer } from "./mcp/server.js";

const HELP = `brain-creator ${CREATOR_VERSION}: MCP server to create a project's brain from its code.

Usage: brain-creator [--repo <dir>]

  --repo   Analyzed project (default: BRAIN_REPO or the current directory)

Writing to the brain is done by the 'brain' server, which must be available to the agent.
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
  console.error(`Error: ${(err as Error).message}`);
  process.exit(1);
});
