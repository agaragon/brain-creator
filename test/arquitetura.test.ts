import { promises as fs } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import YAML from "yaml";
import { ROOT } from "./helpers.js";

async function sources(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const e of await fs.readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...(await sources(full)));
    else if (e.name.endsWith(".ts")) out.push(full);
  }
  return out;
}

async function imports(dir: string): Promise<{ file: string; spec: string }[]> {
  const result = [];
  for (const file of await sources(dir)) {
    const text = await fs.readFile(file, "utf8");
    for (const m of text.matchAll(/from\s+["']([^"']+)["']/g)) result.push({ file: path.relative(ROOT, file), spec: m[1]! });
  }
  return result;
}

describe("arquitetura: criação desacoplada do cérebro", () => {
  it("o pacote cerebro não depende do brain-creator", async () => {
    const bad = (await imports(path.join(ROOT, "packages/cerebro/src"))).filter(
      (i) => i.spec.includes("brain-creator") || i.spec.startsWith("../../"),
    );
    expect(bad).toEqual([]);
  });

  it("o brain-creator usa o cerebro só pela API pública ('cerebro')", async () => {
    const bad = (await imports(path.join(ROOT, "packages/brain-creator/src"))).filter((i) => i.spec.includes("packages/cerebro") || /\.\.\/\.\.\//.test(i.spec));
    expect(bad).toEqual([]);
  });

  it("o brain-creator não escreve documentos do cérebro diretamente", async () => {
    for (const file of await sources(path.join(ROOT, "packages/brain-creator/src"))) {
      const text = await fs.readFile(file, "utf8");
      expect(text, file).not.toMatch(/\bBrainStore\b|\.save\(|\.init\(/);
    }
  });
});

describe("plugins e skills", () => {
  const plugins = [
    { dir: "packages/cerebro", name: "cerebro", server: "cerebro", bundle: "dist/cerebro.mjs", skill: "manter-cerebro" },
    { dir: "packages/brain-creator", name: "brain-creator", server: "brain-creator", bundle: "dist/brain-creator.mjs", skill: "criar-cerebro" },
  ];

  it("o marketplace lista os dois plugins", async () => {
    const market = JSON.parse(await fs.readFile(path.join(ROOT, ".claude-plugin/marketplace.json"), "utf8"));
    expect(market.plugins.map((p: { name: string; source: string }) => [p.name, p.source])).toEqual(
      plugins.map((p) => [p.name, `./${p.dir}`]),
    );
  });

  for (const p of plugins) {
    it(`${p.name}: manifesto aponta para o bundle e a skill tem frontmatter válido`, async () => {
      const manifest = JSON.parse(await fs.readFile(path.join(ROOT, p.dir, ".claude-plugin/plugin.json"), "utf8"));
      expect(manifest.name).toBe(p.name);
      expect(manifest.mcpServers[p.server].args[0]).toBe(`\${CLAUDE_PLUGIN_ROOT}/${p.bundle}`);
      const text = await fs.readFile(path.join(ROOT, p.dir, "skills", p.skill, "SKILL.md"), "utf8");
      const fm = YAML.parse(/^---\n([\s\S]*?)\n---/.exec(text)![1]!);
      expect(fm.name).toBe(p.skill);
      expect(fm.description.length).toBeGreaterThan(50);
    });
  }

  it("a skill de criação oferece as quatro opções e só pede ao usuário criar", async () => {
    const text = await fs.readFile(path.join(ROOT, "packages/brain-creator/skills/criar-cerebro/SKILL.md"), "utf8");
    for (const opt of ["Novo repositório no GitHub", "Conectar a um cérebro existente", "Localmente", "Nenhuma"]) {
      expect(text).toContain(opt);
    }
    expect(YAML.parse(/^---\n([\s\S]*?)\n---/.exec(text)![1]!)["disable-model-invocation"]).toBe(true);
  });

  it("a skill de manutenção não cria cérebros", async () => {
    const text = await fs.readFile(path.join(ROOT, "packages/cerebro/skills/manter-cerebro/SKILL.md"), "utf8");
    expect(text).toContain("Esta skill não cria cérebros");
    expect(text).not.toMatch(/gh repo create|inicializar_cerebro/);
  });
});
