import { McpServer, ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import { promises as fs } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { resolveBrain } from "../config.js";
import { readPackageFile, stripTitle } from "../find-up.js";
import { renderConvencoes } from "../formato/autodescricao.js";
import { BrainStore } from "../store.js";
import { type CerebroConfig, registerTools } from "./tools.js";

export const CEREBRO_VERSION = "0.3.0";
export const MAINTENANCE_METHOD_PATH = "skills/manter-cerebro/manutencao.md";

export function loadMaintenanceMethod(): string {
  return stripTitle(readPackageFile(import.meta.url, MAINTENANCE_METHOD_PATH));
}

export function createCerebroServer(cfg: CerebroConfig): McpServer {
  const server = new McpServer(
    { name: "cerebro", version: CEREBRO_VERSION },
    {
      instructions:
        "Cérebro do projeto: a fonte da verdade sobre o domínio e as regras de negócio. Para perguntas sobre o negócio, " +
        "consulte buscar_no_cerebro/obter_documento antes do código. 'confirmado' foi validado por pessoas; " +
        "'rascunho' é hipótese. Para alterar, siga o prompt manter_cerebro.",
    },
  );

  registerTools(server, cfg);

  server.registerPrompt(
    "manter_cerebro",
    {
      title: "Manter o cérebro",
      description: "Incorporar feedback, revisar rascunhos, verificar deriva em relação ao código ou consultar o cérebro.",
      argsSchema: { pedido: z.string().optional().describe("O que mudar ou verificar") },
    },
    ({ pedido }) => ({
      messages: [
        {
          role: "user",
          content: { type: "text", text: loadMaintenanceMethod() + (pedido ? `\n\n## Pedido\n${pedido}` : "") },
        },
      ],
    }),
  );

  async function brainRoot(): Promise<string | undefined> {
    const res = await resolveBrain(cfg.root, cfg.brainOverride);
    return res.configurado ? res.brainRoot : undefined;
  }

  server.registerResource(
    "indice",
    "cerebro://indice",
    { title: "Índice do cérebro", mimeType: "text/markdown" },
    async (uri) => {
      const root = await brainRoot();
      let text = "_Nenhum cérebro vinculado ou inicializado._";
      if (root) text = await fs.readFile(path.join(root, "README.md"), "utf8").catch(() => text);
      return { contents: [{ uri: uri.href, mimeType: "text/markdown", text }] };
    },
  );

  server.registerResource(
    "convencoes",
    "cerebro://convencoes",
    { title: "Convenções do formato", mimeType: "text/markdown" },
    async (uri) => ({ contents: [{ uri: uri.href, mimeType: "text/markdown", text: renderConvencoes() }] }),
  );

  server.registerResource(
    "documento",
    new ResourceTemplate("cerebro://documento/{id}", {
      list: async () => {
        const root = await brainRoot();
        const docs = root ? await new BrainStore(root).list() : [];
        return {
          resources: docs.map((d) => ({
            uri: `cerebro://documento/${d.meta.id}`,
            name: d.meta.id,
            title: d.meta.titulo,
            mimeType: "text/markdown",
          })),
        };
      },
    }),
    { title: "Documento do cérebro", mimeType: "text/markdown" },
    async (uri, { id }) => {
      const root = await brainRoot();
      if (!root) throw new Error("Nenhum cérebro vinculado.");
      const doc = await new BrainStore(root).get(String(id));
      if (!doc) throw new Error(`Documento não encontrado: ${id}`);
      const text = await fs.readFile(path.join(root, doc.path), "utf8");
      return { contents: [{ uri: uri.href, mimeType: "text/markdown", text }] };
    },
  );

  return server;
}
