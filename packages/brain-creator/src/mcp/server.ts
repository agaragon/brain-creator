import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { readPackageFile, stripTitle } from "brain";
import { type CreatorConfig, registerTools } from "./tools.js";

export const CREATOR_VERSION = "0.4.0";
export const CREATION_METHOD_PATH = "skills/create/method.md";

/** The method lives in the skill's Markdown: one source for the skill and the prompt. */
export function loadCreationMethod(): string {
  return stripTitle(readPackageFile(import.meta.url, CREATION_METHOD_PATH));
}

export function createCreatorServer(cfg: CreatorConfig): McpServer {
  const server = new McpServer(
    { name: "brain-creator", version: CREATOR_VERSION },
    {
      instructions:
        "Tools to CREATE a project's brain from its code: repository analysis and questions for the user. " +
        "Writing to the brain is done with the 'brain' server's tools. Start with the /brain-creator:create skill.",
    },
  );

  registerTools(server, cfg);

  server.registerPrompt(
    "create_brain",
    {
      title: "Create the project's brain",
      description: "Method to infer the business model from the code and validate it with a few questions.",
      argsSchema: { focus: z.string().optional().describe("Area or context to start with (e.g. 'billing')") },
    },
    ({ focus }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text:
              loadCreationMethod() +
              (focus
                ? `\n\n## Focus of this session\nStart with: ${focus}. Map the other contexts only as much as needed to delimit it.`
                : ""),
          },
        },
      ],
    }),
  );

  server.registerResource(
    "method",
    "brain-creator://method",
    { title: "Brain creation method", mimeType: "text/markdown" },
    async (uri) => ({ contents: [{ uri: uri.href, mimeType: "text/markdown", text: loadCreationMethod() }] }),
  );

  return server;
}
