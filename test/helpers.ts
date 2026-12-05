import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

export const ROOT = path.resolve(__dirname, "..");
export const FIXTURE = path.join(ROOT, "packages/brain-creator/test-fixtures/shop");

export function tmpDir(prefix = "brain-"): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

export interface TestClient {
  client: Client;
  /** Calls the tool and returns the JSON (or text); throws on isError. */
  call(name: string, args?: Record<string, unknown>): Promise<any>;
  /** Calls the tool and returns the error text (fails if there was no error). */
  callError(name: string, args?: Record<string, unknown>): Promise<string>;
}

export async function connect(server: McpServer): Promise<TestClient> {
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  const text = (r: unknown) => (r as { content: { text: string }[] }).content[0]!.text;
  return {
    client,
    async call(name, args = {}) {
      const r = await client.callTool({ name, arguments: args });
      if (r.isError) throw new Error(text(r));
      const t = text(r);
      try {
        return JSON.parse(t);
      } catch {
        return t;
      }
    },
    async callError(name, args = {}) {
      const r = await client.callTool({ name, arguments: args });
      if (!r.isError) throw new Error(`expected an error from ${name}`);
      return text(r);
    },
  };
}

export const RULE_BODY = `## Rule

An invoiced order cannot be cancelled.

## Rationale

The tax invoice has already been issued.

## Examples and edge cases

A draft order can be cancelled.

## Where it is enforced

Order.cancel()
`;
