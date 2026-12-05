import { McpServer, ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import { promises as fs } from "node:fs";
import path from "node:path";
import { BrainStore } from "../core/brain/store.js";
import { CREATE_BRAIN_METHOD } from "./prompts.js";
import { registerPrompts } from "./prompts.js";
import { type BrainConfig, registerTools } from "./tools.js";

export const SERVER_VERSION = "0.1.0";

export function createServer(cfg: BrainConfig): McpServer {
  const server = new McpServer(
    { name: "brain-creator", version: SERVER_VERSION },
    {
      instructions:
        "Servidor do 'cérebro' do projeto: a fonte da verdade sobre o domínio e as regras de negócio. " +
        "Para responder perguntas sobre o negócio, consulte buscar_no_cerebro/obter_documento antes do código; " +
        "documentos 'confirmado' foram validados por pessoas, 'rascunho' são inferências. " +
        "Para criar ou completar o cérebro, siga o prompt 'criar_cerebro' (comece por status_cerebro).",
    },
  );

  registerTools(server, cfg);
  registerPrompts(server);

  const brain = new BrainStore(cfg.brainRoot);

  server.registerResource(
    "indice",
    "brain://indice",
    { title: "Índice do cérebro", description: "README com todos os contextos e documentos", mimeType: "text/markdown" },
    async (uri) => {
      let text = "_Cérebro ainda não inicializado._";
      try {
        text = await fs.readFile(path.join(cfg.brainRoot, "README.md"), "utf8");
      } catch {
        /* não inicializado */
      }
      return { contents: [{ uri: uri.href, mimeType: "text/markdown", text }] };
    },
  );

  server.registerResource(
    "documento",
    new ResourceTemplate("brain://documento/{id}", {
      list: async () => ({
        resources: (await brain.list()).map((d) => ({
          uri: `brain://documento/${d.meta.id}`,
          name: d.meta.id,
          title: d.meta.titulo,
          mimeType: "text/markdown",
        })),
      }),
    }),
    { title: "Documento do cérebro", mimeType: "text/markdown" },
    async (uri, { id }) => {
      const doc = await brain.get(String(id));
      if (!doc) throw new Error(`Documento não encontrado: ${id}`);
      const text = await fs.readFile(path.join(cfg.brainRoot, doc.path), "utf8");
      return { contents: [{ uri: uri.href, mimeType: "text/markdown", text }] };
    },
  );

  server.registerResource(
    "metodo",
    "brain://metodo",
    { title: "Método de criação do cérebro", mimeType: "text/markdown" },
    async (uri) => ({ contents: [{ uri: uri.href, mimeType: "text/markdown", text: CREATE_BRAIN_METHOD }] }),
  );

  return server;
}
