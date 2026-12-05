import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { LINK_FILE, resolveBrain, writeProjectLink } from "../config.js";
import { detectDrift } from "../drift.js";
import { submitChanges } from "../git.js";
import { DOC_TYPES, ORIGINS, SECTIONS, STATUSES, slugSchema, templateBody } from "../format/model.js";
import { inspect, type BrainState } from "../status.js";
import { BrainStore } from "../store.js";
import { validateBrain } from "../validate.js";

export interface BrainServerConfig {
  /** Working directory: a code project (with .brain.json) or the brain itself. */
  root: string;
  /** Forces the brain location (--brain / BRAIN_DIR). */
  brainOverride?: string;
}

type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };

function ok(data: unknown): ToolResult {
  return { content: [{ type: "text", text: typeof data === "string" ? data : JSON.stringify(data, null, 2) }] };
}

function guard<A>(fn: (args: A) => Promise<ToolResult>) {
  return async (args: A): Promise<ToolResult> => {
    try {
      return await fn(args);
    } catch (e) {
      return { content: [{ type: "text", text: `Error: ${(e as Error).message}` }], isError: true };
    }
  };
}

const READ_ONLY = { readOnlyHint: true, openWorldHint: false } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;

const NEXT_STEP: Record<BrainState, string> = {
  not_configured:
    "No brain is linked. To use an existing one: clone it (if it is on GitHub) and call connect_brain. " +
    "To create a new one from the code, use the brain-creator plugin (/brain-creator:create).",
  missing: "The linked brain is not on this machine: clone the repository given in 'remote' into 'brain'.",
  not_initialized: "The directory is not a brain: call init_brain if that is the intent.",
  empty: "The brain has no documents. To fill it from the code, use brain-creator; or create documents with save_document.",
  has_content: "Ready for querying and maintenance (prompt maintain_brain).",
};

/**
 * Brain tools: querying and maintenance. Nothing here depends on how the
 * brain was created.
 */
