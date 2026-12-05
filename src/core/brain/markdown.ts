import YAML from "yaml";

const FM_RE = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;

export function parseMarkdown(text: string): { data: unknown; body: string } {
  const m = FM_RE.exec(text);
  if (!m) return { data: undefined, body: text };
  return { data: YAML.parse(m[1]!) ?? {}, body: text.slice(m[0].length) };
}

export function stringifyMarkdown(data: Record<string, unknown>, body: string): string {
  const clean = Object.fromEntries(
    Object.entries(data).filter(([, v]) => v !== undefined),
  );
  const yaml = YAML.stringify(clean, { lineWidth: 0 }).trimEnd();
  return `---\n${yaml}\n---\n\n${body.trim()}\n`;
}
