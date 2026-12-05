import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { isBrain, resolveBrain } from "brain";
import { scanRepository } from "../scanner/scan.js";
import { readRepoFile, searchRepo } from "../repo.js";
import { MAX_OPEN_QUESTIONS, MAX_PER_ROUND, QuestionStore, questionInputSchema } from "../questions/store.js";

/**
 * CREATION tools: read the code and talk to the user. Writing to the brain
 * is the job of the `brain` server (save_document etc.); here the link is
 * only read, to know where to keep the creation state and what not to scan.
 */
export interface CreatorConfig {
  /** Root of the analyzed code project. */
  repoRoot: string;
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

export function registerTools(server: McpServer, cfg: CreatorConfig): void {
  async function brainRoot(): Promise<string | undefined> {
    const res = await resolveBrain(cfg.repoRoot);
    return res.found ? res.brainRoot : undefined;
  }
  async function questions(): Promise<QuestionStore> {
    const root = await brainRoot();
    if (!root || !(await isBrain(root))) {
      throw new Error("No initialized brain in this project. Run the setup with /brain-creator:create.");
    }
    return new QuestionStore(root);
  }
  async function ignorePaths(): Promise<string[]> {
    const root = await brainRoot();
    return root ? [root] : [];
  }

  // ------------------------------------------------------------ repository
  server.registerTool(
    "analyze_repository",
    {
      title: "Analyze repository",
      description:
        "Heuristic scan of the code: stack, directory structure, modules that may be bounded contexts, files with " +
        "domain signals (model, rules, events, use cases, persistence, tests, docs) and recurring type names " +
        "(ubiquitous-language candidates). It is a starting point: read the files before drawing conclusions.",
      inputSchema: {
        path: z.string().default(".").describe("Subdirectory to analyze, relative to the repository root"),
        tree_depth: z.number().int().min(1).max(6).default(3),
        max_per_category: z.number().int().min(5).max(200).default(40),
      },
      annotations: READ_ONLY,
    },
    guard(async ({ path, tree_depth, max_per_category }) =>
      ok(
        await scanRepository(cfg.repoRoot, path, {
          maxTreeDepth: tree_depth,
          maxPerCategory: max_per_category,
          ignorePaths: await ignorePaths(),
        }),
      ),
    ),
  );

  server.registerTool(
    "read_repository_file",
    {
      title: "Read repository file",
      description: "Reads a code file with line numbers (to cite as evidence).",
      inputSchema: {
        path: z.string().describe("Path relative to the repository root"),
        start: z.number().int().min(1).default(1),
        max_lines: z.number().int().min(1).max(2000).default(300),
      },
      annotations: READ_ONLY,
    },
    guard(async ({ path, start, max_lines }) => {
      const r = await readRepoFile(cfg.repoRoot, path, start, max_lines);
      return ok(`${r.path} (${r.total_lines} lines${r.truncated ? ", excerpt" : ""})\n\n${r.content}`);
    }),
  );

  server.registerTool(
    "search_repository",
    {
      title: "Search repository",
      description: "Case-insensitive regular-expression search over the code.",
      inputSchema: {
        pattern: z.string().min(1),
        extensions: z.array(z.string()).optional().describe('E.g. ["ts", "py"]'),
        limit: z.number().int().min(1).max(300).default(50),
      },
      annotations: READ_ONLY,
    },
    guard(async ({ pattern, extensions, limit }) =>
      ok(await searchRepo(cfg.repoRoot, pattern, { extensions, limit, ignorePaths: await ignorePaths() })),
    ),
  );

  // ------------------------------------------------------------- questions
  server.registerTool(
    "add_questions",
    {
      title: "Add questions for the user",
      description:
        `Records questions to validate what was inferred (max ${MAX_PER_ROUND} per round, ${MAX_OPEN_QUESTIONS} open). ` +
        "Only ask what the code cannot answer: rule rationale, business names, boundaries between contexts, whether a " +
        "behavior is a rule or an accident/legacy. Prefer confirmations with a hypothesis or options. " +
        "After recording them, present the questions to the user in the conversation.",
      inputSchema: { questions: z.array(questionInputSchema).min(1).max(MAX_PER_ROUND) },
      annotations: WRITE,
    },
    guard(async ({ questions: qs }) => ok(await (await questions()).add(qs))),
  );

  server.registerTool(
    "list_questions",
    {
      title: "List questions",
      description: "Lists creation questions (by default only open ones, by priority).",
      inputSchema: { status: z.enum(["open", "answered", "discarded", "all"]).default("open") },
      annotations: READ_ONLY,
    },
    guard(async ({ status }) => {
      const q = await questions();
      if (status === "open") return ok(await q.open());
      const all = await q.all();
      return ok(status === "all" ? all : all.filter((x) => x.status === status));
    }),
  );

  server.registerTool(
    "answer_question",
    {
      title: "Record answer",
      description:
        "Records the user's answer. Then update the affected documents (the question's 'documents' field) " +
        "with the brain server's tools.",
      inputSchema: { id: z.string(), answer: z.string().min(1) },
      annotations: WRITE,
    },
    guard(async ({ id, answer }) => ok(await (await questions()).answer(id, answer))),
  );

  server.registerTool(
    "discard_question",
    {
      title: "Discard question",
      description: "Discards a question that no longer makes sense or that the user preferred not to answer.",
      inputSchema: { id: z.string(), reason: z.string().optional() },
      annotations: WRITE,
    },
    guard(async ({ id, reason }) => ok(await (await questions()).discard(id, reason))),
  );
}
