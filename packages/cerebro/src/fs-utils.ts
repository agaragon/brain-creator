import path from "node:path";

/**
 * Resolve `relative` dentro de `root` e garante que o resultado não escapa
 * da raiz (proteção contra "../").
 */
export function resolveInside(root: string, relative: string): string {
  const abs = path.resolve(root, relative);
  const rel = path.relative(root, abs);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error(`Caminho fora da raiz permitida: ${relative}`);
  }
  return abs;
}

export function toPosix(p: string): string {
  return p.split(path.sep).join("/");
}
