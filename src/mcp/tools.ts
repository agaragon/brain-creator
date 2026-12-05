import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { BrainStore } from "../core/brain/store.js";
import { validateBrain } from "../core/brain/validate.js";
import {
  DOC_TYPES,
  ORIGINS,
  SECTIONS,
  STATUSES,
  slugSchema,
  templateBody,
} from "../core/brain/model.js";
import { resolveBrain } from "../core/config.js";
import { inspect, type Situacao } from "../core/status.js";
import { scanRepository } from "../core/scanner/scan.js";
import { readRepoFile, searchRepo } from "../core/repo.js";
import { MAX_OPEN_QUESTIONS, MAX_PER_ROUND, QuestionStore, questionInputSchema } from "../core/questions/store.js";

export interface BrainConfig {
  /** Raiz do repositório analisado. */
  repoRoot: string;
  /**
   * Diretório do cérebro, forçado por argumento/variável de ambiente.
   * Sem ele, o local é lido de .cerebro.json a cada chamada, para que a
   * skill de setup funcione sem reiniciar o servidor.
   */
  brainOverride?: string;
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

export function registerTools(server: McpServer, cfg: BrainConfig): void {
  /** Resolve o cérebro configurado no momento da chamada. */
  async function ctx() {
    const res = await resolveBrain(cfg.repoRoot, cfg.brainOverride);
    if (!res.configurado) {
      throw new Error(`Cérebro não configurado neste projeto. ${res.motivo} Execute a skill de setup (/brain-creator:criar-cerebro).`);
    }
    return {
      brainRoot: res.brainRoot,
      brain: new BrainStore(res.brainRoot),
      questions: new QuestionStore(res.brainRoot),
    };
  }
  async function ignorePaths(): Promise<string[]> {
    const res = await resolveBrain(cfg.repoRoot, cfg.brainOverride);
    return res.configurado ? [res.brainRoot] : [];
  }

  // ---------------------------------------------------------------- estado
  server.registerTool(
    "status_cerebro",
    {
      title: "Status do cérebro",
      description:
        "Resumo do cérebro: se existe, quantos documentos por tipo e status, perguntas abertas e erros de validação. " +
        "Use no início de toda sessão para decidir o próximo passo.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    guard(async () => {
      const status = await inspect(cfg.repoRoot, cfg.brainOverride);
      const proximo: Record<Situacao, string> = {
        nao_configurado: "Execute a skill de setup (/brain-creator:criar-cerebro) para escolher onde o cérebro ficará.",
        ausente: "Execute a skill de setup para clonar ou criar o cérebro.",
        nao_inicializado: "Chame inicializar_cerebro.",
        vazio: "Siga o método de criação (prompt criar_cerebro): analise o repositório e proponha os contextos.",
        em_construcao:
          status.perguntas_abertas
            ? "Há perguntas abertas: apresente-as ao usuário e registre as respostas."
            : status.rascunhos
              ? `Há ${status.rascunhos} documentos em rascunho: valide-os com o usuário.`
              : "Cérebro consolidado. Rode validar_cerebro periodicamente.",
      };
      if (status.situacao !== "em_construcao" && status.situacao !== "vazio") {
        return ok({ ...status, proximo_passo: proximo[status.situacao] });
      }
      const { brain, questions } = await ctx();
      const { docs } = await brain.loadAll();
      const porTipo: Record<string, Record<string, number>> = {};
      for (const d of docs) {
        const t = (porTipo[d.meta.tipo] ??= {});
        t[d.meta.status] = (t[d.meta.status] ?? 0) + 1;
      }
      const issues = await validateBrain(brain, cfg.repoRoot);
      return ok({
        ...status,
        projeto: (await brain.readConfig()).projeto,
        por_tipo: porTipo,
        perguntas_abertas: (await questions.open()).map((q) => ({ id: q.id, pergunta: q.pergunta })),
        erros: issues.filter((i) => i.nivel === "erro").length,
        avisos: issues.filter((i) => i.nivel === "aviso").length,
        proximo_passo: proximo[status.situacao],
      });
    }),
  );

  server.registerTool(
    "inicializar_cerebro",
    {
      title: "Inicializar cérebro",
      description: "Cria a estrutura de diretórios do cérebro (idempotente: não sobrescreve nada existente).",
      inputSchema: {
        projeto: z.string().min(1).describe("Nome do projeto"),
        descricao: z.string().optional().describe("Uma ou duas frases sobre o que o sistema faz para o negócio"),
      },
      annotations: { ...WRITE, idempotentHint: true },
    },
    guard(async ({ projeto, descricao }) => {
      const { brain, brainRoot } = await ctx();
      const criados = await brain.init(projeto, descricao);
      return ok({ cerebro: brainRoot, criados });
    }),
  );

