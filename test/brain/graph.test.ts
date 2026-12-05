import { promises as fs } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { BrainStore, validateBrain } from "brain";
import { BrainGraph } from "../../packages/brain/src/graph.js";
import { synonymGroups, wordMatches } from "../../packages/brain/src/search.js";
import { createBrainServer } from "../../packages/brain/src/mcp/server.js";
import { connect, RULE_BODY, tmpDir } from "../helpers.js";

type Input = Parameters<BrainStore["save"]>[0];
const doc = (d: Partial<Input> & Pick<Input, "type" | "id" | "title">): Input => ({
  status: "draft", origin: "inferred", evidence: [], related: [], ...d,
});

let root: string;
let brain: BrainStore;

/** A small shop: Orders depends on Catalog; Billing depends on Orders. */
beforeEach(async () => {
  root = await tmpDir("graph-");
  brain = new BrainStore(root);
  await brain.init("Shop");
  for (const d of [
    doc({ type: "context", id: "catalog", title: "Catalog" }),
    doc({ type: "context", id: "orders", title: "Orders", relations: { depends_on: ["catalog"] } }),
    doc({ type: "context", id: "billing", title: "Billing", relations: { depends_on: ["orders"] } }),
    doc({
      type: "term", id: "customer", title: "Customer", context: "orders", status: "confirmed", origin: "user",
      body: "## Definition\n\nWho places orders.\n\n## Synonyms and terms to avoid\n\n- Client\n- Avoid: buyer (used by marketing)\n\n## In the code\n\n`Customer`\n",
    }),
    doc({
      type: "aggregate", id: "order", title: "Order", context: "orders", evidence: ["src/orders/order.ts:10"],
      relations: { emits: ["order-cancelled"] },
      body: "## Description\n\nA purchase by a customer.\n\n## Lifecycle\n\ndraft, placed, invoiced, cancelled\n",
    }),
    doc({
      type: "rule", id: "invoiced-order-cannot-be-cancelled", title: "An invoiced order cannot be cancelled",
      context: "orders", status: "confirmed", origin: "user", evidence: ["src/orders/cancel.ts:3"],
      relations: { applies_to: ["order"] }, body: RULE_BODY,
    }),
    doc({
      type: "rule", id: "old-cancellation-window", title: "Orders can be cancelled within 24 hours", context: "orders",
      status: "obsolete", relations: { applies_to: ["order"] }, body: "## Rule\n\nCancellation window of 24 hours.\n",
    }),
    doc({
      type: "event", id: "order-cancelled", title: "Order cancelled", context: "orders",
      body: "## When it happens\n\nA client cancels an order before it is invoiced.\n",
    }),
    doc({
      type: "use-case", id: "refund-cancelled-order", title: "Refund a cancelled order", context: "billing",
      evidence: ["src/billing/refund.ts"], relations: { triggered_by: ["order-cancelled"] },
      body: "## Actor and goal\n\nBilling returns the money to the customer.\n",
    }),
  ]) await brain.save(d);
});

