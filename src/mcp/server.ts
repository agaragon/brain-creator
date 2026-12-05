import { McpServer, ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import { promises as fs } from "node:fs";
import path from "node:path";
import { BrainStore } from "../core/brain/store.js";
import { resolveBrain } from "../core/config.js";
import { loadCreateBrainMethod, registerPrompts } from "./prompts.js";
import { type BrainConfig, registerTools } from "./tools.js";

export const SERVER_VERSION = "0.2.0";

export function createServer(cfg: BrainConfig): McpServer {
  const server = new McpServer(
    { name: "brain-creator", version: SERVER_VERSION },
    {
      instructions:
        "Servidor do 'cérebro' do projeto: a fonte da verdade sobre o domínio e as regras de negócio. " +
        "Para responder perguntas sobre o negócio, consulte buscar_no_cerebro/obter_documento antes do código; " +
        "documentos 'confirmado' foram validados por pessoas, 'rascunho' são inferências. " +
        "Se status_cerebro indicar que o cérebro não está configurado, sugira a skill /brain-creator:criar-cerebro.",
    },
  );

  registerTools(server, cfg);
  registerPrompts(server);

  async function brainRoot(): Promise<string | undefined> {
    const res = await resolveBrain(cfg.repoRoot, cfg.brainOverride);
    return res.configurado ? res.brainRoot : undefined;
  }

  server.registerResource(
    "indice",
    "brain://indice",
    { title: "Índice do cérebro", description: "README com todos os contextos e documentos", mimeType: "text/markdown" },
    async (uri) => {
      let text = "_Cérebro não configurado ou não inicializado._";
      const root = await brainRoot();
      if (root) {
        try {
          text = await fs.readFile(path.join(root, "README.md"), "utf8");
        } catch {
          /* não inicializado */
        }
      }
      return { contents: [{ uri: uri.href, mimeType: "text/markdown", text }] };
    },
  );

  server.registerResource(
    "documento",
    new ResourceTemplate("brain://documento/{id}", {
      list: async () => {
        const root = await brainRoot();
        const docs = root ? await new BrainStore(root).list() : [];
        return {
          resources: docs.map((d) => ({
            uri: `brain://documento/${d.meta.id}`,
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
      if (!root) throw new Error("Cérebro não configurado.");
      const doc = await new BrainStore(root).get(String(id));
      if (!doc) throw new Error(`Documento não encontrado: ${id}`);
      const text = await fs.readFile(path.join(root, doc.path), "utf8");
      return { contents: [{ uri: uri.href, mimeType: "text/markdown", text }] };
    },
  );

  server.registerResource(
    "metodo",
    "brain://metodo",
    { title: "Método de criação do cérebro", mimeType: "text/markdown" },
    async (uri) => ({ contents: [{ uri: uri.href, mimeType: "text/markdown", text: loadCreateBrainMethod() }] }),
  );

  return server;
}
