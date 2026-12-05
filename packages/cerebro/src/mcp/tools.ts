import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { resolveBrain, writeProjectConfig, CONFIG_FILE } from "../config.js";
import { detectDrift } from "../deriva.js";
import { DOC_TYPES, ORIGINS, SECTIONS, STATUSES, slugSchema, templateBody } from "../formato/model.js";
import { inspect, type Situacao } from "../status.js";
import { BrainStore } from "../store.js";
import { validateBrain } from "../validate.js";

export interface CerebroConfig {
  /** Diretório de trabalho: um projeto de código (com .cerebro.json) ou o próprio cérebro. */
  root: string;
  /** Força o local do cérebro (--brain / BRAIN_DIR). */
  brainOverride?: string;
}

type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };

export function ok(data: unknown): ToolResult {
  return { content: [{ type: "text", text: typeof data === "string" ? data : JSON.stringify(data, null, 2) }] };
}

export function guard<A>(fn: (args: A) => Promise<ToolResult>) {
  return async (args: A): Promise<ToolResult> => {
    try {
      return await fn(args);
    } catch (e) {
      return { content: [{ type: "text", text: `Erro: ${(e as Error).message}` }], isError: true };
    }
  };
}

export const READ_ONLY = { readOnlyHint: true, openWorldHint: false } as const;
export const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;

const PROXIMO: Record<Situacao, string> = {
  nao_configurado:
    "Nenhum cérebro vinculado. Para usar um existente: clone-o (se estiver no GitHub) e chame conectar_cerebro. " +
    "Para criar um novo a partir do código, use o plugin brain-creator (/brain-creator:criar-cerebro).",
  ausente: "O cérebro vinculado não está nesta máquina: clone o repositório indicado em 'remoto' no 'cerebro'.",
  nao_inicializado: "O diretório não é um cérebro: chame inicializar_cerebro, se essa for a intenção.",
  vazio: "Cérebro sem documentos. Para preenchê-lo a partir do código, use o brain-creator; ou crie documentos com salvar_documento.",
  com_conteudo: "Pronto para consulta e manutenção (prompt manter_cerebro).",
};

/**
 * Ferramentas do cérebro: consulta e manutenção. Nada aqui depende de
 * como o cérebro foi criado.
 */
