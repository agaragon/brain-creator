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

function frontmatter(markdown: string): Record<string, unknown> {
  return YAML.parse(/^---\n([\s\S]*?)\n---/.exec(markdown)![1]!);
}

describe("architecture: creation decoupled from the brain", () => {
  it("the brain package does not depend on brain-creator", async () => {
    const bad = (await imports(path.join(ROOT, "packages/brain/src"))).filter(
      (i) => i.spec.includes("brain-creator") || i.spec.startsWith("../../"),
    );
    expect(bad).toEqual([]);
  });

  it("brain-creator uses the brain package only through its public API ('brain')", async () => {
    const bad = (await imports(path.join(ROOT, "packages/brain-creator/src"))).filter(
      (i) => i.spec.includes("packages/brain") || /\.\.\/\.\.\//.test(i.spec),
    );
    expect(bad).toEqual([]);
  });

  it("brain-creator does not write brain documents directly", async () => {
    for (const file of await sources(path.join(ROOT, "packages/brain-creator/src"))) {
      expect(await fs.readFile(file, "utf8"), file).not.toMatch(/\bBrainStore\b|\.save\(|\.init\(/);
    }
  });
});

describe("plugins and skills", () => {
  const plugins = [
    { dir: "packages/brain", name: "brain", server: "brain", bundle: "dist/brain.mjs", skill: "maintain" },
    { dir: "packages/brain-creator", name: "brain-creator", server: "brain-creator", bundle: "dist/brain-creator.mjs", skill: "create" },
  ];

  it("the marketplace lists both plugins", async () => {
    const market = JSON.parse(await fs.readFile(path.join(ROOT, ".claude-plugin/marketplace.json"), "utf8"));
    expect(market.plugins.map((p: { name: string; source: string }) => [p.name, p.source])).toEqual(
      plugins.map((p) => [p.name, `./${p.dir}`]),
    );
  });

  for (const p of plugins) {
    it(`${p.name}: manifest points to the bundle and the skill has valid frontmatter`, async () => {
      const manifest = JSON.parse(await fs.readFile(path.join(ROOT, p.dir, ".claude-plugin/plugin.json"), "utf8"));
      expect(manifest.name).toBe(p.name);
      expect(manifest.mcpServers[p.server].args[0]).toBe(`\${CLAUDE_PLUGIN_ROOT}/${p.bundle}`);
      const fm = frontmatter(await fs.readFile(path.join(ROOT, p.dir, "skills", p.skill, "SKILL.md"), "utf8"));
      expect(fm.name).toBe(p.skill);
      expect(String(fm.description).length).toBeGreaterThan(50);
    });
  }

  it("the create skill offers the four options and only runs when the user invokes it", async () => {
    const text = await fs.readFile(path.join(ROOT, "packages/brain-creator/skills/create/SKILL.md"), "utf8");
    for (const option of ["New GitHub repository", "Connect to an existing brain", "Locally, in this repository", "None"]) {
      expect(text).toContain(option);
    }
    expect(frontmatter(text)["disable-model-invocation"]).toBe(true);
  });

  it("the maintain skill does not create brains", async () => {
    const text = await fs.readFile(path.join(ROOT, "packages/brain/skills/maintain/SKILL.md"), "utf8");
    expect(text).toContain("This skill does not create brains");
    expect(text).not.toMatch(/gh repo create|init_brain/);
  });

  it("maintenance delivers through pull requests; only creation pushes to the default branch", async () => {
    const maintenance = await fs.readFile(path.join(ROOT, "packages/brain/skills/maintain/maintenance.md"), "utf8");
    expect(maintenance).toContain("submit_changes");
    expect(maintenance).toMatch(/Never push the default branch/);
    const method = await fs.readFile(path.join(ROOT, "packages/brain-creator/skills/create/method.md"), "utf8");
    expect(method).toMatch(/only moment the brain may be pushed directly/);
  });
});

describe("language", () => {
  it("the repository content is in English (no Portuguese diacritics in sources, docs or skills)", async () => {
    const offenders: string[] = [];
    async function walk(dir: string): Promise<void> {
      for (const e of await fs.readdir(dir, { withFileTypes: true })) {
        if (["node_modules", "dist", ".git"].includes(e.name)) continue;
        const full = path.join(dir, e.name);
        if (e.isDirectory()) await walk(full);
        else if (/\.(ts|md|json)$/.test(e.name) && e.name !== "package-lock.json") {
          const text = await fs.readFile(full, "utf8");
          // a-tilde, o-tilde, c-cedilla, e-circumflex, a-circumflex (escaped so this file does not match itself)
          if (/[\u00e3\u00f5\u00e7\u00ea\u00e2]/i.test(text)) offenders.push(path.relative(ROOT, full));
        }
      }
    }
    await walk(ROOT);
    expect(offenders).toEqual([]);
  });
});
