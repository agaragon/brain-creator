import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

export const ROOT = path.resolve(__dirname, "..");
export const FIXTURE = path.join(ROOT, "packages/brain-creator/test-fixtures/loja");

export function tmpDir(prefix = "cerebro-"): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

export interface TestClient {
  client: Client;
  /** Chama a ferramenta e devolve o JSON (ou texto); lança em caso de isError. */
  call(name: string, args?: Record<string, unknown>): Promise<any>;
  /** Chama a ferramenta e devolve o texto do erro (falha se não houver erro). */
  callError(name: string, args?: Record<string, unknown>): Promise<string>;
}

export async function connect(server: McpServer): Promise<TestClient> {
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "teste", version: "0" });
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
      if (!r.isError) throw new Error(`esperava erro em ${name}`);
      return text(r);
    },
  };
}

export const REGRA_CORPO = `## Regra

Pedido faturado não pode ser cancelado.

## Motivação

Nota fiscal já emitida.

## Exemplos e casos-limite

Pedido em rascunho pode ser cancelado.

## Onde é aplicada

Order.cancel()
`;