describe("knowledge graph", () => {
  it("stores typed relations in the frontmatter and draws the context map in the index", async () => {
    const file = await fs.readFile(path.join(root, "contexts/orders/rules/invoiced-order-cannot-be-cancelled/main.md"), "utf8");
    expect(file).toContain("relations:\n  applies_to:\n    - order");
    expect(await fs.readFile(path.join(root, "contexts/catalog/main.md"), "utf8")).not.toContain("relations");
    const index = await fs.readFile(path.join(root, "README.md"), "utf8");
    expect(index).toContain("```mermaid");
    expect(index).toMatch(/c\d -->\|depends on\| c\d/);
  });

  it("navigates relations in both directions, labelled from each side", async () => {
    const graph = new BrainGraph((await brain.loadAll()).docs);
    const links = graph.links("order").map((l) => `${l.relation}:${l.id}`);
    expect(links).toEqual(expect.arrayContaining([
      "emits:order-cancelled", "constrained_by:invoiced-order-cannot-be-cancelled", "in_context:orders",
    ]));
    expect(links).not.toContain("constrained_by:old-cancellation-window"); // obsolete hidden by default
    expect(graph.links("order", { includeObsolete: true }).map((l) => l.id)).toContain("old-cancellation-window");
    expect(graph.links("orders").map((l) => `${l.relation}:${l.id}`)).toEqual(expect.arrayContaining([
      "depends_on:catalog", "depended_on_by:billing", "contains:order",
    ]));
  });

  it("explores across contexts without flooding through context membership", async () => {
    const graph = new BrainGraph((await brain.loadAll()).docs);
    const r = graph.explore("invoiced-order-cannot-be-cancelled", { depth: 3 });
    const ids = r.nodes.map((n) => n.id);
    // rule -> order -> order-cancelled -> refund (in another context)
    expect(ids).toEqual(expect.arrayContaining(["order", "order-cancelled", "refund-cancelled-order"]));
    expect(r.nodes.find((n) => n.id === "refund-cancelled-order")!.distance).toBe(3);
    // reaching the "orders" context does not pull in all its members (e.g. the glossary)
    expect(ids).not.toContain("customer");
    expect(r.edges).toContainEqual({ from: "order", relation: "emits", to: "order-cancelled" });
  });

  it("finds what a code change may affect", async () => {
    const graph = new BrainGraph((await brain.loadAll()).docs);
    const r = graph.byCode("./src/orders/order.ts");
    expect(r.documents.map((d) => d.id)).toEqual(["order"]);
    expect(r.linked_documents.map((d) => `${d.relation}:${d.id}`).sort()).toEqual([
      "constrained_by:invoiced-order-cannot-be-cancelled", "emits:order-cancelled",
    ]);
    expect(graph.byCode("src/orders/").documents.map((d) => d.id).sort()).toEqual(["invoiced-order-cannot-be-cancelled", "order"]);
    expect(graph.byCode("src/ord").documents).toEqual([]); // whole path segments only
  });

  it("validates relations: missing targets, unexpected types, obsolete targets and context map cycles", async () => {
    await brain.save(doc({ type: "context", id: "catalog", title: "Catalog", relations: { depends_on: ["billing"] } }));
    await brain.save(doc({ type: "rule", id: "r1", title: "R1", context: "orders", body: RULE_BODY, relations: { applies_to: ["ghost", "orders"] } }));
    await brain.save(doc({ type: "event", id: "e1", title: "E1", context: "orders", relations: { emits: ["order-cancelled"], applies_to: ["old-cancellation-window"] } }));
    const messages = (await validateBrain(brain)).map((i) => `${i.level}:${i.message}`);
    expect(messages).toEqual(expect.arrayContaining([
      'error:applies_to: document "ghost" does not exist',
      'warning:applies_to → "orders": expected aggregate, term, use-case, event, found context',
      "warning:relation \"emits\" is meant for aggregate, use-case, not event",
      'warning:applies_to → "old-cancellation-window": the target is obsolete',
      expect.stringMatching(/^warning:context map cycle: (\w+ → ){3}\w+$/),
    ]));
    expect(messages.filter((m) => m.includes("cycle"))).toHaveLength(1);
    await expect(brain.save(doc({ type: "rule", id: "r2", title: "R2", context: "orders", relations: { enforces: ["order"] } as never }))).rejects.toThrow(/enforces/);
  });
});

