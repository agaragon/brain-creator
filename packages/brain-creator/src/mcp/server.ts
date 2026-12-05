import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { readPackageFile, stripTitle } from "cerebro";
import { type CreatorConfig, registerTools } from "./tools.js";

export const CREATOR_VERSION = "0.3.0";
export const CREATION_METHOD_PATH = "skills/criar-cerebro/metodo.md";

/** O método vive no Markdown da skill: fonte única para a skill e o prompt. */
export function loadCreationMethod(): string {
  return stripTitle(readPackageFile(import.meta.url, CREATION_METHOD_PATH));
}

export function createCreatorServer(cfg: CreatorConfig): McpServer {
  const server = new McpServer(
    { name: "brain-creator", version: CREATOR_VERSION },
    {
      instructions:
        "Ferramentas para CRIAR o cérebro de um projeto a partir do código: análise do repositório e perguntas ao usuário. " +
        "A escrita no cérebro é feita pelas ferramentas do servidor 'cerebro'. Comece pela skill /brain-creator:criar-cerebro.",
    },
  );

  registerTools(server, cfg);

  server.registerPrompt(
    "criar_cerebro",
    {
      title: "Criar o cérebro do projeto",
      description: "Método para inferir o modelo de negócio do código e validá-lo com poucas perguntas.",
      argsSchema: { foco: z.string().optional().describe("Área ou contexto para começar (ex.: 'faturamento')") },
    },
    ({ foco }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text:
              loadCreationMethod() +
              (foco ? `\n\n## Foco desta sessão\nComece por: ${foco}. Mapeie os demais contextos só o suficiente para delimitar este.` : ""),
          },
        },
      ],
    }),
  );

  server.registerResource(
    "metodo",
    "brain-creator://metodo",
    { title: "Método de criação do cérebro", mimeType: "text/markdown" },
    async (uri) => ({ contents: [{ uri: uri.href, mimeType: "text/markdown", text: loadCreationMethod() }] }),
  );

  return server;
}
