import { execFileSync } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createCerebroServer } from "../../packages/cerebro/src/mcp/server.js";
import { connect, REGRA_CORPO, tmpDir } from "../helpers.js";

describe("servidor MCP cerebro", () => {
  it("expõe só consulta, manutenção e vínculo (nada de criação)", async () => {
    const { client } = await connect(createCerebroServer({ root: await tmpDir() }));
    const tools = (await client.listTools()).tools.map((t) => t.name).sort();
    expect(tools).toEqual([
      "buscar_no_cerebro", "conectar_cerebro", "confirmar_documento", "inicializar_cerebro", "listar_documentos",
      "marcar_obsoleto", "obter_documento", "obter_template", "salvar_documento", "status_cerebro",
      "validar_cerebro", "verificar_deriva",
    ]);
    expect((await client.listPrompts()).prompts.map((p) => p.name)).toEqual(["manter_cerebro"]);
    const p = await client.getPrompt({ name: "manter_cerebro", arguments: { pedido: "prazo mudou" } });
    const text = (p.messages[0]!.content as { text: string }).text;
    expect(text).toContain("### Verificar deriva");
    expect(text).toContain("## Pedido\nprazo mudou");
  });

  it("sem vínculo, orienta conectar ou usar o brain-creator; após conectar, funciona sem reiniciar", async () => {
    const project = await tmpDir("proj-");
    const t = await connect(createCerebroServer({ root: project }));
    const st = await t.call("status_cerebro");
    expect(st.situacao).toBe("nao_configurado");
    expect(st.proximo_passo).toContain("conectar_cerebro");
    expect(st.proximo_passo).toContain("brain-creator");
    expect(await t.callError("listar_documentos")).toMatch(/Nenhum \.cerebro\.json/);

    expect((await t.call("conectar_cerebro", { modo: "local" })).situacao).toBe("ausente");
    await fs.mkdir(path.join(project, "cerebro"));
    await t.call("inicializar_cerebro", { projeto: "P" });
    expect(await t.call("status_cerebro")).toMatchObject({ situacao: "vazio", modo: "local", cerebro: path.join(project, "cerebro") });
  });

  it("mantém um cérebro aberto diretamente, sem projeto de código (independente da criação)", async () => {
    const brainRepo = await tmpDir("so-cerebro-");
    const t = await connect(createCerebroServer({ root: brainRepo, brainOverride: "." }));
    await t.call("inicializar_cerebro", { projeto: "Loja" });

    const solo = await connect(createCerebroServer({ root: brainRepo }));
    expect(await solo.call("status_cerebro")).toMatchObject({ situacao: "vazio", origem: "diretorio" });
    await solo.call("salvar_documento", { tipo: "contexto", id: "pedidos", titulo: "Pedidos", origem: "manual" });
    await solo.call("salvar_documento", { tipo: "regra", id: "prazo", titulo: "Prazo", contexto: "pedidos", corpo: REGRA_CORPO, origem: "usuario", relacionados: ["pedidos"] });
    await solo.call("confirmar_documento", { id: "prazo" });
    await solo.call("marcar_obsoleto", { id: "pedidos" });
    expect((await solo.call("buscar_no_cerebro", { consulta: "nota fiscal" }))[0]).toMatchObject({ id: "prazo", status: "confirmado" });
    expect((await solo.call("validar_cerebro")).erros).toEqual([]);
    expect(await solo.callError("verificar_deriva")).toMatch(/sem um projeto de código/);

    const res = await solo.client.readResource({ uri: "cerebro://documento/prazo" });
    expect((res.contents[0] as { text: string }).text).toContain("status: confirmado");
  });

  it("verificar_deriva aponta evidências removidas e alteradas depois da atualização do documento", async () => {
    const project = await tmpDir("proj-");
    const git = (...args: string[]) => execFileSync("git", ["-C", project, ...args], { stdio: "pipe" });
    git("init", "-q");
    await fs.writeFile(path.join(project, "pedido.ts"), "class Pedido {}\n");
    await fs.writeFile(path.join(project, "fatura.ts"), "class Fatura {}\n");
    git("add", ".");
    git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "init");

    const t = await connect(createCerebroServer({ root: project }));
    await t.call("conectar_cerebro", { modo: "local" });
    await fs.mkdir(path.join(project, "cerebro"));
    await t.call("inicializar_cerebro", { projeto: "P" });
    await t.call("salvar_documento", { tipo: "contexto", id: "vendas", titulo: "Vendas", evidencias: ["pedido.ts:1", "sumiu.ts"] });
    await t.call("salvar_documento", { tipo: "contexto", id: "cobranca", titulo: "Cobrança", evidencias: ["fatura.ts"] });

    // simula documento antigo: atualizado antes do último commit de fatura.ts
    const file = path.join(project, "cerebro/contextos/cobranca/README.md");
    await fs.writeFile(file, (await fs.readFile(file, "utf8")).replace(/atualizado_em: .*/, "atualizado_em: 2000-01-01"));

    const r = await t.call("verificar_deriva");
    expect(r.git).toBe(true);
    expect(r.itens.map((i: { id: string; motivo: string }) => `${i.id}:${i.motivo}`).sort()).toEqual([
      "cobranca:evidencia_alterada",
      "vendas:evidencia_removida",
    ]);
  });
});
