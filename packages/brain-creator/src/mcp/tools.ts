import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { isBrain, resolveBrain } from "cerebro";
import { scanRepository } from "../scanner/scan.js";
import { readRepoFile, searchRepo } from "../repo.js";
import { MAX_OPEN_QUESTIONS, MAX_PER_ROUND, QuestionStore, questionInputSchema } from "../questions/store.js";

/**
 * Ferramentas de CRIAÇÃO: ler o código e conversar com o usuário.
 * Escrever no cérebro é responsabilidade do servidor `cerebro`
 * (salvar_documento etc.); aqui só se lê o vínculo para saber onde
 * guardar o estado da criação e o que não varrer.
 */
export interface CreatorConfig {
  /** Raiz do projeto de código analisado. */
  repoRoot: string;
}

type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };

function ok(data: unknown): ToolResult {
  return { content: [{ type: "text", text: typeof data === "string" ? data : JSON.stringify(data, null, 2) }] };
}

function guard<A>(fn: (args: A) => Promise<ToolResult>) {
  return async (args: A): Promise<ToolResult> => {
    try {
      return await fn(args);
    } catch (e) {
      return { content: [{ type: "text", text: `Erro: ${(e as Error).message}` }], isError: true };
    }
  };
}

const READ_ONLY = { readOnlyHint: true, openWorldHint: false } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;

export function registerTools(server: McpServer, cfg: CreatorConfig): void {
  async function brainRoot(): Promise<string | undefined> {
    const res = await resolveBrain(cfg.repoRoot);
    return res.configurado ? res.brainRoot : undefined;
  }
  async function questions(): Promise<QuestionStore> {
    const root = await brainRoot();
    if (!root || !(await isBrain(root))) {
      throw new Error("Nenhum cérebro inicializado neste projeto. Faça o setup com /brain-creator:criar-cerebro.");
    }
    return new QuestionStore(root);
  }
  async function ignorePaths(): Promise<string[]> {
    const root = await brainRoot();
    return root ? [root] : [];
  }

  // ----------------------------------------------------------- repositório
  server.registerTool(
    "analisar_repositorio",
    {
      title: "Analisar repositório",
      description:
        "Varredura heurística do código: stack, estrutura de diretórios, módulos candidatos a contextos delimitados, " +
        "arquivos com sinais de domínio (modelo, regras, eventos, casos de uso, persistência, testes, docs) e nomes de " +
        "tipos recorrentes (candidatos à linguagem ubíqua). É um ponto de partida: leia os arquivos antes de concluir.",
      inputSchema: {
        caminho: z.string().default(".").describe("Subdiretório a analisar, relativo à raiz do repositório"),
        profundidade_arvore: z.number().int().min(1).max(6).default(3),
        max_por_categoria: z.number().int().min(5).max(200).default(40),
      },
      annotations: READ_ONLY,
    },
    guard(async ({ caminho, profundidade_arvore, max_por_categoria }) =>
      ok(
        await scanRepository(cfg.repoRoot, caminho, {
          maxDepthTree: profundidade_arvore,
          maxPerCategory: max_por_categoria,
          ignorePaths: await ignorePaths(),
        }),
      ),
    ),
  );

  server.registerTool(
    "ler_arquivo_repositorio",
    {
      title: "Ler arquivo do repositório",
      description: "Lê um arquivo do código, com números de linha (para citar como evidência).",
      inputSchema: {
        caminho: z.string().describe("Caminho relativo à raiz do repositório"),
        inicio: z.number().int().min(1).default(1),
        max_linhas: z.number().int().min(1).max(2000).default(300),
      },
      annotations: READ_ONLY,
    },
    guard(async ({ caminho, inicio, max_linhas }) => {
      const r = await readRepoFile(cfg.repoRoot, caminho, inicio, max_linhas);
      return ok(`${r.caminho} (${r.total_linhas} linhas${r.truncado ? ", trecho" : ""})\n\n${r.conteudo}`);
    }),
  );

  server.registerTool(
    "buscar_no_repositorio",
    {
      title: "Buscar no repositório",
      description: "Busca uma expressão regular (sem diferenciar maiúsculas) no código.",
      inputSchema: {
        padrao: z.string().min(1),
        extensoes: z.array(z.string()).optional().describe('Ex.: ["ts", "py"]'),
        limite: z.number().int().min(1).max(300).default(50),
      },
      annotations: READ_ONLY,
    },
    guard(async ({ padrao, extensoes, limite }) =>
      ok(await searchRepo(cfg.repoRoot, padrao, { extensoes, limite, ignorePaths: await ignorePaths() })),
    ),
  );

  // ------------------------------------------------------------- perguntas
  server.registerTool(
    "registrar_perguntas",
    {
      title: "Registrar perguntas ao usuário",
      description:
        `Registra perguntas para validar o que foi inferido (máx. ${MAX_PER_ROUND} por rodada, ${MAX_OPEN_QUESTIONS} abertas). ` +
        "Só pergunte o que o código não responde: motivação de regras, nomes de negócio, fronteiras entre contextos, " +
        "se um comportamento é regra ou acidente/legado. Prefira confirmações com hipótese ou opções. " +
        "Depois de registrar, apresente as perguntas ao usuário na conversa.",
      inputSchema: { perguntas: z.array(questionInputSchema).min(1).max(MAX_PER_ROUND) },
      annotations: WRITE,
    },
    guard(async ({ perguntas }) => ok(await (await questions()).add(perguntas))),
  );

  server.registerTool(
    "listar_perguntas",
    {
      title: "Listar perguntas",
      description: "Lista perguntas da criação (por padrão, apenas as abertas, por prioridade).",
      inputSchema: { status: z.enum(["aberta", "respondida", "descartada", "todas"]).default("aberta") },
      annotations: READ_ONLY,
    },
    guard(async ({ status }) => {
      const q = await questions();
      if (status === "aberta") return ok(await q.open());
      const all = await q.all();
      return ok(status === "todas" ? all : all.filter((x) => x.status === status));
    }),
  );

  server.registerTool(
    "responder_pergunta",
    {
      title: "Registrar resposta",
      description:
        "Registra a resposta do usuário. Em seguida atualize os documentos afetados (campo 'documentos' da pergunta) " +
        "com as ferramentas do servidor cerebro.",
      inputSchema: { id: z.string(), resposta: z.string().min(1) },
      annotations: WRITE,
    },
    guard(async ({ id, resposta }) => ok(await (await questions()).answer(id, resposta))),
  );

  server.registerTool(
    "descartar_pergunta",
    {
      title: "Descartar pergunta",
      description: "Descarta uma pergunta que deixou de fazer sentido ou que o usuário preferiu não responder.",
      inputSchema: { id: z.string(), motivo: z.string().optional() },
      annotations: WRITE,
    },
    guard(async ({ id, motivo }) => ok(await (await questions()).discard(id, motivo))),
  );
}