export function registerTools(server: McpServer, cfg: CerebroConfig): void {
  async function ctx() {
    const res = await resolveBrain(cfg.root, cfg.brainOverride);
    if (!res.configurado) throw new Error(`${res.motivo} ${PROXIMO.nao_configurado}`);
    return { brainRoot: res.brainRoot, codigo: res.codigo, brain: new BrainStore(res.brainRoot) };
  }

  // ------------------------------------------------------------- vínculo
  server.registerTool(
    "status_cerebro",
    {
      title: "Status do cérebro",
      description:
        "Onde está o cérebro e o que ele contém (documentos por status, formato, erros de validação). " +
        "Use no início de qualquer trabalho com o cérebro.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    guard(async () => {
      const status = await inspect(cfg.root, cfg.brainOverride);
      if (status.situacao !== "com_conteudo" && status.situacao !== "vazio") {
        return ok({ ...status, proximo_passo: PROXIMO[status.situacao] });
      }
      const { brain, codigo } = await ctx();
      const issues = await validateBrain(brain, codigo);
      return ok({
        ...status,
        erros: issues.filter((i) => i.nivel === "erro").length,
        avisos: issues.filter((i) => i.nivel === "aviso").length,
        proximo_passo: PROXIMO[status.situacao],
      });
    }),
  );

  server.registerTool(
    "conectar_cerebro",
    {
      title: "Conectar projeto a um cérebro",
      description:
        `Vincula o projeto atual a um cérebro gravando ${CONFIG_FILE} na raiz. modo 'github': o cérebro é um repositório ` +
        "próprio, clonado em 'caminho' (que passa a ser ignorado pelo Git do projeto). modo 'local': o cérebro é um diretório " +
        "versionado com o projeto (ou qualquer diretório local). Não clona nem cria nada além do arquivo de vínculo.",
      inputSchema: {
        modo: z.enum(["local", "github"]),
        caminho: z.string().default("cerebro").describe("Diretório do cérebro, relativo à raiz do projeto"),
        remoto: z.string().optional().describe("owner/nome do repositório do cérebro (modo github)"),
      },
      annotations: { ...WRITE, idempotentHint: true },
    },
    guard(async ({ modo, caminho, remoto }) => {
      const { config, gitignore } = await writeProjectConfig(cfg.root, { modo, caminho, remoto });
      const status = await inspect(cfg.root, cfg.brainOverride);
      return ok({ arquivo: CONFIG_FILE, config, gitignore_atualizado: gitignore, situacao: status.situacao, mensagem: status.mensagem });
    }),
  );

  server.registerTool(
    "inicializar_cerebro",
    {
      title: "Inicializar cérebro",
      description:
        "Cria a estrutura de um cérebro vazio no diretório vinculado: manifesto, CONVENCOES.md, AGENTS.md e índice. " +
        "Idempotente: não apaga nem sobrescreve documentos.",
      inputSchema: {
        projeto: z.string().min(1).describe("Nome do projeto"),
        descricao: z.string().optional().describe("Uma ou duas frases sobre o que o sistema faz para o negócio"),
      },
      annotations: { ...WRITE, idempotentHint: true },
    },
    guard(async ({ projeto, descricao }) => {
      const { brain, brainRoot } = await ctx();
      return ok({ cerebro: brainRoot, criados: await brain.init(projeto, descricao) });
    }),
  );

  // ------------------------------------------------------------- consulta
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
      const d = await (await ctx()).brain.get(id);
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
    "obter_template",
    {
      title: "Template de documento",
      description: "Seções esperadas para um tipo de documento, com a orientação de cada uma.",
      inputSchema: { tipo: z.enum(DOC_TYPES) },
      annotations: READ_ONLY,
    },
    guard(async ({ tipo }) => ok({ tipo, secoes: SECTIONS[tipo], corpo_modelo: templateBody(tipo) })),
  );

  // ----------------------------------------------------------- manutenção
  server.registerTool(
    "salvar_documento",
    {
      title: "Salvar documento",
      description:
        "Cria ou atualiza um documento do cérebro. Conhecimento deduzido entra como status 'rascunho' e origem 'inferido', " +
        "com evidências (caminho[:linha]). Conhecimento dito por uma pessoa: origem 'usuario'. O corpo segue as seções de " +
        "obter_template; se omitido, mantém o atual ou usa o template. Regenera o índice.",
      inputSchema: {
        tipo: z.enum(DOC_TYPES),
        id: slugSchema.describe("Identificador único em kebab-case"),
        titulo: z.string().min(1).describe("Título em linguagem de negócio"),
        contexto: slugSchema.optional().describe("Id do contexto (obrigatório exceto para contexto e decisao)"),
        corpo: z.string().optional().describe("Markdown do corpo, com as seções '## ...' do tipo"),
        status: z.enum(STATUSES).default("rascunho"),
        origem: z.enum(ORIGINS).default("inferido"),
        evidencias: z.array(z.string()).default([]),
        relacionados: z.array(slugSchema).default([]),
      },
      annotations: { ...WRITE, idempotentHint: true },
    },
    guard(async (args) => {
      const { brain, codigo } = await ctx();
      const doc = await brain.save(args);
      const issues = (await validateBrain(brain, codigo)).filter((i) => i.documento === doc.path);
      return ok({ salvo: doc.path, id: doc.meta.id, status: doc.meta.status, pendencias: issues });
    }),
  );

  server.registerTool(
    "confirmar_documento",
    {
      title: "Confirmar documento",
      description:
        "Marca um documento como validado por uma pessoa (status 'confirmado', origem 'usuario'). " +
        "Use apenas depois que o usuário validou explicitamente o conteúdo.",
      inputSchema: { id: slugSchema },
      annotations: { ...WRITE, idempotentHint: true },
    },
    guard(async ({ id }) => {
      const doc = await (await ctx()).brain.setStatus(id, "confirmado", "usuario");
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
      const doc = await (await ctx()).brain.setStatus(id, "obsoleto");
      return ok({ id, status: doc.meta.status, caminho: doc.path });
    }),
  );

  server.registerTool(
    "validar_cerebro",
    {
      title: "Validar cérebro",
      description:
        "Verifica manifesto, frontmatter, ids duplicados, contextos e relações inexistentes, seções vazias e, quando o " +
        "código do projeto está disponível, evidências que não existem mais.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    guard(async () => {
      const { brain, codigo } = await ctx();
      const issues = await validateBrain(brain, codigo);
      return ok({ erros: issues.filter((i) => i.nivel === "erro"), avisos: issues.filter((i) => i.nivel === "aviso") });
    }),
  );

  server.registerTool(
    "verificar_deriva",
    {
      title: "Verificar deriva em relação ao código",
      description:
        "Lista documentos possivelmente desatualizados: evidências removidas do código ou alteradas (pelo Git) depois da " +
        "última atualização do documento. Requer o cérebro vinculado a um projeto de código.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    guard(async () => {
      const { brain, codigo } = await ctx();
      if (!codigo) {
        throw new Error("O cérebro foi aberto diretamente, sem um projeto de código vinculado. Rode a partir do projeto.");
      }
      return ok(await detectDrift(brain, codigo));
    }),
  );
}
