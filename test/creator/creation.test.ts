import { promises as fs } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createBrainServer } from "../../packages/brain/src/mcp/server.js";
import { createCreatorServer } from "../../packages/brain-creator/src/mcp/server.js";
import { MAX_OPEN_QUESTIONS, QuestionStore } from "../../packages/brain-creator/src/questions/store.js";
import { connect, FIXTURE, tmpDir } from "../helpers.js";

describe("QuestionStore", () => {
  it("limits questions per round and open ones, skips duplicates and keeps state in .creation/", async () => {
    const root = await tmpDir();
    const q = new QuestionStore(root);
    const mk = (n: number) => ({ question: `Question number ${n}?`, reason: "not in the code" });
    await expect(q.add([1, 2, 3, 4, 5, 6].map(mk))).rejects.toThrow(/At most 5/);

    const { created } = await q.add([1, 2, 3, 4, 5].map(mk));
    expect(created.map((c) => c.id)).toEqual(["Q-001", "Q-002", "Q-003", "Q-004", "Q-005"]);
    await fs.access(path.join(root, ".creation/questions.json"));

    const dup = await q.add([{ question: "question  NUMBER 1", reason: "xxx" }]);
    expect(dup.created).toHaveLength(0);
    expect(dup.skipped[0]).toContain("Q-001");
    await expect(q.add([6, 7, 8].map(mk))).rejects.toThrow(new RegExp(`limit ${MAX_OPEN_QUESTIONS}`));

    await q.answer("Q-001", "Yes");
    await q.discard("Q-002", "irrelevant");
    expect((await q.open()).map((x) => x.id)).toEqual(["Q-003", "Q-004", "Q-005"]);
  });
});

describe("brain-creator MCP server", () => {
  it("only exposes creation tools; writing to the brain belongs to the brain server", async () => {
    const { client } = await connect(createCreatorServer({ repoRoot: FIXTURE }));
    const tools = (await client.listTools()).tools.map((t) => t.name).sort();
    expect(tools).toEqual([
      "add_questions", "analyze_repository", "answer_question", "discard_question", "list_questions",
      "read_repository_file", "search_repository",
    ]);
    const p = await client.getPrompt({ name: "create_brain", arguments: { focus: "billing" } });
    const text = (p.messages[0]!.content as { text: string }).text;
    expect(text).toContain("## Phase 0: resume");
    expect(text).toContain("Start with: billing");
  });

  it("questions require an initialized brain", async () => {
    const { callError } = await connect(createCreatorServer({ repoRoot: await tmpDir() }));
    expect(await callError("list_questions")).toMatch(/\/brain-creator:create/);
  });

  it("returns errors as tool results (path traversal)", async () => {
    const { callError } = await connect(createCreatorServer({ repoRoot: FIXTURE }));
    expect(await callError("read_repository_file", { path: "../../etc/passwd" })).toMatch(/outside the allowed root/);
  });
});

describe("full flow: create with both servers, maintain with brain only", () => {
  it("creates, validates with questions and then maintains without brain-creator", async () => {
    // copy the fixture so the repository stays clean
    const project = await tmpDir("shop-");
    await fs.cp(FIXTURE, project, { recursive: true });

    const brain = await connect(createBrainServer({ root: project }));
    const creator = await connect(createCreatorServer({ repoRoot: project }));

    // setup (what the skill does for the "locally" option)
    await brain.call("connect_brain", { mode: "local" });
    await fs.mkdir(path.join(project, "brain"));
    await brain.call("init_brain", { project: "Shop" });

    // creation
    const scan = await creator.call("analyze_repository");
    expect(scan.candidate_contexts.map((c: { name: string }) => c.name)).toContain("orders");
    expect(JSON.stringify(scan)).not.toContain("CONVENTIONS.md"); // the brain itself is not scanned

    await brain.call("save_document", { type: "context", id: "orders", title: "Orders", evidence: ["src/modules/orders"] });
    const saved = await brain.call("save_document", {
      type: "rule", id: "invoiced-order-cannot-be-cancelled", title: "An invoiced order cannot be cancelled",
      context: "orders", evidence: ["src/modules/orders/domain/order.entity.ts:5"], related: ["orders"],
      body: "## Rule\n\nAn invoiced order cannot be cancelled.\n\n## Rationale\n\n_Hypothesis:_ the tax invoice was issued.\n",
    });
    expect(saved.issues.map((p: { message: string }) => p.message)).toContain('missing section: "Where it is enforced"');

    const { created } = await creator.call("add_questions", {
      questions: [{ question: "Can an invoiced order never be cancelled?", reason: "the code does not say why", documents: ["invoiced-order-cannot-be-cancelled"] }],
    });
    await creator.call("answer_question", { id: created[0].id, answer: "Correct, only through a return." });
    await brain.call("confirm_document", { id: "invoiced-order-cannot-be-cancelled" });

    // creation over: deleting the creation state does not affect the brain
    await fs.rm(path.join(project, "brain/.creation"), { recursive: true });
    expect(await brain.call("brain_status")).toMatchObject({ state: "has_content", documents: 2, confirmed: 1, errors: 0 });

    // maintenance, with the brain server only
    await brain.call("save_document", {
      type: "rule", id: "invoiced-order-cannot-be-cancelled", title: "An invoiced order can only be undone by a return",
      context: "orders", origin: "user", status: "confirmed", related: ["orders"],
      evidence: ["src/modules/orders/domain/order.entity.ts:5"],
    });
    const doc = await brain.call("get_document", { id: "invoiced-order-cannot-be-cancelled" });
    expect(doc).toMatchObject({ title: "An invoiced order can only be undone by a return", status: "confirmed" });
    expect(doc.body).toContain("_Hypothesis:_ the tax invoice was issued."); // body preserved
  });
});
