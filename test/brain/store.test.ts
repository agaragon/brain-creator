import { promises as fs } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { BrainStore, FORMAT_VERSION, readManifest, validateBrain } from "brain";
import { RULE_BODY, tmpDir } from "../helpers.js";

let root: string;
let brain: BrainStore;
const context = (id: string) => ({ type: "context" as const, id, title: id, status: "draft" as const, origin: "inferred" as const, evidence: [], related: [] });

beforeEach(async () => {
  root = await tmpDir();
  brain = new BrainStore(root);
  await brain.init("Shop", "Online sales");
});

describe("self-describing brain", () => {
  it("init creates manifest, conventions, agent instructions and index, and is idempotent", async () => {
    expect(await readManifest(root)).toMatchObject({ format: FORMAT_VERSION, project: "Shop", description: "Online sales" });

    const conventions = await fs.readFile(path.join(root, "CONVENTIONS.md"), "utf8");
    expect(conventions).toContain(`format ${FORMAT_VERSION}`);
    expect(conventions).toContain("`contexts/<context>/rules/<id>/`");
    expect(conventions).toContain("`Rationale`");
    expect(await fs.readFile(path.join(root, "AGENTS.md"), "utf8")).toContain("CONVENTIONS.md");
    expect(await fs.readFile(path.join(root, "CLAUDE.md"), "utf8")).toBe("@AGENTS.md\n");

    await fs.writeFile(path.join(root, "AGENTS.md"), "customized");
    expect(await brain.init("Another name")).toEqual({ created: [] });
    expect(await fs.readFile(path.join(root, "AGENTS.md"), "utf8")).toBe("customized");
    expect((await readManifest(root))!.project).toBe("Shop");
  });

  it("self-description files and tool directories are not documents", async () => {
    await fs.mkdir(path.join(root, ".creation"));
    await fs.writeFile(path.join(root, ".creation/note.md"), "no frontmatter");
    expect(await validateBrain(brain)).toEqual([]);
  });

  it("refuses to write outside a brain or into a newer format than supported", async () => {
    const other = new BrainStore(await tmpDir());
    await expect(other.save(context("x"))).rejects.toThrow(/Not a brain/);

    await fs.writeFile(path.join(root, ".brain/manifest.json"), JSON.stringify({ format: FORMAT_VERSION + 1, project: "Shop" }));
    await expect(brain.save(context("x"))).rejects.toThrow(/Update the brain plugin/);
    expect((await validateBrain(brain))[0]!.message).toMatch(/format/);
  });
});

describe("BrainStore", () => {
  it("saves documents at their canonical path and builds the index", async () => {
    await brain.save(context("orders"));
    const r = await brain.save({
      type: "rule", id: "invoiced-order-cannot-be-cancelled", title: "An invoiced order cannot be cancelled",
      context: "orders", body: RULE_BODY, status: "draft", origin: "inferred",
      evidence: ["src/order.ts:5"], related: ["orders"],
    });
    expect(r.path).toBe("contexts/orders/rules/invoiced-order-cannot-be-cancelled/main.md");
    expect(await fs.readFile(path.join(root, r.path), "utf8")).toMatch(/^---\nid: invoiced-order-cannot-be-cancelled\ntype: rule\n/);
    const index = await fs.readFile(path.join(root, "README.md"), "utf8");
    expect(index).toContain("# Brain: Shop");
    expect(index).toContain("[An invoiced order cannot be cancelled](contexts/orders/rules/invoiced-order-cannot-be-cancelled/main.md)");
  });

  it("uses the template when the body is omitted and keeps the body when only the status changes", async () => {
    await brain.save(context("orders"));
    expect((await brain.get("orders"))!.body).toContain("## Purpose");
    await brain.save({ ...context("orders"), title: "Orders and cart", body: "## Purpose\n\nSell.\n" });
    await brain.setStatus("orders", "confirmed", "user");
    const after = await brain.get("orders");
    expect(after!.meta).toMatchObject({ status: "confirmed", origin: "user", title: "Orders and cart" });
    expect(after!.body).toContain("Sell.");
  });

  it("moves the file when the context changes and refuses a repeated id with another type", async () => {
    await brain.save(context("orders"));
    await brain.save(context("billing"));
    const term = { type: "term" as const, id: "invoice", title: "Invoice", status: "draft" as const, origin: "inferred" as const, evidence: [], related: [] };
    await brain.save({ ...term, context: "orders" });
    await brain.save({ ...term, context: "billing" });
    expect((await brain.list({ type: "term" })).map((d) => d.path)).toEqual(["contexts/billing/glossary/invoice/main.md"]);
    await expect(brain.save({ ...term, type: "rule", context: "billing" })).rejects.toThrow(/unique/);
  });

  it("searches ignoring accents and case", async () => {
    await brain.save(context("orders"));
    await brain.save({ type: "rule", id: "invoiced-order-cannot-be-cancelled", title: "Cancellation", context: "orders", body: RULE_BODY + "\nAlso applies to café orders.\n", status: "draft", origin: "inferred", evidence: [], related: [] });
    const { hits } = await brain.search("TAX INVOICE");
    expect(hits[0]!.doc.meta.id).toBe("invoiced-order-cannot-be-cancelled");
    expect(hits[0]!.excerpt).toContain("tax invoice");
    expect((await brain.search("CAFE")).hits[0]!.excerpt).toContain("café orders");
  });
});

describe("validateBrain", () => {
  it("reports integrity errors and incomplete content", async () => {
    await brain.save({ ...context("orders"), status: "confirmed", evidence: ["does/not/exist.ts"], related: ["ghost"] });
    await fs.mkdir(path.join(root, "contexts/x/rules/r"), { recursive: true });
    await fs.writeFile(path.join(root, "contexts/x/rules/r/main.md"), "---\nid: r\ntype: rule\ntitle: R\ncontext: unknown\n---\n" + RULE_BODY);
    await fs.writeFile(path.join(root, "contexts/x/loose.md"), "no frontmatter");

    const messages = (await validateBrain(brain, root)).map((i) => `${i.level}:${i.message}`);
    expect(messages).toEqual(expect.arrayContaining([
      'error:related document "ghost" does not exist',
      'error:context "unknown" does not exist',
      "error:not inside a concept folder: every document is a folder with a main.md (e.g. loose/main.md)",
      'warning:empty section: "Purpose"',
      "warning:confirmed but with origin 'inferred'",
      "warning:evidence not found in the code repository: does/not/exist.ts",
      "warning:expected location: contexts/unknown/rules/r/main.md",
    ]));
    // without a linked code project, evidence is not checked
    expect((await validateBrain(brain)).some((i) => i.message.includes("evidence"))).toBe(false);
  });
});
