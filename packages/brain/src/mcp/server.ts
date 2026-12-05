import { McpServer, ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import { promises as fs } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { resolveBrain } from "../config.js";
import { readPackageFile, stripTitle } from "../find-up.js";
import { renderConventions } from "../format/self-description.js";
import { BrainStore } from "../store.js";
import { type BrainServerConfig, registerTools } from "./tools.js";

export const BRAIN_VERSION = "0.6.0";
export const MAINTENANCE_METHOD_PATH = "skills/maintain/maintenance.md";

/** The method lives in the skill's Markdown: one source for the skill and the prompt. */
export function loadMaintenanceMethod(): string {
  return stripTitle(readPackageFile(import.meta.url, MAINTENANCE_METHOD_PATH));
}

export function createBrainServer(cfg: BrainServerConfig): McpServer {
  const server = new McpServer(
    { name: "brain", version: BRAIN_VERSION },
    {
      instructions:
        "The project's brain: the source of truth about its domain and business rules. For business questions, " +
        "check search_brain before the code, then explore the best hits to follow the knowledge graph (rules that " +
        "constrain an aggregate, events it emits, contexts it depends on). Before changing code, find_by_code shows " +
        "the business knowledge tied to it. Each concept is a folder: get_document returns its concise main.md and lists " +
        "its detail files, which you open only when needed. 'confirmed' was validated by people; 'draft' is a hypothesis. To change " +
        "the brain, follow the maintain_brain prompt.",
    },
  );

  registerTools(server, cfg);

  server.registerPrompt(
    "maintain_brain",
    {
      title: "Maintain the brain",
      description: "Incorporate feedback, review drafts, check drift against the code, or query the brain.",
      argsSchema: { request: z.string().optional().describe("What to change or check") },
    },
    ({ request }) => ({
      messages: [
        {
          role: "user",
          content: { type: "text", text: loadMaintenanceMethod() + (request ? `\n\n## Request\n${request}` : "") },
        },
      ],
    }),
  );

  async function brainRoot(): Promise<string | undefined> {
    const res = await resolveBrain(cfg.root, cfg.brainOverride);
    return res.found ? res.brainRoot : undefined;
  }

  server.registerResource(
    "index",
    "brain://index",
    { title: "Brain index", mimeType: "text/markdown" },
    async (uri) => {
      const root = await brainRoot();
      let text = "_No brain linked or initialized._";
      if (root) text = await fs.readFile(path.join(root, "README.md"), "utf8").catch(() => text);
      return { contents: [{ uri: uri.href, mimeType: "text/markdown", text }] };
    },
  );

  server.registerResource(
    "conventions",
    "brain://conventions",
    { title: "Format conventions", mimeType: "text/markdown" },
    async (uri) => ({ contents: [{ uri: uri.href, mimeType: "text/markdown", text: renderConventions() }] }),
  );

  server.registerResource(
    "document",
    new ResourceTemplate("brain://document/{id}", {
      list: async () => {
        const root = await brainRoot();
        const docs = root ? await new BrainStore(root).list() : [];
        return {
          resources: docs.map((d) => ({
            uri: `brain://document/${d.meta.id}`,
            name: d.meta.id,
            title: d.meta.title,
            mimeType: "text/markdown",
          })),
        };
      },
    }),
    { title: "Brain document", mimeType: "text/markdown" },
    async (uri, { id }) => {
      const root = await brainRoot();
      if (!root) throw new Error("No brain linked.");
      const doc = await new BrainStore(root).get(String(id));
      if (!doc) throw new Error(`Document not found: ${id}`);
      const text = await fs.readFile(path.join(root, doc.path), "utf8");
      return { contents: [{ uri: uri.href, mimeType: "text/markdown", text }] };
    },
  );

  return server;
}