  // ----------------------------------------------------------- repositório
  server.registerTool(
    "analisar_repositorio",
    {
      title: "Analisar repositório",
      description:
        "Varredura heurística do repositório: stack, estrutura de diretórios, módulos candidatos a contextos " +
        "delimitados, arquivos com sinais de domínio (modelo, regras, eventos, casos de uso, persistência, testes, docs) " +
        "e nomes de tipos recorrentes (candidatos à linguagem ubíqua). É um ponto de partida: leia os arquivos indicados " +
        "antes de concluir qualquer coisa.",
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
      description: "Lê um arquivo do repositório analisado, com números de linha (para citar como evidência).",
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
      description:
        "Busca uma expressão regular (sem diferenciar maiúsculas) no código. Útil para achar onde um termo ou regra aparece.",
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

  // ----------------------------------------------------------- documentos
  server.registerTool(
    "obter_template",
    {
      title: "Template de documento",
      description: "Retorna as seções esperadas para um tipo de documento do cérebro, com a orientação de cada uma.",
      inputSchema: { tipo: z.enum(DOC_TYPES) },
      annotations: READ_ONLY,
    },
    guard(async ({ tipo }) => ok({ tipo, secoes: SECTIONS[tipo], corpo_modelo: templateBody(tipo) })),
  );

  server.registerTool(
    "salvar_documento",
    {
      title: "Salvar documento",
      description:
        "Cria ou atualiza um documento do cérebro (Markdown com frontmatter). Conhecimento inferido do código entra como " +
        "status 'rascunho' e origem 'inferido', SEMPRE com evidências (caminhos de arquivo, opcionalmente com :linha). " +
        "O corpo deve seguir as seções de obter_template. Se o corpo for omitido, mantém o atual ou usa o template.",
      inputSchema: {
        tipo: z.enum(DOC_TYPES),
        id: slugSchema.describe("Identificador único em kebab-case, ex.: 'pedido-cancelado-apos-faturamento'"),
        titulo: z.string().min(1).describe("Título em linguagem de negócio"),
        contexto: slugSchema.optional().describe("Id do contexto delimitado (obrigatório exceto para contexto e decisao)"),
        corpo: z.string().optional().describe("Markdown do corpo, com as seções '## ...' do tipo"),
        status: z.enum(STATUSES).default("rascunho"),
        origem: z.enum(ORIGINS).default("inferido"),
        evidencias: z.array(z.string()).default([]),
        relacionados: z.array(slugSchema).default([]),
      },
      annotations: { ...WRITE, idempotentHint: true },
    },
    guard(async (args) => {
      const { brain } = await ctx();
      const doc = await brain.save(args);
      const issues = (await validateBrain(brain, cfg.repoRoot)).filter((i) => i.documento === doc.path);
      return ok({ salvo: doc.path, id: doc.meta.id, status: doc.meta.status, pendencias: issues });
    }),
  );

  server.registerTool(
    "confirmar_documento",
    {
      title: "Confirmar documento",
      description:
        "Marca um documento como confirmado por uma pessoa (status 'confirmado', origem 'usuario'). " +
        "Use apenas depois que o usuário validou explicitamente o conteúdo.",
      inputSchema: { id: slugSchema },
      annotations: { ...WRITE, idempotentHint: true },
    },
    guard(async ({ id }) => {
      const { brain } = await ctx();
      const doc = await brain.setStatus(id, "confirmado", "usuario");
      return ok({ id, status: doc.meta.status, caminho: doc.path });
    }),
  );

  server.registerTool(
    "marcar_obsoleto",
    {
      title: "Marcar documento como obsoleto",
      description: "Mantém o documento para histórico, mas indica que não vale mais.",
      inputSchema: { id: slugSchema },
      annotations: { ...WRITE, idempotentHint: true },
    },
    guard(async ({ id }) => {
      const { brain } = await ctx();
      const doc = await brain.setStatus(id, "obsoleto");
      return ok({ id, status: doc.meta.status, caminho: doc.path });
    }),
  );

  server.registerTool(
    "listar_documentos",
    {
      title: "Listar documentos",
      description: "Lista documentos do cérebro (id, tipo, título, contexto, status), com filtros opcionais.",
      inputSchema: {
        tipo: z.enum(DOC_TYPES).optional(),
        contexto: z.string().optional(),
        status: z.enum(STATUSES).optional(),
      },
      annotations: READ_ONLY,
    },
    guard(async (filter) =>
      ok(
        (await (await ctx()).brain.list(filter)).map((d) => ({
          id: d.meta.id,
          tipo: d.meta.tipo,
          titulo: d.meta.titulo,
          contexto: d.meta.contexto,
          status: d.meta.status,
          caminho: d.path,
        })),
      ),
    ),
  );

  server.registerTool(
    "obter_documento",
    {
      title: "Obter documento",
      description: "Retorna o conteúdo completo de um documento do cérebro pelo id.",
      inputSchema: { id: slugSchema },
      annotations: READ_ONLY,
    },
    guard(async ({ id }) => {
      const { brain } = await ctx();
      const d = await brain.get(id);
      if (!d) throw new Error(`Documento não encontrado: ${id}`);
      return ok({ ...d.meta, caminho: d.path, corpo: d.body });
    }),
  );

  server.registerTool(
    "buscar_no_cerebro",
    {
      title: "Buscar no cérebro",
      description:
        "Busca textual (sem acentos/maiúsculas) nos documentos do cérebro. Use antes de responder perguntas sobre o negócio.",
      inputSchema: {
        consulta: z.string().min(1),
        tipo: z.enum(DOC_TYPES).optional(),
        contexto: z.string().optional(),
        limite: z.number().int().min(1).max(50).default(10),
      },
      annotations: READ_ONLY,
    },
    guard(async ({ consulta, tipo, contexto, limite }) =>
      ok(
        (await (await ctx()).brain.search(consulta, { tipo, contexto }, limite)).map((r) => ({
          id: r.doc.meta.id,
          tipo: r.doc.meta.tipo,
          titulo: r.doc.meta.titulo,
          status: r.doc.meta.status,
          relevancia: r.score,
          trecho: r.trecho,
        })),
      ),
    ),
  );

  server.registerTool(
    "validar_cerebro",
    {
      title: "Validar cérebro",
      description:
        "Verifica frontmatter, ids duplicados, contextos e relações inexistentes, seções vazias e evidências que não existem mais no repositório.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    guard(async () => {
      const issues = await validateBrain((await ctx()).brain, cfg.repoRoot);
      return ok({
        erros: issues.filter((i) => i.nivel === "erro"),
        avisos: issues.filter((i) => i.nivel === "aviso"),
      });
    }),
  );

  // ------------------------------------------------------------- perguntas
  server.registerTool(
    "registrar_perguntas",
    {
      title: "Registrar perguntas ao usuário",
      description:
        `Registra perguntas para validar o que foi inferido (máx. ${MAX_PER_ROUND} por rodada, ${MAX_OPEN_QUESTIONS} abertas). ` +
        "Só pergunte o que o código não responde: motivação de regras, nomes de negócio, fronteiras entre contextos, " +
        "se um comportamento é regra ou acidente/legado. Prefira perguntas de confirmação com uma hipótese ou opções. " +
        "Depois de registrar, apresente as perguntas ao usuário na conversa.",
      inputSchema: { perguntas: z.array(questionInputSchema).min(1).max(MAX_PER_ROUND) },
      annotations: WRITE,
    },
    guard(async ({ perguntas }) => ok(await (await ctx()).questions.add(perguntas))),
  );

  server.registerTool(
    "listar_perguntas",
    {
      title: "Listar perguntas",
      description: "Lista perguntas registradas (por padrão, apenas as abertas, por prioridade).",
      inputSchema: { status: z.enum(["aberta", "respondida", "descartada", "todas"]).default("aberta") },
      annotations: READ_ONLY,
    },
    guard(async ({ status }) => {
      const { questions } = await ctx();
      const all = status === "aberta" ? await questions.open() : await questions.all();
      return ok(status === "todas" || status === "aberta" ? all : all.filter((q) => q.status === status));
    }),
  );

  server.registerTool(
    "responder_pergunta",
    {
      title: "Registrar resposta",
      description:
        "Registra a resposta do usuário a uma pergunta. Em seguida atualize os documentos afetados (campo 'documentos' da pergunta) " +
        "com salvar_documento e, se o usuário validou o conteúdo, confirme-os.",
      inputSchema: { id: z.string(), resposta: z.string().min(1) },
      annotations: WRITE,
    },
    guard(async ({ id, resposta }) => ok(await (await ctx()).questions.answer(id, resposta))),
  );

  server.registerTool(
    "descartar_pergunta",
    {
      title: "Descartar pergunta",
      description: "Descarta uma pergunta que deixou de fazer sentido ou que o usuário preferiu não responder.",
      inputSchema: { id: z.string(), motivo: z.string().optional() },
      annotations: WRITE,
    },
    guard(async ({ id, motivo }) => ok(await (await ctx()).questions.discard(id, motivo))),
  );
}

