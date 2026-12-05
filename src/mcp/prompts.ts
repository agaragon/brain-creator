import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * O servidor não chama nenhum LLM: quem raciocina é o agente conectado.
 * Estes prompts são o "método" que o agente segue para construir e manter
 * o cérebro usando as ferramentas do servidor.
 */

/**
 * O método vive em skills/criar-cerebro/metodo.md: a mesma fonte é lida
 * pela skill (setup) e servida pelo prompt MCP criar_cerebro.
 */
export const METHOD_RELATIVE_PATH = "skills/criar-cerebro/metodo.md";

let cachedMethod: string | undefined;

export function loadCreateBrainMethod(): string {
  if (cachedMethod) return cachedMethod;
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 6; i++) {
    const candidate = path.join(dir, METHOD_RELATIVE_PATH);
    if (existsSync(candidate)) {
      cachedMethod = readFileSync(candidate, "utf8").replace(/^# .*\n+/, "").trim();
      return cachedMethod;
    }
    dir = path.dirname(dir);
  }
  throw new Error(`Método não encontrado (${METHOD_RELATIVE_PATH}).`);
}

export const FEEDBACK_METHOD = `
Você vai incorporar um feedback ao cérebro do projeto.

1. Entenda o feedback e use buscar_no_cerebro / listar_documentos para achar os documentos afetados.
2. Se o feedback contradiz o código, verifique o código (buscar_no_repositorio, ler_arquivo_repositorio)
   e aponte a divergência: pode ser o cérebro desatualizado ou o código com um problema.
3. Proponha as alterações ao usuário de forma objetiva (documento, o que muda, por quê) ANTES de salvar.
4. Após aprovação, salve com salvar_documento (origem "usuario"), marque obsoletos quando algo deixou de valer,
   crie novos documentos se o feedback trouxe conhecimento novo, e rode validar_cerebro.
`.trim();

export function registerPrompts(server: McpServer): void {
  server.registerPrompt(
    "criar_cerebro",
    {
      title: "Criar o cérebro do projeto",
      description:
        "Guia o agente para analisar o repositório, inferir o modelo de negócio e validá-lo com o usuário por meio de poucas perguntas.",
      argsSchema: {
        foco: z.string().optional().describe("Opcional: área ou contexto para começar (ex.: 'faturamento')"),
      },
    },
    ({ foco }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text:
              loadCreateBrainMethod() +
              (foco ? `\n\n## Foco desta sessão\nComece por: ${foco}. Mapeie os demais contextos só o suficiente para delimitar este.` : ""),
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    "aplicar_feedback",
    {
      title: "Aplicar feedback ao cérebro",
      description: "Incorpora uma correção ou conhecimento novo ao cérebro, propondo as mudanças antes de salvar.",
      argsSchema: { feedback: z.string().describe("O que está errado, faltando ou mudou") },
    },
    ({ feedback }) => ({
      messages: [
        { role: "user", content: { type: "text", text: `${FEEDBACK_METHOD}\n\n## Feedback\n${feedback}` } },
      ],
    }),
  );
}
