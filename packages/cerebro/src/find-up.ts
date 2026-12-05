import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Lê um arquivo do pacote procurando a partir do módulo atual para cima.
 * Funciona tanto em src/ (testes) quanto no bundle em dist/.
 */
export function readPackageFile(moduleUrl: string, relative: string): string {
  let dir = path.dirname(fileURLToPath(moduleUrl));
  for (let i = 0; i < 6; i++) {
    const candidate = path.join(dir, relative);
    if (existsSync(candidate)) return readFileSync(candidate, "utf8");
    dir = path.dirname(dir);
  }
  throw new Error(`Arquivo do pacote não encontrado: ${relative}`);
}

/** Remove o título de primeiro nível de um Markdown. */
export function stripTitle(md: string): string {
  return md.replace(/^# .*\n+/, "").trim();
}
