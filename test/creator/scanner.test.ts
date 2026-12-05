import path from "node:path";
import { describe, expect, it } from "vitest";
import { scanRepository } from "../../packages/brain-creator/src/scanner/scan.js";
import { classify } from "../../packages/brain-creator/src/scanner/signals.js";
import { readRepoFile, searchRepo } from "../../packages/brain-creator/src/repo.js";
import { FIXTURE } from "../helpers.js";

describe("classify", () => {
  it("recognizes model, rule, event and use-case files", () => {
    expect(classify("src/domain/order.entity.ts")).toContain("model");
    expect(classify("src/rules/OverdueInvoicePolicy.ts")).toContain("rules");
    expect(classify("src/x/OrderPlacedEvent.ts")).toContain("events");
    expect(classify("src/application/PlaceOrderUseCase.ts")).toContain("application");
    expect(classify("prisma/schema.prisma")).toContain("model");
    expect(classify("db/migrations/001_init.sql")).toContain("persistence");
    expect(classify("docs/adr-001.md")).toContain("documentation");
  });

  it("ignores files unrelated to the domain", () => {
    expect(classify("assets/logo.png")).toEqual([]);
    expect(classify("tsconfig.json")).toEqual([]);
  });
});

describe("scanRepository", () => {
  it("gathers stack, candidate contexts, signals and terms", async () => {
    const r = await scanRepository(FIXTURE);
    expect(r.stack.frameworks).toEqual(expect.arrayContaining(["NestJS", "TypeORM"]));
    expect(r.candidate_contexts.map((c) => c.name)).toEqual(expect.arrayContaining(["orders", "billing"]));
    expect(r.candidate_contexts.map((c) => c.name)).not.toContain("shared");
    expect(r.signals.rules).toContain("src/modules/billing/rules/OverdueInvoicePolicy.ts");
    expect(r.signals.documentation).toEqual(expect.arrayContaining(["README.md", "docs/adr-001-separate-billing.md"]));

    const terms = r.frequent_terms.map((t) => t.term);
    expect(terms).toEqual(expect.arrayContaining(["Order", "Invoice", "OrderPlaced", "OverdueInvoice"]));
    expect(terms[0]).toBe("Order"); // appears in two contexts
    expect(JSON.stringify(r)).not.toContain("node_modules");
  });

  it("honors ignored paths", async () => {
    const r = await scanRepository(FIXTURE, ".", { ignorePaths: [path.join(FIXTURE, "docs")] });
    expect(r.signals.documentation).not.toContain("docs/adr-001-separate-billing.md");
  });

  it("does not leave the repository root", async () => {
    await expect(scanRepository(FIXTURE, "../..")).rejects.toThrow(/outside the allowed root/);
  });
});

describe("repo", () => {
  it("reads files with line numbers and blocks path traversal", async () => {
    const r = await readRepoFile(FIXTURE, "src/modules/orders/domain/order.entity.ts", 5, 1);
    expect(r.content).toMatch(/^\s+5\s+ {2}if \(this.status === OrderStatus.Invoiced\)/);
    expect(r.truncated).toBe(true);
    await expect(readRepoFile(FIXTURE, "../../package.json")).rejects.toThrow(/outside the allowed root/);
  });

  it("searches by regex", async () => {
    const r = await searchRepo(FIXTURE, "invoiced", { extensions: ["ts"] });
    expect(r.results.map((x) => x.file)).toEqual(
      expect.arrayContaining(["src/modules/orders/domain/order.entity.ts", "test/order.spec.ts"]),
    );
  });
});
