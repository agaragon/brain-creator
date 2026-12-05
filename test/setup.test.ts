import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import YAML from "yaml";
import { runCommand } from "../src/cli.js";
import { readProjectConfig, resolveBrain, writeProjectConfig } from "../src/core/config.js";

const ROOT = path.resolve(__dirname, "..");

async function tmpProject(): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), "proj-"));
}

describe("configuração do projeto (.cerebro.json)", () => {
  it("modo local: grava a configuração sem mexer no .gitignore", async () => {
    const p = await tmpProject();
    const r = await writeProjectConfig(p, { modo: "local" });
    expect(r).toEqual({ config: { versao: 1, modo: "local", caminho: "cerebro" }, gitignore: false });
    await expect(fs.access(path.join(p, ".gitignore"))).rejects.toThrow();
    expect(await resolveBrain(p)).toMatchObject({ configurado: true, brainRoot: path.join(p, "cerebro"), origem: "arquivo" });
  });

  it("modo github: exige remoto e ignora o clone no Git do projeto, sem duplicar a entrada", async () => {
    const p = await tmpProject();
    await expect(writeProjectConfig(p, { modo: "github" })).rejects.toThrow(/owner\/nome/);
    await fs.writeFile(path.join(p, ".gitignore"), "node_modules");

    expect((await writeProjectConfig(p, { modo: "github", remoto: "eu/loja-cerebro" })).gitignore).toBe(true);
    expect((await writeProjectConfig(p, { modo: "github", remoto: "eu/loja-cerebro" })).gitignore).toBe(false);
    const gi = await fs.readFile(path.join(p, ".gitignore"), "utf8");
    expect(gi.match(/^\/cerebro\/$/gm)).toHaveLength(1);
    expect(gi.startsWith("node_modules\n")).toBe(true);
  });

  it("caminho fora do projeto não altera o .gitignore", async () => {
    const p = await tmpProject();
    const r = await writeProjectConfig(p, { modo: "github", remoto: "eu/x", caminho: "../x-cerebro" });
    expect(r.gitignore).toBe(false);
  });

  it("argumento tem prioridade sobre o arquivo e arquivo inválido gera erro claro", async () => {
    const p = await tmpProject();
    expect(await resolveBrain(p)).toMatchObject({ configurado: false });
    expect(await resolveBrain(p, "outro")).toMatchObject({ brainRoot: path.join(p, "outro"), origem: "argumento" });
    await fs.writeFile(path.join(p, ".cerebro.json"), JSON.stringify({ modo: "ftp" }));
    await expect(readProjectConfig(p)).rejects.toThrow(/\.cerebro\.json inválido/);
  });
});

describe("CLI usada pela skill", () => {
  it("percorre as situações: nao_configurado → ausente → nao_inicializado → vazio → em_construcao", async () => {
    const repoRoot = await tmpProject();
    const status = async () => ((await runCommand("status", { repoRoot })) as { situacao: string }).situacao;

    expect(await status()).toBe("nao_configurado");
    await expect(runCommand("init", { repoRoot, projeto: "P" })).rejects.toThrow(/configurar/);

    await runCommand("configurar", { repoRoot, modo: "github", remoto: "eu/p-cerebro" });
    expect(await status()).toBe("ausente");

    await fs.mkdir(path.join(repoRoot, "cerebro"));
    expect(await status()).toBe("nao_inicializado");

    const init = (await runCommand("init", { repoRoot, projeto: "P" })) as { criados: string[] };
    expect(init.criados).toEqual(["README.md", ".brain/config.json"]);
    expect(await status()).toBe("vazio");

    await fs.mkdir(path.join(repoRoot, "cerebro/contextos/vendas"), { recursive: true });
    await fs.writeFile(
      path.join(repoRoot, "cerebro/contextos/vendas/README.md"),
      "---\nid: vendas\ntipo: contexto\ntitulo: Vendas\n---\n",
    );
    expect(await runCommand("status", { repoRoot })).toMatchObject({
      situacao: "em_construcao", documentos: 1, rascunhos: 1, modo: "github", remoto: "eu/p-cerebro",
    });
  });

  it("rejeita modo e comando inválidos", async () => {
    const repoRoot = await tmpProject();
    await expect(runCommand("configurar", { repoRoot, modo: "ftp" })).rejects.toThrow(/--modo/);
    await expect(runCommand("apagar", { repoRoot })).rejects.toThrow(/desconhecido/);
  });
});

describe("skill e plugin", () => {
  it("SKILL.md tem frontmatter válido e só usa comandos que a CLI conhece", async () => {
    const text = await fs.readFile(path.join(ROOT, "skills/criar-cerebro/SKILL.md"), "utf8");
    const fm = YAML.parse(/^---\n([\s\S]*?)\n---/.exec(text)![1]!);
    expect(fm).toMatchObject({ name: "criar-cerebro", "disable-model-invocation": true });
    expect(fm.description.length).toBeGreaterThan(50);

    const used = new Set([...text.matchAll(/`BC (\w+)/g)].map((m) => m[1]));
    expect([...used].sort()).toEqual(["configurar", "init", "status"]);
    for (const opt of ["Novo repositório no GitHub", "Conectar a um cérebro existente", "Localmente", "Nenhuma"]) {
      expect(text).toContain(opt);
    }
  });

  it("plugin.json aponta para o bundle e o método existe", async () => {
    const plugin = JSON.parse(await fs.readFile(path.join(ROOT, ".claude-plugin/plugin.json"), "utf8"));
    expect(plugin.mcpServers.brain.args[0]).toBe("${CLAUDE_PLUGIN_ROOT}/dist/brain-creator.mjs");
    const market = JSON.parse(await fs.readFile(path.join(ROOT, ".claude-plugin/marketplace.json"), "utf8"));
    expect(market.plugins[0]).toMatchObject({ name: plugin.name, source: "./" });
    await fs.access(path.join(ROOT, "skills/criar-cerebro/metodo.md"));
  });
});
