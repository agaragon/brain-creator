import { promises as fs } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { readProjectConfig, resolveBrain } from "cerebro";
import { writeProjectConfig } from "../../packages/cerebro/src/config.js";
import { runCommand } from "../../packages/cerebro/src/cli.js";
import { tmpDir } from "../helpers.js";

describe("vínculo projeto → cérebro (.cerebro.json)", () => {
  it("modo local: grava a configuração sem mexer no .gitignore", async () => {
    const p = await tmpDir();
    const r = await writeProjectConfig(p, { modo: "local" });
    expect(r).toEqual({ config: { versao: 1, modo: "local", caminho: "cerebro" }, gitignore: false });
    await expect(fs.access(path.join(p, ".gitignore"))).rejects.toThrow();
    expect(await resolveBrain(p)).toMatchObject({ configurado: true, brainRoot: path.join(p, "cerebro"), origem: "arquivo", codigo: p });
  });

  it("modo github: exige remoto e ignora o clone no Git do projeto, sem duplicar a entrada", async () => {
    const p = await tmpDir();
    await expect(writeProjectConfig(p, { modo: "github" })).rejects.toThrow(/owner\/nome/);
    await fs.writeFile(path.join(p, ".gitignore"), "node_modules");
    expect((await writeProjectConfig(p, { modo: "github", remoto: "eu/loja-cerebro" })).gitignore).toBe(true);
    expect((await writeProjectConfig(p, { modo: "github", remoto: "eu/loja-cerebro" })).gitignore).toBe(false);
    const gi = await fs.readFile(path.join(p, ".gitignore"), "utf8");
    expect(gi.match(/^\/cerebro\/$/gm)).toHaveLength(1);
    expect(gi.startsWith("node_modules\n")).toBe(true);
    expect((await writeProjectConfig(p, { modo: "github", remoto: "eu/x", caminho: "../fora" })).gitignore).toBe(false);
  });

  it("ordem de resolução: argumento, depois .cerebro.json, depois o próprio diretório", async () => {
    const p = await tmpDir();
    expect(await resolveBrain(p)).toMatchObject({ configurado: false });
    expect(await resolveBrain(p, "outro")).toMatchObject({ brainRoot: path.join(p, "outro"), origem: "argumento" });

    await runCommand("init", { root: p, brainOverride: ".", projeto: "Solo" });
    expect(await resolveBrain(p)).toEqual({ configurado: true, brainRoot: p, origem: "diretorio" });

    await fs.writeFile(path.join(p, ".cerebro.json"), JSON.stringify({ modo: "ftp" }));
    await expect(readProjectConfig(p)).rejects.toThrow(/\.cerebro\.json inválido/);
  });
});

describe("CLI do cerebro", () => {
  it("percorre as situações: nao_configurado → ausente → nao_inicializado → vazio → com_conteudo", async () => {
    const root = await tmpDir();
    const status = async () => ((await runCommand("status", { root })).saida as { situacao: string }).situacao;

    expect(await status()).toBe("nao_configurado");
    await expect(runCommand("init", { root, projeto: "P" })).rejects.toThrow(/conectar/);

    await runCommand("conectar", { root, modo: "github", remoto: "eu/p-cerebro" });
    expect(await status()).toBe("ausente");
    await fs.mkdir(path.join(root, "cerebro"));
    expect(await status()).toBe("nao_inicializado");

    const init = (await runCommand("init", { root, projeto: "P" })).saida as { criados: string[] };
    expect(init.criados.sort()).toEqual([".cerebro/manifesto.json", "AGENTS.md", "CLAUDE.md", "CONVENCOES.md", "README.md"]);
    expect(await status()).toBe("vazio");

    await fs.mkdir(path.join(root, "cerebro/contextos/vendas"), { recursive: true });
    await fs.writeFile(path.join(root, "cerebro/contextos/vendas/README.md"), "---\nid: vendas\ntipo: contexto\ntitulo: Vendas\n---\n");
    expect((await runCommand("status", { root })).saida).toMatchObject({
      situacao: "com_conteudo", projeto: "P", formato: 1, documentos: 1, rascunhos: 1, modo: "github", remoto: "eu/p-cerebro",
    });
  });

  it("validar falha (para CI) quando há erros", async () => {
    const root = await tmpDir();
    await runCommand("init", { root, brainOverride: ".", projeto: "P" });
    expect((await runCommand("validar", { root })).falhou).toBe(false);
    await fs.mkdir(path.join(root, "contextos/x"), { recursive: true });
    await fs.writeFile(path.join(root, "contextos/x/README.md"), "---\nid: x\ntipo: contexto\ntitulo: X\nrelacionados: [y]\n---\n");
    expect((await runCommand("validar", { root })).falhou).toBe(true);
  });

  it("rejeita modo e comando inválidos", async () => {
    const root = await tmpDir();
    await expect(runCommand("conectar", { root, modo: "ftp" })).rejects.toThrow(/--modo/);
    await expect(runCommand("apagar", { root })).rejects.toThrow(/desconhecido/);
  });
});
