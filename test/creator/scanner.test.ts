import path from "node:path";
import { describe, expect, it } from "vitest";
import { scanRepository } from "../../packages/brain-creator/src/scanner/scan.js";
import { classify } from "../../packages/brain-creator/src/scanner/signals.js";
import { readRepoFile, searchRepo } from "../../packages/brain-creator/src/repo.js";

const FIXTURE = path.resolve(__dirname, "../../packages/brain-creator/test-fixtures/loja");

describe("classify", () => {
  it("reconhece arquivos de modelo, regras, eventos e casos de uso", () => {
    expect(classify("src/domain/order.entity.ts")).toContain("modelo");
    expect(classify("src/rules/OverdueInvoicePolicy.ts")).toContain("regras");
    expect(classify("src/x/OrderPlacedEvent.ts")).toContain("eventos");
    expect(classify("src/application/PlaceOrderUseCase.ts")).toContain("aplicacao");
    expect(classify("prisma/schema.prisma")).toContain("modelo");
    expect(classify("db/migrations/001_init.sql")).toContain("persistencia");
    expect(classify("docs/adr-001.md")).toContain("documentacao");
  });

  it("ignora arquivos sem relação com domínio", () => {
    expect(classify("assets/logo.png")).toEqual([]);
    expect(classify("tsconfig.json")).toEqual([]);
  });
});

describe("scanRepository", () => {
  it("reúne stack, contextos candidatos, sinais e termos", async () => {
    const r = await scanRepository(FIXTURE);
    expect(r.stack.frameworks).toEqual(expect.arrayContaining(["NestJS", "TypeORM"]));
    expect(r.contextos_candidatos.map((c) => c.nome)).toEqual(expect.arrayContaining(["pedidos", "faturamento"]));
    expect(r.contextos_candidatos.map((c) => c.nome)).not.toContain("shared");
    expect(r.sinais.regras).toContain("src/modules/faturamento/rules/OverdueInvoicePolicy.ts");
    expect(r.sinais.documentacao).toEqual(expect.arrayContaining(["README.md", "docs/adr-001-faturamento-separado.md"]));

    const termos = r.termos_frequentes.map((t) => t.termo);
    expect(termos).toEqual(expect.arrayContaining(["Order", "Invoice", "OrderPlaced", "OverdueInvoice"]));
    expect(termos[0]).toBe("Order"); // aparece em dois contextos
    expect(JSON.stringify(r)).not.toContain("node_modules");
  });

  it("respeita caminhos ignorados", async () => {
    const r = await scanRepository(FIXTURE, ".", { ignorePaths: [path.join(FIXTURE, "docs")] });
    expect(r.sinais.documentacao).not.toContain("docs/adr-001-faturamento-separado.md");
  });

  it("não sai da raiz do repositório", async () => {
    await expect(scanRepository(FIXTURE, "../..")).rejects.toThrow(/fora da raiz/);
  });
});

describe("repo", () => {
  it("lê arquivos com número de linha e bloqueia path traversal", async () => {
    const r = await readRepoFile(FIXTURE, "src/modules/pedidos/domain/order.entity.ts", 5, 1);
    expect(r.conteudo).toMatch(/^\s+5\s+ {2}if \(this.status === OrderStatus.Invoiced\)/);
    expect(r.truncado).toBe(true);
    await expect(readRepoFile(FIXTURE, "../../package.json")).rejects.toThrow(/fora da raiz/);
  });

  it("busca por regex", async () => {
    const r = await searchRepo(FIXTURE, "faturad[oa]", { extensoes: ["ts"] });
    expect(r.resultados.map((x) => x.arquivo)).toEqual(
      expect.arrayContaining(["src/modules/pedidos/domain/order.entity.ts", "test/order.spec.ts"]),
    );
  });
});
