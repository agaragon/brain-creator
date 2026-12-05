import { execFileSync } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BrainStore } from "brain";
import { branchSlug, submitChanges } from "../../packages/brain/src/git.js";
import { createBrainServer } from "../../packages/brain/src/mcp/server.js";
import { connect, tmpDir } from "../helpers.js";

const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-C", cwd, ...args], { stdio: "pipe" }).toString().trim();
const ENV_KEYS = ["PATH", "GIT_AUTHOR_NAME", "GIT_AUTHOR_EMAIL", "GIT_COMMITTER_NAME", "GIT_COMMITTER_EMAIL", "GH_LOG"] as const;
const savedEnv: Record<string, string | undefined> = {};
let ghLog: string;

beforeAll(async () => {
  for (const k of ENV_KEYS) savedEnv[k] = process.env[k];
  Object.assign(process.env, {
    GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t",
  });
  // fake GitHub CLI: no existing PR; `pr create` logs its arguments and prints a URL
  const bin = await tmpDir("fake-gh-");
  ghLog = path.join(bin, "gh.log");
  await fs.writeFile(
    path.join(bin, "gh"),
    `#!/bin/sh\nif [ "$1" = "pr" ] && [ "$2" = "view" ]; then exit 1; fi\necho "$@" >> "$GH_LOG"\necho "https://github.com/acme/shop-brain/pull/7"\n`,
    { mode: 0o755 },
  );
  process.env.GH_LOG = ghLog;
  process.env.PATH = `${bin}:${process.env.PATH}`;
});

afterAll(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
});

/** A brain repository cloned from a bare "GitHub" remote, created and pushed directly to main (creation). */
async function clonedBrain(): Promise<{ clone: string; remote: string; brain: BrainStore }> {
  const dir = await tmpDir("updates-");
  const remote = path.join(dir, "remote.git");
  const seed = path.join(dir, "seed");
  git(dir, "init", "-q", "--bare", "-b", "main", remote);
  git(dir, "init", "-q", "-b", "main", seed);
  await new BrainStore(seed).init("Shop");
  await new BrainStore(seed).save({ type: "context", id: "orders", title: "Orders", status: "draft", origin: "inferred", evidence: [], related: [] });
  git(seed, "add", "-A");
  git(seed, "commit", "-qm", "brain: context map");
  git(seed, "remote", "add", "origin", remote);
  git(seed, "push", "-q", "-u", "origin", "main");
  const clone = path.join(dir, "brain");
  git(dir, "clone", "-q", remote, clone);
  return { clone, remote, brain: new BrainStore(clone) };
}

describe("updates go through pull requests, never straight to the default branch", () => {
  it("on main: creates a brain/ branch, pushes it, opens a PR and switches back", async () => {
    const { clone, remote, brain } = await clonedBrain();
    const mainBefore = git(remote, "rev-parse", "main");
    await brain.setStatus("orders", "confirmed", "user");

    const r = await submitChanges(clone, { title: "context(orders): confirm the orders context", body: "Source: review." });
    expect(r).toMatchObject({
      branch: "brain/context-orders-confirm-the-orders-context", base: "main", pushed: true,
      pull_request: "https://github.com/acme/shop-brain/pull/7", switched_back: true,
    });
    expect(git(remote, "rev-parse", "main")).toBe(mainBefore); // main untouched
    expect(git(remote, "log", "-1", "--format=%s", r.branch)).toBe("context(orders): confirm the orders context");
    expect(git(clone, "rev-parse", "--abbrev-ref", "HEAD")).toBe("main");
    expect(git(clone, "status", "--porcelain")).toBe("");
    expect(await fs.readFile(ghLog, "utf8")).toContain("pr create --base main --head brain/context-orders-confirm-the-orders-context");

    // a second change with the same title gets its own branch
    await brain.setStatus("orders", "obsolete");
    expect((await submitChanges(clone, { title: "context(orders): confirm the orders context", body: "Again." })).branch).toBe(
      "brain/context-orders-confirm-the-orders-context-2",
    );
  });

  it("on another branch: commits only the brain there, leaving other work untouched", async () => {
    // the brain lives inside a code repository, and the user is on a feature branch
    const { clone } = await clonedBrain();
    const project = clone; // reuse: treat the clone as a code repository with the brain in a subdirectory
    const brainDir = path.join(project, "docs/brain");
    await new BrainStore(brainDir).init("Shop");
    git(project, "add", "-A");
    git(project, "commit", "-qm", "add brain");
    git(project, "switch", "-q", "-c", "feature/x");
    await fs.writeFile(path.join(project, "code.ts"), "export const x = 1;\n");
    await new BrainStore(brainDir).save({ type: "context", id: "billing", title: "Billing", status: "draft", origin: "user", evidence: [], related: [] });

    const r = await submitChanges(brainDir, { title: "context(billing): add billing", body: "Source: feedback." });
    expect(r).toMatchObject({ branch: "feature/x", base: "main", switched_back: false });
    expect(git(project, "show", "--name-only", "--format=", "HEAD").split("\n").every((f) => f.startsWith("docs/brain/"))).toBe(true);
    expect(git(project, "status", "--porcelain")).toBe("?? code.ts");
  });

  it("reports when there is nothing to submit or no Git repository", async () => {
    const { clone } = await clonedBrain();
    await expect(submitChanges(clone, { title: "nothing here", body: "nothing" })).rejects.toThrow(/no brain changes/);
    const plain = await tmpDir();
    await expect(submitChanges(plain, { title: "x", body: "y" })).rejects.toThrow(/not inside a Git repository/);
  });

  it("the submit_changes tool refuses to submit a brain with validation errors", async () => {
    const { clone } = await clonedBrain();
    await fs.writeFile(path.join(clone, "contexts/orders/README.md"), "---\nid: orders\ntype: context\ntitle: Orders\nrelated: [ghost]\n---\n");
    const t = await connect(createBrainServer({ root: clone }));
    expect(await t.callError("submit_changes", { title: "context(orders): break it", body: "should not go out" })).toMatch(
      /Fix the validation errors/,
    );
  });

  it("branch names are readable slugs", () => {
    expect(branchSlug("rule(orders): Invoiced orders can only be undone by a return!")).toBe(
      "rule-orders-invoiced-orders-can-only-be-undone-by",
    );
    expect(branchSlug("!!!")).toBe("update");
  });
});