export function registerTools(server: McpServer, cfg: BrainServerConfig): void {
  async function ctx() {
    const res = await resolveBrain(cfg.root, cfg.brainOverride);
    if (!res.found) throw new Error(`${res.reason} ${NEXT_STEP.not_configured}`);
    return { brainRoot: res.brainRoot, codeRoot: res.codeRoot, brain: new BrainStore(res.brainRoot) };
  }

  // ------------------------------------------------------------------ link
  server.registerTool(
    "brain_status",
    {
      title: "Brain status",
      description:
        "Where the brain is and what it contains (documents by status, format, validation errors). " +
        "Call it before any work with the brain.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    guard(async () => {
      const status = await inspect(cfg.root, cfg.brainOverride);
      if (status.state !== "has_content" && status.state !== "empty") {
        return ok({ ...status, next_step: NEXT_STEP[status.state] });
      }
      const { brain, codeRoot } = await ctx();
      const issues = await validateBrain(brain, codeRoot);
      return ok({
        ...status,
        errors: issues.filter((i) => i.level === "error").length,
        warnings: issues.filter((i) => i.level === "warning").length,
        next_step: NEXT_STEP[status.state],
      });
    }),
  );

  server.registerTool(
    "connect_brain",
    {
      title: "Connect the project to a brain",
      description:
        `Links the current project to a brain by writing ${LINK_FILE} at its root. Mode 'github': the brain is its own ` +
        "repository, cloned at 'path' (which becomes ignored by the project's Git). Mode 'local': the brain is a directory " +
        "committed with the project (or any local directory). Clones or creates nothing besides the link file.",
      inputSchema: {
        mode: z.enum(["local", "github"]),
        path: z.string().default("brain").describe("Brain directory, relative to the project root"),
        remote: z.string().optional().describe("owner/name of the brain repository (github mode)"),
      },
      annotations: { ...WRITE, idempotentHint: true },
    },
    guard(async ({ mode, path, remote }) => {
      const { link, gitignoreUpdated } = await writeProjectLink(cfg.root, { mode, path, remote });
      const status = await inspect(cfg.root, cfg.brainOverride);
      return ok({ file: LINK_FILE, link, gitignore_updated: gitignoreUpdated, state: status.state, message: status.message });
    }),
  );

  server.registerTool(
    "init_brain",
    {
      title: "Initialize brain",
      description:
        "Creates the structure of an empty brain in the linked directory: manifest, CONVENTIONS.md, AGENTS.md and index. " +
        "Idempotent: never deletes or overwrites documents.",
      inputSchema: {
        project: z.string().min(1).describe("Project name"),
        description: z.string().optional().describe("One or two sentences on what the system does for the business"),
      },
      annotations: { ...WRITE, idempotentHint: true },
    },
    guard(async ({ project, description }) => {
      const { brain, brainRoot } = await ctx();
      return ok({ brain: brainRoot, created: await brain.init(project, description) });
    }),
  );

  // ----------------------------------------------------------------- query
  server.registerTool(
    "list_documents",
    {
      title: "List documents",
      description: "Lists brain documents (id, type, title, context, status), with optional filters.",
      inputSchema: {
        type: z.enum(DOC_TYPES).optional(),
        context: z.string().optional(),
        status: z.enum(STATUSES).optional(),
      },
      annotations: READ_ONLY,
    },
    guard(async (filter) =>
      ok(
        (await (await ctx()).brain.list(filter)).map((d) => ({
          id: d.meta.id,
          type: d.meta.type,
          title: d.meta.title,
          context: d.meta.context,
          status: d.meta.status,
          path: d.path,
        })),
      ),
    ),
  );

  server.registerTool(
    "get_document",
    {
      title: "Get document",
      description: "Returns the full content of a brain document by id.",
      inputSchema: { id: slugSchema },
      annotations: READ_ONLY,
    },
    guard(async ({ id }) => {
      const d = await (await ctx()).brain.get(id);
      if (!d) throw new Error(`Document not found: ${id}`);
      return ok({ ...d.meta, path: d.path, body: d.body });
    }),
  );

  server.registerTool(
    "search_brain",
    {
      title: "Search the brain",
      description:
        "Text search (accent- and case-insensitive) over brain documents. Use it before answering business questions.",
      inputSchema: {
        query: z.string().min(1),
        type: z.enum(DOC_TYPES).optional(),
        context: z.string().optional(),
        limit: z.number().int().min(1).max(50).default(10),
      },
      annotations: READ_ONLY,
    },
    guard(async ({ query, type, context, limit }) =>
      ok(
        (await (await ctx()).brain.search(query, { type, context }, limit)).map((r) => ({
          id: r.doc.meta.id,
          type: r.doc.meta.type,
          title: r.doc.meta.title,
          status: r.doc.meta.status,
          score: r.score,
          excerpt: r.excerpt,
        })),
      ),
    ),
  );

  server.registerTool(
    "get_template",
    {
      title: "Document template",
      description: "Expected sections for a document type, with guidance for each one.",
      inputSchema: { type: z.enum(DOC_TYPES) },
      annotations: READ_ONLY,
    },
    guard(async ({ type }) => ok({ type, sections: SECTIONS[type], template_body: templateBody(type) })),
  );

  // ----------------------------------------------------------- maintenance
  server.registerTool(
    "save_document",
    {
      title: "Save document",
      description:
        "Creates or updates a brain document. Deduced knowledge is saved with status 'draft' and origin 'inferred', with " +
        "evidence (path[:line]). Knowledge stated by a person: origin 'user'. The body follows the sections from " +
        "get_template; if omitted, the current body (or the template) is kept. Regenerates the index.",
      inputSchema: {
        type: z.enum(DOC_TYPES),
        id: slugSchema.describe("Unique kebab-case identifier"),
        title: z.string().min(1).describe("Title in business language"),
        context: slugSchema.optional().describe("Context id (required except for context and decision)"),
        body: z.string().optional().describe("Markdown body, with the type's '## ...' sections"),
        status: z.enum(STATUSES).default("draft"),
        origin: z.enum(ORIGINS).default("inferred"),
        evidence: z.array(z.string()).default([]),
        related: z.array(slugSchema).default([]),
      },
      annotations: { ...WRITE, idempotentHint: true },
    },
    guard(async (args) => {
      const { brain, codeRoot } = await ctx();
      const doc = await brain.save(args);
      const issues = (await validateBrain(brain, codeRoot)).filter((i) => i.document === doc.path);
      return ok({ saved: doc.path, id: doc.meta.id, status: doc.meta.status, issues });
    }),
  );

  server.registerTool(
    "confirm_document",
    {
      title: "Confirm document",
      description:
        "Marks a document as validated by a person (status 'confirmed', origin 'user'). " +
        "Use only after the user explicitly validated the content.",
      inputSchema: { id: slugSchema },
      annotations: { ...WRITE, idempotentHint: true },
    },
    guard(async ({ id }) => {
      const doc = await (await ctx()).brain.setStatus(id, "confirmed", "user");
      return ok({ id, status: doc.meta.status, path: doc.path });
    }),
  );

  server.registerTool(
    "mark_obsolete",
    {
      title: "Mark document as obsolete",
      description: "Keeps the document for history but flags it as no longer valid.",
      inputSchema: { id: slugSchema },
      annotations: { ...WRITE, idempotentHint: true },
    },
    guard(async ({ id }) => {
      const doc = await (await ctx()).brain.setStatus(id, "obsolete");
      return ok({ id, status: doc.meta.status, path: doc.path });
    }),
  );

  server.registerTool(
    "submit_changes",
    {
      title: "Submit changes as a pull request",
      description:
        "Maintenance changes reach the brain only through pull requests: never push to main/master. This commits the " +
        "brain's pending changes to a branch (a new 'brain/<title>' branch when on the default branch; the current " +
        "branch otherwise), pushes it and opens a pull request against the default branch. Anyone may approve it. " +
        "Call it once the user approved the changes, grouping related changes in one pull request.",
      inputSchema: {
        title: z.string().min(5).describe("Short summary, e.g. 'rule(orders): invoiced orders can only be undone by a return'"),
        body: z
          .string()
          .min(10)
          .describe("What changed and why: source (feedback, drift, review), documents affected, evidence"),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    guard(async ({ title, body }) => {
      const { brain, brainRoot, codeRoot } = await ctx();
      const errors = (await validateBrain(brain, codeRoot)).filter((i) => i.level === "error");
      if (errors.length) {
        throw new Error(`Fix the validation errors before submitting: ${errors.map((e) => `${e.document}: ${e.message}`).join("; ")}`);
      }
      return ok(await submitChanges(brainRoot, { title, body }));
    }),
  );

  server.registerTool(
    "validate_brain",
    {
      title: "Validate brain",
      description:
        "Checks the manifest, frontmatter, duplicate ids, missing contexts and related documents, empty sections and, " +
        "when the code project is available, evidence that no longer exists.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    guard(async () => {
      const { brain, codeRoot } = await ctx();
      const issues = await validateBrain(brain, codeRoot);
      return ok({ errors: issues.filter((i) => i.level === "error"), warnings: issues.filter((i) => i.level === "warning") });
    }),
  );

  server.registerTool(
    "check_drift",
    {
      title: "Check drift against the code",
      description:
        "Lists documents that may be out of date: evidence removed from the code, or changed (per Git) after the " +
        "document's last update. Requires the brain to be linked to a code project.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    guard(async () => {
      const { brain, codeRoot } = await ctx();
      if (!codeRoot) throw new Error("The brain was opened directly, without a linked code project. Run from the project.");
      return ok(await detectDrift(brain, codeRoot));
    }),
  );
}
