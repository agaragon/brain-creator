import { promises as fs } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { BrainStore, FORMAT_VERSION, readManifest, validateBrain } from "cerebro";
import { REGRA_CORPO, tmpDir } from "../helpers.js";

let root: string;
let brain: BrainStore;
const ctx = (id: string) => ({ tipo: "contexto" as const, id, titulo: id, status: "rascunho" as const, origem: "inferido" as const, evidencias: [], relacionados: [] });

beforeEach(async () => {
  root = await tmpDir();
  brain = new BrainStore(root);
  await brain.init("Loja", "Vendas online");
});

describe("cérebro autodescritivo", () => {
  it("init cria manifesto, convenções, instruções para agentes e índice, e é idempotente", async () => {
    const m = await readManifest(root);
    expect(m).toMatchObject({ formato: FORMAT_VERSION, projeto: "Loja", descricao: "Vendas online" });

    const convencoes = await fs.readFile(path.join(root, "CONVENCOES.md"), "utf8");
    expect(convencoes).toContain(`formato ${FORMAT_VERSION}`);
    expect(convencoes).toContain("`contextos/<contexto>/regras/<id>.md`");
    expect(convencoes).toContain("`Motivação`");
    expect(await fs.readFile(path.join(root, "AGENTS.md"), "utf8")).toContain("CONVENCOES.md");
    expect(await fs.readFile(path.join(root, "CLAUDE.md"), "utf8")).toBe("@AGENTS.md\n");

    await fs.writeFile(path.join(root, "AGENTS.md"), "personalizado");
    expect(await brain.init("Outro nome")).toEqual([]);
    expect(await fs.readFile(path.join(root, "AGENTS.md"), "utf8")).toBe("personalizado");
    expect((await readManifest(root))!.projeto).toBe("Loja");
  });

  it("arquivos de autodescrição e diretórios de ferramentas não são documentos", async () => {
    await fs.mkdir(path.join(root, ".criacao"));
    await fs.writeFile(path.join(root, ".criacao/nota.md"), "sem frontmatter");
    expect(await validateBrain(brain)).toEqual([]);
  });

  it("recusa escrever fora de um cérebro e formato mais novo que o suportado", async () => {
    const other = new BrainStore(await tmpDir());
    await expect(other.save(ctx("x"))).rejects.toThrow(/Não é um cérebro/);

    await fs.writeFile(path.join(root, ".cerebro/manifesto.json"), JSON.stringify({ formato: FORMAT_VERSION + 1, projeto: "Loja" }));
    await expect(brain.save(ctx("x"))).rejects.toThrow(/Atualize o plugin cerebro/);
    expect((await validateBrain(brain))[0]!.mensagem).toMatch(/formato/);
  });
});

describe("BrainStore", () => {
  it("salva documentos no caminho canônico e gera o índice", async () => {
    await brain.save(ctx("pedidos"));
    const r = await brain.save({
      tipo: "regra", id: "pedido-faturado-nao-cancela", titulo: "Pedido faturado não pode ser cancelado",
      contexto: "pedidos", corpo: REGRA_CORPO, status: "rascunho", origem: "inferido",
      evidencias: ["src/order.ts:5"], relacionados: ["pedidos"],
    });
    expect(r.path).toBe("contextos/pedidos/regras/pedido-faturado-nao-cancela.md");
    expect(await fs.readFile(path.join(root, r.path), "utf8")).toMatch(/^---\nid: pedido-faturado-nao-cancela\ntipo: regra\n/);
    const index = await fs.readFile(path.join(root, "README.md"), "utf8");
    expect(index).toContain("# Cérebro: Loja");
    expect(index).toContain("[Pedido faturado não pode ser cancelado](contextos/pedidos/regras/pedido-faturado-nao-cancela.md)");
  });

  it("usa o template quando o corpo é omitido e preserva o corpo ao mudar só o status", async () => {
    await brain.save(ctx("pedidos"));
    expect((await brain.get("pedidos"))!.body).toContain("## Propósito");
    await brain.save({ ...ctx("pedidos"), titulo: "Pedidos e carrinho", corpo: "## Propósito\n\nVender.\n" });
    await brain.setStatus("pedidos", "confirmado", "usuario");
    const after = await brain.get("pedidos");
    expect(after!.meta).toMatchObject({ status: "confirmado", origem: "usuario", titulo: "Pedidos e carrinho" });
    expect(after!.body).toContain("Vender.");
  });

  it("move o arquivo quando muda de contexto e recusa id repetido com outro tipo", async () => {
    await brain.save(ctx("pedidos"));
    await brain.save(ctx("faturamento"));
    const termo = { tipo: "termo" as const, id: "fatura", titulo: "Fatura", status: "rascunho" as const, origem: "inferido" as const, evidencias: [], relacionados: [] };
    await brain.save({ ...termo, contexto: "pedidos" });
    await brain.save({ ...termo, contexto: "faturamento" });
    expect((await brain.list({ tipo: "termo" })).map((d) => d.path)).toEqual(["contextos/faturamento/glossario/fatura.md"]);
    await expect(brain.save({ ...termo, tipo: "regra", contexto: "faturamento" })).rejects.toThrow(/únicos/);
  });

  it("busca ignorando acentos e maiúsculas", async () => {
    await brain.save(ctx("pedidos"));
    await brain.save({ tipo: "regra", id: "pedido-faturado-nao-cancela", titulo: "Cancelamento", contexto: "pedidos", corpo: REGRA_CORPO, status: "rascunho", origem: "inferido", evidencias: [], relacionados: [] });
    const r = await brain.search("NOTA FISCAL");
    expect(r[0]!.doc.meta.id).toBe("pedido-faturado-nao-cancela");
    expect(r[0]!.trecho).toContain("Nota fiscal");
  });
});

describe("validateBrain", () => {
  it("aponta erros de integridade e conteúdo incompleto", async () => {
    await brain.save({ ...ctx("pedidos"), status: "confirmado", evidencias: ["nao/existe.ts"], relacionados: ["fantasma"] });
    await fs.mkdir(path.join(root, "contextos/x/regras"), { recursive: true });
    await fs.writeFile(path.join(root, "contextos/x/regras/r.md"), "---\nid: r\ntipo: regra\ntitulo: R\ncontexto: inexistente\n---\n" + REGRA_CORPO);
    await fs.writeFile(path.join(root, "contextos/x/solto.md"), "sem frontmatter");

    const msgs = (await validateBrain(brain, root)).map((i) => `${i.nivel}:${i.mensagem}`);
    expect(msgs).toEqual(expect.arrayContaining([
      'erro:relacionado "fantasma" não existe',
      'erro:contexto "inexistente" não existe',
      "erro:arquivo sem frontmatter YAML",
      'aviso:seção vazia: "Propósito"',
      "aviso:confirmado mas com origem 'inferido'",
      "aviso:evidência não encontrada no repositório: nao/existe.ts",
      "aviso:local esperado: contextos/inexistente/regras/r.md",
    ]));
    // sem código vinculado, evidências não são conferidas
    expect((await validateBrain(brain)).some((i) => i.mensagem.includes("evidência"))).toBe(false);
  });
});
