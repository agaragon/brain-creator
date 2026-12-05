import { promises as fs } from "node:fs";
import path from "node:path";

/**
 * Extrai nomes de tipos declarados (classes, interfaces, enums, models,
 * tabelas...) dos arquivos com sinal de domínio. São candidatos à linguagem
 * ubíqua: o agente decide quais são conceitos de negócio de verdade.
 */
const DECLARATIONS: RegExp[] = [
  /\b(?:class|interface|enum|record|struct|trait|object|type)\s+([A-Z][A-Za-z0-9]+)/g,
  /\bmodel\s+([A-Z][A-Za-z0-9]+)\s*\{/g, // prisma
  /\bdefmodule\s+[\w.]*\.([A-Z][A-Za-z0-9]+)/g, // elixir
  /\btype\s+([A-Z][A-Za-z0-9]+)\s+struct\b/g, // go
  /\bcreate\s+table\s+(?:if\s+not\s+exists\s+)?["`]?(\w+)["`]?/gi, // sql
  /\bmessage\s+([A-Z][A-Za-z0-9]+)\s*\{/g, // protobuf
];

const TECHNICAL_SUFFIX =
  /(Controller|Service|Repository|Repo|Dao|Dto|DTO|Module|Factory|Handler|Mapper|Adapter|Provider|Config|Configuration|Exception|Error|Test|Spec|Impl|Helper|Util|Utils|Props|State|Request|Response|Resolver|Middleware|Guard|Interceptor|Pipe|Schema|Serializer|Migration|Seeder|Fixture|Mock|Stub|Builder|Client|Base|Abstract|Interface|Command|Query|Event|Listener|Subscriber|Consumer|UseCase|Policy|Rule|Specification|Validator)$/;
const NOISE = new Set(["Base", "Entity", "Model", "Object", "Main", "App", "Application", "Index", "Default", "Props", "Type", "Types", "Meta"]);

export async function extractTerms(base: string, files: string[], maxBytes: number, limit: number) {
  const byTerm = new Map<string, { termo: string; ocorrencias: number; arquivos: Set<string> }>();
  for (const f of files.slice(0, 400)) {
    let text: string;
    try {
      const abs = path.join(base, f);
      const st = await fs.stat(abs);
      if (st.size > maxBytes) continue;
      text = await fs.readFile(abs, "utf8");
    } catch {
      continue;
    }
    for (const re of DECLARATIONS) {
      re.lastIndex = 0;
      for (const m of text.matchAll(re)) {
        const raw = m[1]!;
        const core = stripTechnical(raw);
        if (!core || core.length < 3 || NOISE.has(core)) continue;
        const key = core.toLowerCase();
        const cur = byTerm.get(key) ?? { termo: core, ocorrencias: 0, arquivos: new Set<string>() };
        cur.ocorrencias++;
        cur.arquivos.add(f);
        byTerm.set(key, cur);
      }
    }
  }
  return [...byTerm.values()]
    .sort((a, b) => b.arquivos.size - a.arquivos.size || b.ocorrencias - a.ocorrencias)
    .slice(0, limit)
    .map((t) => ({ termo: t.termo, ocorrencias: t.ocorrencias, arquivos: [...t.arquivos].slice(0, 5) }));
}

/** "OrderCreatedEvent" -> "OrderCreated", "InvoiceService" -> "Invoice", "pedidos" -> "pedidos". */
function stripTechnical(name: string): string {
  let n = name;
  for (let i = 0; i < 2; i++) n = n.replace(TECHNICAL_SUFFIX, "");
  return n;
}
