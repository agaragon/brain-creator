import { promises as fs } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { BrainStore, inspect, validateBrain } from "brain";
import { createBrainServer } from "../../packages/brain/src/mcp/server.js";
import { connect, RULE_BODY, tmpDir } from "../helpers.js";

type Input = Parameters<BrainStore["save"]>[0];
const doc = (d: Partial<Input> & Pick<Input, "type" | "id" | "title">): Input => ({
  status: "draft", origin: "inferred", evidence: [], related: [], ...d,
});
const read = (...p: string[]) => fs.readFile(path.join(root, ...p), "utf8");
const exists = (...p: string[]) => fs.access(path.join(root, ...p)).then(() => true, () => false);

let root: string;
let brain: BrainStore;

beforeEach(async () => {
  root = await tmpDir("folders-");
  brain = new BrainStore(root);
  await brain.init("Bank");
  await brain.save(doc({ type: "context", id: "accounts", title: "Accounts" }));
  await brain.save(doc({ type: "context", id: "payments", title: "Payments" }));
  await brain.save(doc({
    type: "aggregate", id: "account", title: "Account", context: "accounts",
    body: "## Description\n\nA customer's deposit account. See [the lifecycle](lifecycle.md).\n",
  }));
  await brain.save(doc({
    type: "rule", id: "no-overdraft", title: "Accounts cannot be overdrawn", context: "accounts",
    relations: { applies_to: ["account"] }, body: RULE_BODY,
  }));
  await brain.saveDetail("account", "lifecycle", "Lifecycle in detail",
    "An account is opened, may be frozen by compliance and is closed when the balance is zero.\n\nFreezing blocks debits.");
});

describe("concept folders", () => {
  it("stores each concept as a folder with main.md, a generated README.md and detail files", async () => {
    const dir = "contexts/accounts/model/account";
    expect(await read(dir, "main.md")).toMatch(/^---\nid: account\n/);
    expect(await read(dir, "lifecycle.md")).toBe(
      "# Lifecycle in detail\n\nAn account is opened, may be frozen by compliance and is closed when the balance is zero.\n\nFreezing blocks debits.\n",
    );
    const index = await read(dir, "README.md");
    expect(index).toContain("# Account");
    expect(index).toContain("**[Main document](main.md)**");
    expect(index).toContain("- [Lifecycle in detail](lifecycle.md): An account is opened, may be frozen by compliance and is closed when the balance is zero.");
    expect(index).toContain("- **constrained_by** 📝 [Accounts cannot be overdrawn](../../rules/no-overdraft/main.md) (rule)");
    expect(index).toContain("context [Accounts](../../main.md)");

    // a context folder indexes its concepts; the root index links main documents and counts details
    expect(await read("contexts/accounts/README.md")).toContain("- 📝 [Account](model/account/main.md)");
    expect(await read("README.md")).toContain("[Account](contexts/accounts/model/account/main.md) `account` · [1 detail](contexts/accounts/model/account/README.md)");

    const [account] = await brain.list({ type: "aggregate" });
    expect(account).toMatchObject({ dir, path: `${dir}/main.md`, details: [{ name: "lifecycle", title: "Lifecycle in detail" }] });
  });

  it("moves the whole folder, details included, when a concept changes context", async () => {
    const account = (await brain.get("account"))!;
    await brain.save({ ...account.meta, context: "payments", body: account.body });
    expect(await exists("contexts/accounts/model/account")).toBe(false);
    expect(await read("contexts/payments/model/account/lifecycle.md")).toContain("Freezing blocks debits.");
    // indexes of other concepts follow the move
    expect(await read("contexts/accounts/rules/no-overdraft/README.md")).toContain("(../../../payments/model/account/main.md)");
  });

  it("manages detail files and refuses reserved or invalid names", async () => {
    await expect(brain.saveDetail("account", "main", "x", "y")).rejects.toThrow(/Invalid detail name/);
    await expect(brain.saveDetail("account", "Edge Cases", "x", "y")).rejects.toThrow(/kebab-case/);
    await expect(brain.saveDetail("ghost", "x", "x", "y")).rejects.toThrow(/not found/);
    await brain.saveDetail("account", "lifecycle", "Lifecycle", "# Old heading\n\nReplaced.");
    expect(await read("contexts/accounts/model/account/lifecycle.md")).toBe("# Lifecycle\n\nReplaced.\n");
    await expect(brain.getDetail("account", "history")).rejects.toThrow(/Details: lifecycle/);
    expect(await brain.deleteDetail("account", "lifecycle")).toBe("contexts/accounts/model/account/lifecycle.md");
    expect(await read("contexts/accounts/model/account/README.md")).not.toContain("## Details");
  });

  it("validates the folder: long main.md, stray files, broken links, empty details", async () => {
    await brain.save(doc({
      type: "term", id: "balance", title: "Balance", context: "accounts",
      body: `## Definition\n\n${"word ".repeat(520)}\n\nSee [history](history.md).\n`,
    }));
    await fs.writeFile(path.join(root, "contexts/accounts/rules/loose.md"), "---\nid: loose\n---\n");
    await fs.writeFile(path.join(root, "contexts/accounts/model/account/notes.md"), "# Notes\n\n<!-- todo -->\n");
    const messages = (await validateBrain(brain)).map((i) => `${i.level}:${i.document}:${i.message}`);
    expect(messages).toEqual(expect.arrayContaining([
      expect.stringMatching(/^warning:contexts\/accounts\/glossary\/balance\/main\.md:main\.md has 5\d\d words \(aim for about 500\)/),
      "warning:contexts/accounts/glossary/balance/main.md:broken link: history.md",
      "error:contexts/accounts/rules/loose.md:not inside a concept folder: every document is a folder with a main.md (e.g. loose/main.md)",
      "warning:contexts/accounts/model/account/notes.md:empty detail file",
    ]));
    expect(messages.some((m) => m.includes("lifecycle.md"))).toBe(false); // the link from account/main.md resolves
  });
});

