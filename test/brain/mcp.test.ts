import { execFileSync } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createBrainServer } from "../../packages/brain/src/mcp/server.js";
import { connect, RULE_BODY, tmpDir } from "../helpers.js";

describe("brain MCP server", () => {
  it("only exposes querying, maintenance and linking (no creation)", async () => {
    const { client } = await connect(createBrainServer({ root: await tmpDir() }));
    const tools = (await client.listTools()).tools.map((t) => t.name).sort();
    expect(tools).toEqual([
      "brain_status", "check_drift", "confirm_document", "connect_brain", "delete_detail", "explore", "find_by_code", "get_document",
      "get_template", "init_brain", "list_documents", "mark_obsolete", "save_detail", "save_document", "search_brain",
      "submit_changes", "validate_brain",
    ]);
    expect((await client.listPrompts()).prompts.map((p) => p.name)).toEqual(["maintain_brain"]);
    const p = await client.getPrompt({ name: "maintain_brain", arguments: { request: "window changed" } });
    const text = (p.messages[0]!.content as { text: string }).text;
    expect(text).toContain("### Check drift");
    expect(text).toContain("## Request\nwindow changed");
  });

  it("without a link, points to connecting or brain-creator; after connecting it works without a restart", async () => {
    const project = await tmpDir("proj-");
    const t = await connect(createBrainServer({ root: project }));
    const st = await t.call("brain_status");
    expect(st.state).toBe("not_configured");
    expect(st.next_step).toContain("connect_brain");
    expect(st.next_step).toContain("brain-creator");
    expect(await t.callError("list_documents")).toMatch(/No \.brain\.json/);

    expect((await t.call("connect_brain", { mode: "local" })).state).toBe("missing");
    await fs.mkdir(path.join(project, "brain"));
    await t.call("init_brain", { project: "P" });
    expect(await t.call("brain_status")).toMatchObject({ state: "empty", mode: "local", brain: path.join(project, "brain") });
  });

  it("maintains a brain opened directly, without a code project (independent of creation)", async () => {
    const brainRepo = await tmpDir("brain-only-");
    await (await connect(createBrainServer({ root: brainRepo, brainOverride: "." }))).call("init_brain", { project: "Shop" });

    const solo = await connect(createBrainServer({ root: brainRepo }));
    expect(await solo.call("brain_status")).toMatchObject({ state: "empty", source: "directory" });
    await solo.call("save_document", { type: "context", id: "orders", title: "Orders", origin: "manual" });
    await solo.call("save_document", { type: "rule", id: "window", title: "Window", context: "orders", body: RULE_BODY, origin: "user", related: ["orders"] });
    await solo.call("confirm_document", { id: "window" });
    await solo.call("mark_obsolete", { id: "orders" });
    expect((await solo.call("search_brain", { query: "tax invoice" })).results[0]).toMatchObject({ id: "window", status: "confirmed" });
    expect((await solo.call("validate_brain")).errors).toEqual([]);
    expect(await solo.callError("check_drift")).toMatch(/without a linked code project/);

    const res = await solo.client.readResource({ uri: "brain://document/window" });
    expect((res.contents[0] as { text: string }).text).toContain("status: confirmed");
  });

  it("check_drift reports removed evidence and evidence changed after the document's last update", async () => {
    const project = await tmpDir("proj-");
    const git = (...args: string[]) => execFileSync("git", ["-C", project, ...args], { stdio: "pipe" });
    git("init", "-q");
    await fs.writeFile(path.join(project, "order.ts"), "class Order {}\n");
    await fs.writeFile(path.join(project, "invoice.ts"), "class Invoice {}\n");
    git("add", ".");
    git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "init");

    const t = await connect(createBrainServer({ root: project }));
    await t.call("connect_brain", { mode: "local" });
    await fs.mkdir(path.join(project, "brain"));
    await t.call("init_brain", { project: "P" });
    await t.call("save_document", { type: "context", id: "sales", title: "Sales", evidence: ["order.ts:1", "gone.ts"] });
    await t.call("save_document", { type: "context", id: "billing", title: "Billing", evidence: ["invoice.ts"] });

    // simulate an old document: last updated before the latest commit of invoice.ts
    const file = path.join(project, "brain/contexts/billing/main.md");
    await fs.writeFile(file, (await fs.readFile(file, "utf8")).replace(/updated_at: .*/, "updated_at: 2000-01-01"));

    const r = await t.call("check_drift");
    expect(r.git).toBe(true);
    expect(r.items.map((i: { id: string; reason: string }) => `${i.id}:${i.reason}`).sort()).toEqual([
      "billing:evidence_changed",
      "sales:evidence_removed",
    ]);
  });
});
