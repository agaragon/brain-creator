import path from "node:path";

/**
 * Resolves `relative` inside `root` and guarantees the result does not escape
 * the root (protection against "../").
 */
export function resolveInside(root: string, relative: string): string {
  const abs = path.resolve(root, relative);
  const rel = path.relative(root, abs);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error(`Path outside the allowed root: ${relative}`);
  }
  return abs;
}

export function toPosix(p: string): string {
  return p.split(path.sep).join("/");
}