describe("search across details", () => {
  it("finds content that lives only in a detail file, once per concept", async () => {
    const { hits } = await brain.search("frozen compliance");
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ doc: { meta: { id: "account" } }, detail: { name: "lifecycle" }, also_in: [] });
    expect(hits[0]!.excerpt).toContain("frozen by compliance");

    const account = (await brain.search("account deposit lifecycle")).hits.find((h) => h.doc.meta.id === "account")!;
    expect(account.detail).toBeUndefined(); // main.md wins when both match
    expect(account.also_in).toEqual(["lifecycle"]);
  });
});

describe("detail tools", () => {
  it("lists details in get_document, reads one on demand and saves new ones", async () => {
    const t = await connect(createBrainServer({ root }));
    const d = await t.call("get_document", { id: "account" });
    expect(d.details).toEqual([{
      name: "lifecycle", title: "Lifecycle in detail",
      summary: "An account is opened, may be frozen by compliance and is closed when the balance is zero.", words: 24,
    }]);
    expect(d.words).toBeGreaterThan(0);
    expect((await t.call("get_document", { id: "account", detail: "lifecycle" })).body).toContain("Freezing blocks debits.");

    expect(await t.call("save_detail", { id: "no-overdraft", name: "examples", title: "Examples", body: "A debit of 10 on a balance of 5 is refused." }))
      .toMatchObject({ saved: "contexts/accounts/rules/no-overdraft/examples.md", issues: [] });
    expect((await t.call("search_brain", { query: "debit refused" })).results[0]).toMatchObject({ id: "no-overdraft", file: "examples" });
    expect((await t.call("get_template", { type: "rule" }))).toMatchObject({ main_word_target: 500, suggested_details: expect.arrayContaining(["examples"]) });
    expect(await t.call("delete_detail", { id: "no-overdraft", name: "examples" })).toEqual({ deleted: "contexts/accounts/rules/no-overdraft/examples.md" });
  });
});

describe("upgrade from format 1 (one file per document)", () => {
  it("reports the outdated format, refuses to work on it and upgrades it with init", async () => {
    const old = await tmpDir("v1-");
    const write = async (p: string, text: string) => {
      await fs.mkdir(path.dirname(path.join(old, p)), { recursive: true });
      await fs.writeFile(path.join(old, p), text);
    };
    await write(".brain/manifest.json", JSON.stringify({ format: 1, project: "Old" }));
    await write("AGENTS.md", "customized");
    await write("contexts/sales/README.md", "---\nid: sales\ntype: context\ntitle: Sales\n---\n\n## Purpose\n\nSell.\n");
    await write("contexts/sales/rules/min-order.md", "---\nid: min-order\ntype: rule\ntitle: Minimum order\ncontext: sales\n---\n\n## Rule\n\nAt least 10.\n");
    await write("decisions/adr-1.md", "---\nid: adr-1\ntype: decision\ntitle: ADR 1\n---\n\n## Decision\n\nYes.\n");

    expect(await inspect(old, ".")).toMatchObject({ state: "outdated_format", format: 1 });
    const store = new BrainStore(old);
    await expect(store.loadAll()).rejects.toThrow(/format 1.*init_brain/);
    await expect(store.save(doc({ type: "context", id: "x", title: "X" }))).rejects.toThrow(/format 1/);

    const t = await connect(createBrainServer({ root: old, brainOverride: "." }));
    expect((await t.call("brain_status")).next_step).toMatch(/upgrade the brain with init_brain/);
    const r = await t.call("init_brain", { project: "Old" });
    expect(r.upgraded).toMatchObject({ from: 1, to: 2 });
    expect(r.upgraded.moved.sort()).toEqual([
      "contexts/sales/README.md → contexts/sales/main.md",
      "contexts/sales/rules/min-order.md → contexts/sales/rules/min-order/main.md",
      "decisions/adr-1.md → decisions/adr-1/main.md",
    ]);
    expect(await inspect(old, ".")).toMatchObject({ state: "has_content", format: 2, documents: 3 });
    expect((await validateBrain(store)).filter((i) => i.level === "error")).toEqual([]);
    expect(await fs.readFile(path.join(old, "contexts/sales/README.md"), "utf8")).toContain("> Generated index of this folder");
    expect(await fs.readFile(path.join(old, "AGENTS.md"), "utf8")).toContain("main.md"); // rewritten, as the note says
    expect((await t.call("init_brain", { project: "Old" })).upgraded).toBeUndefined(); // idempotent
  });
});
