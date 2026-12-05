import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { BrainStore } from "../src/core/brain/store.js";
import { validateBrain } from "../src/core/brain/validate.js";
import { MAX_OPEN_QUESTIONS, QuestionStore } from "../src/core/questions/store.js";

let root: string;
let brain: BrainStore;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "brain-"));
  brain = new BrainStore(root);
  await brain.init("Loja", "Vendas online");
});

const REGRA_CORPO = `## Regra

Pedido faturado não pode ser cancelado.

## Motivação

Nota fiscal já emitida.

## Exemplos e casos-limite

Pedido em rascunho pode ser cancelado.

## Onde é aplicada

Order.cancel()
`;

describe("BrainStore", () => {
  it("salva documentos no caminho canônico e gera o índice", async () => {
    await brain.save({ tipo: "contexto", id: "pedidos", titulo: "Pedidos", status: "rascunho", origem: "inferido", evidencias: [], relacionados: [] });
    const r = await brain.save({
      tipo: "regra", id: "pedido-faturado-nao-cancela", titulo: "Pedido faturado não pode ser cancelado",
      contexto: "pedidos", corpo: REGRA_CORPO, status: "rascunho", origem: "inferido",
      evidencias: ["src/modules/pedidos/domain/order.entity.ts:5"], relacionados: ["pedidos"],
    });
    expect(r.path).toBe("contextos/pedidos/regras/pedido-faturado-nao-cancela.md");

    const text = await fs.readFile(path.join(root, r.path), "utf8");
    expect(text).toMatch(/^---\nid: pedido-faturado-nao-cancela\ntipo: regra\n/);

    const index = await fs.readFile(path.join(root, "README.md"), "utf8");
    expect(index).toContain("# Cérebro: Loja");
    expect(index).toContain("[Pedido faturado não pode ser cancelado](contextos/pedidos/regras/pedido-faturado-nao-cancela.md)");
  });

  it("usa o template quando o corpo é omitido e preserva o corpo ao atualizar só metadados", async () => {
    await brain.save({ tipo: "contexto", id: "pedidos", titulo: "Pedidos", status: "rascunho", origem: "inferido", evidencias: [], relacionados: [] });
    const created = await brain.get("pedidos");
    expect(created!.body).toContain("## Propósito");

    await brain.save({ ...created!.meta, titulo: "Pedidos e carrinho", corpo: "## Propósito\n\nVender.\n" });
    await brain.setStatus("pedidos", "confirmado", "usuario");
    const after = await brain.get("pedidos");
    expect(after!.meta).toMatchObject({ status: "confirmado", origem: "usuario", titulo: "Pedidos e carrinho" });
    expect(after!.body).toContain("Vender.");
  });

  it("move o arquivo quando o documento muda de contexto e recusa id repetido com outro tipo", async () => {
    for (const id of ["pedidos", "faturamento"]) {
      await brain.save({ tipo: "contexto", id, titulo: id, status: "rascunho", origem: "inferido", evidencias: [], relacionados: [] });
    }
    const base = { tipo: "termo" as const, id: "fatura", titulo: "Fatura", status: "rascunho" as const, origem: "inferido" as const, evidencias: [], relacionados: [] };
    await brain.save({ ...base, contexto: "pedidos" });
    await brain.save({ ...base, contexto: "faturamento" });
    expect((await brain.list({ tipo: "termo" })).map((d) => d.path)).toEqual(["contextos/faturamento/glossario/fatura.md"]);

    await expect(brain.save({ ...base, tipo: "regra", contexto: "faturamento" })).rejects.toThrow(/únicos/);
  });

  it("busca ignorando acentos e maiúsculas", async () => {
    await brain.save({ tipo: "contexto", id: "pedidos", titulo: "Pedidos", status: "rascunho", origem: "inferido", evidencias: [], relacionados: [] });
    await brain.save({ tipo: "regra", id: "pedido-faturado-nao-cancela", titulo: "Cancelamento", contexto: "pedidos", corpo: REGRA_CORPO, status: "rascunho", origem: "inferido", evidencias: [], relacionados: [] });
    const r = await brain.search("NOTA FISCAL");
    expect(r[0]!.doc.meta.id).toBe("pedido-faturado-nao-cancela");
    expect(r[0]!.trecho).toContain("Nota fiscal");
  });
});

describe("validateBrain", () => {
  it("aponta erros de integridade e conteúdo incompleto", async () => {
    await brain.save({ tipo: "contexto", id: "pedidos", titulo: "Pedidos", status: "confirmado", origem: "inferido", evidencias: ["nao/existe.ts"], relacionados: ["fantasma"] });
    await fs.mkdir(path.join(root, "contextos/x/regras"), { recursive: true });
    await fs.writeFile(path.join(root, "contextos/x/regras/r.md"), "---\nid: r\ntipo: regra\ntitulo: R\ncontexto: inexistente\n---\n" + REGRA_CORPO);
    await fs.writeFile(path.join(root, "contextos/x/solto.md"), "sem frontmatter");

    const issues = await validateBrain(brain, root);
    const msgs = issues.map((i) => `${i.nivel}:${i.mensagem}`);
    expect(msgs).toEqual(expect.arrayContaining([
      'erro:relacionado "fantasma" não existe',
      'erro:contexto "inexistente" não existe',
      "erro:arquivo sem frontmatter YAML",
      'aviso:seção vazia: "Propósito"',
      "aviso:confirmado mas com origem 'inferido'",
      "aviso:evidência não encontrada no repositório: nao/existe.ts",
      "aviso:local esperado: contextos/inexistente/regras/r.md",
    ]));
    expect(msgs.filter((m) => m.includes("seção") && m.includes("Regra"))).toEqual([]);
  });
});

describe("QuestionStore", () => {
  it("limita perguntas por rodada e abertas, e evita duplicatas", async () => {
    const q = new QuestionStore(root);
    const mk = (n: number) => ({ pergunta: `Pergunta número ${n}?`, motivo: "não está no código" });
    await expect(q.add([1, 2, 3, 4, 5, 6].map(mk))).rejects.toThrow(/No máximo 5/);

    const { criadas } = await q.add([1, 2, 3, 4, 5].map(mk));
    expect(criadas.map((c) => c.id)).toEqual(["P-001", "P-002", "P-003", "P-004", "P-005"]);

    const dup = await q.add([{ pergunta: "pergunta  NÚMERO 1", motivo: "x".repeat(3) }]);
    expect(dup.criadas).toHaveLength(0);
    expect(dup.ignoradas[0]).toContain("P-001");

    await expect(q.add([6, 7, 8].map(mk))).rejects.toThrow(new RegExp(`limite ${MAX_OPEN_QUESTIONS}`));

    await q.answer("P-001", "Sim");
    await q.discard("P-002", "irrelevante");
    expect((await q.open()).map((x) => x.id)).toEqual(["P-003", "P-004", "P-005"]);
  });
});
