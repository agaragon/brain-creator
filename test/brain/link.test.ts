import { promises as fs } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { readProjectLink, resolveBrain } from "brain";
import { writeProjectLink } from "../../packages/brain/src/config.js";
import { runCommand } from "../../packages/brain/src/cli.js";
import { tmpDir } from "../helpers.js";

describe("project → brain link (.brain.json)", () => {
  it("local mode: writes the link without touching .gitignore", async () => {
    const p = await tmpDir();
    const r = await writeProjectLink(p, { mode: "local" });
    expect(r).toEqual({ link: { version: 1, mode: "local", path: "brain" }, gitignoreUpdated: false });
    await expect(fs.access(path.join(p, ".gitignore"))).rejects.toThrow();
    expect(await resolveBrain(p)).toMatchObject({ found: true, brainRoot: path.join(p, "brain"), source: "link", codeRoot: p });
  });

  it("github mode: requires a remote and ignores the clone in the project's Git, without duplicating the entry", async () => {
    const p = await tmpDir();
    await expect(writeProjectLink(p, { mode: "github" })).rejects.toThrow(/owner\/name/);
    await fs.writeFile(path.join(p, ".gitignore"), "node_modules");
    expect((await writeProjectLink(p, { mode: "github", remote: "me/shop-brain" })).gitignoreUpdated).toBe(true);
    expect((await writeProjectLink(p, { mode: "github", remote: "me/shop-brain" })).gitignoreUpdated).toBe(false);
    const gi = await fs.readFile(path.join(p, ".gitignore"), "utf8");
    expect(gi.match(/^\/brain\/$/gm)).toHaveLength(1);
    expect(gi.startsWith("node_modules\n")).toBe(true);
    expect((await writeProjectLink(p, { mode: "github", remote: "me/x", path: "../outside" })).gitignoreUpdated).toBe(false);
  });

  it("resolution order: argument, then .brain.json, then the directory itself", async () => {
    const p = await tmpDir();
    expect(await resolveBrain(p)).toMatchObject({ found: false });
    expect(await resolveBrain(p, "other")).toMatchObject({ brainRoot: path.join(p, "other"), source: "argument" });

    await runCommand("init", { root: p, brainOverride: ".", project: "Solo" });
    expect(await resolveBrain(p)).toEqual({ found: true, brainRoot: p, source: "directory" });

    await fs.writeFile(path.join(p, ".brain.json"), JSON.stringify({ mode: "ftp" }));
    await expect(readProjectLink(p)).rejects.toThrow(/Invalid \.brain\.json/);
  });
});

describe("brain CLI", () => {
  it("walks through the states: not_configured → missing → not_initialized → empty → has_content", async () => {
    const root = await tmpDir();
    const state = async () => ((await runCommand("status", { root })).output as { state: string }).state;

    expect(await state()).toBe("not_configured");
    await expect(runCommand("init", { root, project: "P" })).rejects.toThrow(/connect/);

    await runCommand("connect", { root, mode: "github", remote: "me/p-brain" });
    expect(await state()).toBe("missing");
    await fs.mkdir(path.join(root, "brain"));
    expect(await state()).toBe("not_initialized");

    const init = (await runCommand("init", { root, project: "P" })).output as { created: string[] };
    expect(init.created.sort()).toEqual([".brain/manifest.json", "AGENTS.md", "CLAUDE.md", "CONVENTIONS.md", "README.md"]);
    expect(await state()).toBe("empty");

    await fs.mkdir(path.join(root, "brain/contexts/sales"), { recursive: true });
    await fs.writeFile(path.join(root, "brain/contexts/sales/README.md"), "---\nid: sales\ntype: context\ntitle: Sales\n---\n");
    expect((await runCommand("status", { root })).output).toMatchObject({
      state: "has_content", project: "P", format: 1, documents: 1, drafts: 1, mode: "github", remote: "me/p-brain",
    });
  });

  it("validate fails (for CI) when there are errors", async () => {
    const root = await tmpDir();
    await runCommand("init", { root, brainOverride: ".", project: "P" });
    expect((await runCommand("validate", { root })).failed).toBe(false);
    await fs.mkdir(path.join(root, "contexts/x"), { recursive: true });
    await fs.writeFile(path.join(root, "contexts/x/README.md"), "---\nid: x\ntype: context\ntitle: X\nrelated: [y]\n---\n");
    expect((await runCommand("validate", { root })).failed).toBe(true);
  });

  it("rejects invalid modes and commands", async () => {
    const root = await tmpDir();
    await expect(runCommand("connect", { root, mode: "ftp" })).rejects.toThrow(/--mode/);
    await expect(runCommand("erase", { root })).rejects.toThrow(/Unknown command/);
  });
});