describe("search", () => {
  it("matches inflections and word beginnings, not arbitrary fragments", () => {
    expect(wordMatches("orders", "order")).toBe(true);
    expect(wordMatches("cancel", "cancellation")).toBe(true);
    expect(wordMatches("invoice", "invoiced")).toBe(true);
    expect(wordMatches("or", "order")).toBe(false);
    expect(wordMatches("cancellations", "cancel")).toBe(false);
  });

  it("ranks by relevance, preferring title hits and confirmed documents", async () => {
    const { hits } = await brain.search("invoiced orders cancelled");
    expect(hits[0]!.doc.meta.id).toBe("invoiced-order-cannot-be-cancelled");
    expect(hits.map((h) => h.doc.meta.id)).not.toContain("old-cancellation-window");
    const withObsolete = await brain.search("24 hours", { includeObsolete: true });
    expect(withObsolete.hits[0]!.doc.meta.id).toBe("old-cancellation-window");
  });

  it("expands the query with synonyms from the glossary", async () => {
    expect(synonymGroups((await brain.loadAll()).docs)).toEqual([["Customer", "Client", "buyer"]]);
    // "buyer" appears nowhere but in the glossary; the event says "client", the use case says "customer"
    const r = await brain.search("buyer");
    expect(r.expanded_with).toEqual(["Customer", "Client"]);
    expect(r.hits.map((h) => h.doc.meta.id)).toEqual(expect.arrayContaining(["customer", "order-cancelled", "refund-cancelled-order"]));
    expect(r.hits[0]!.doc.meta.id).toBe("customer");
  });

  it("filters by context and type without changing the scores", async () => {
    const all = await brain.search("order");
    const billing = await brain.search("order", { context: "billing" });
    expect(billing.hits.map((h) => h.doc.meta.id)).toEqual(["refund-cancelled-order"]);
    const refund = billing.hits.find((h) => h.doc.meta.id === "refund-cancelled-order")!;
    expect(refund.score).toBe(all.hits.find((h) => h.doc.meta.id === "refund-cancelled-order")!.score);
    expect((await brain.search("order", { type: "event" })).hits.map((h) => h.doc.meta.id)).toEqual(["order-cancelled"]);
  });
});

describe("graph and search tools", () => {
  it("exposes search with hierarchy, explore, find_by_code, links and relation templates", async () => {
    const t = await connect(createBrainServer({ root }));

    const s = await t.call("search_brain", { query: "client cancels" });
    expect(s.results[1].id).toBe("customer"); // the glossary entry counts each synonym once
    expect(s.expanded_with).toEqual(["Customer", "buyer"]);
    expect(s.results[0]).toMatchObject({ id: "order-cancelled", context: "orders", breadcrumb: "Orders > event > Order cancelled" });
    expect(s.by_context.map((g: { context: string }) => g.context)).toContain("orders");

    const e = await t.call("explore", { id: "order-cancelled" });
    expect(e.links.map((l: { relation: string; id: string }) => `${l.relation}:${l.id}`)).toEqual(
      expect.arrayContaining(["emitted_by:order", "triggers:refund-cancelled-order"]),
    );
    expect(await t.callError("explore", { id: "ghost" })).toMatch(/not found/);

    const f = await t.call("find_by_code", { path: "src/billing" });
    expect(f.documents[0]).toMatchObject({ id: "refund-cancelled-order", evidence: ["src/billing/refund.ts"] });

    const d = await t.call("get_document", { id: "order" });
    expect(d.relations).toEqual({ emits: ["order-cancelled"] });
    expect(d.links.map((l: { id: string }) => l.id)).toContain("old-cancellation-window"); // full picture, obsolete included

    expect(Object.keys((await t.call("get_template", { type: "rule" })).relations)).toEqual(["applies_to", "decided_by", "supersedes"]);

    await t.call("save_document", {
      type: "rule", id: "refund-only-after-cancellation", title: "Refunds only after cancellation", context: "billing",
      body: RULE_BODY, relations: { applies_to: ["refund-cancelled-order", "refund-cancelled-order"] },
    });
    expect((await t.call("get_document", { id: "refund-only-after-cancellation" })).relations).toEqual({
      applies_to: ["refund-cancelled-order"],
    });
  });
});
