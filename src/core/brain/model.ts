import { z } from "zod";

/**
 * Tipos de documento do cérebro. Inspirados em DDD: cada contexto delimitado
 * agrupa sua linguagem ubíqua, regras, modelo e casos de uso.
 */
export const DOC_TYPES = [
  "contexto",
  "termo",
  "regra",
  "agregado",
  "evento",
  "caso-de-uso",
  "decisao",
] as const;
export type DocType = (typeof DOC_TYPES)[number];

/** Tipos que obrigatoriamente pertencem a um contexto delimitado. */
export const CONTEXTUAL_TYPES: readonly DocType[] = [
  "termo",
  "regra",
  "agregado",
  "evento",
  "caso-de-uso",
];

/**
 * rascunho   = inferido pelo agente, ainda não validado por uma pessoa
 * confirmado = validado por uma pessoa (resposta a pergunta ou revisão)
 * obsoleto   = mantido para histórico, não vale mais
 */
export const STATUSES = ["rascunho", "confirmado", "obsoleto"] as const;
export type Status = (typeof STATUSES)[number];

/** De onde veio o conhecimento. */
export const ORIGINS = ["inferido", "usuario", "manual"] as const;
export type Origin = (typeof ORIGINS)[number];

export const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const slugSchema = z
  .string()
  .regex(SLUG_RE, "use kebab-case: letras minúsculas, números e hífens");

export const frontmatterSchema = z.object({
  id: slugSchema,
  tipo: z.enum(DOC_TYPES),
  titulo: z.string().min(1),
  contexto: slugSchema.optional(),
  status: z.enum(STATUSES).default("rascunho"),
  origem: z.enum(ORIGINS).default("inferido"),
  /** Caminhos no repositório analisado que sustentam o documento. */
  evidencias: z.array(z.string()).default([]),
  /** Ids de outros documentos do cérebro. */
  relacionados: z.array(slugSchema).default([]),
  atualizado_em: z.string().optional(),
});
export type Frontmatter = z.infer<typeof frontmatterSchema>;

export interface BrainDocument {
  meta: Frontmatter;
  body: string;
  /** Caminho relativo à raiz do cérebro. */
  path: string;
}

const TYPE_FOLDER: Record<DocType, string> = {
  contexto: "",
  termo: "glossario",
  regra: "regras",
  agregado: "modelo",
  evento: "eventos",
  "caso-de-uso": "casos-de-uso",
  decisao: "",
};

/** Caminho canônico de um documento dentro do cérebro. */
export function pathFor(meta: Pick<Frontmatter, "id" | "tipo" | "contexto">): string {
  if (meta.tipo === "contexto") return `contextos/${meta.id}/README.md`;
  if (meta.tipo === "decisao") return `decisoes/${meta.id}.md`;
  if (!meta.contexto) {
    throw new Error(`Documentos do tipo "${meta.tipo}" precisam de um contexto.`);
  }
  return `contextos/${meta.contexto}/${TYPE_FOLDER[meta.tipo]}/${meta.id}.md`;
}

/** Seções esperadas no corpo de cada tipo (usadas no template e na validação). */
export const SECTIONS: Record<DocType, { titulo: string; dica: string }[]> = {
  contexto: [
    { titulo: "Propósito", dica: "Que problema de negócio este contexto resolve?" },
    { titulo: "Responsabilidades", dica: "O que é decidido aqui." },
    { titulo: "Fora do escopo", dica: "O que parece pertencer aqui mas não pertence." },
    { titulo: "Relações com outros contextos", dica: "Quem consome / quem fornece, e como." },
  ],
  termo: [
    { titulo: "Definição", dica: "O significado no negócio, não no código." },
    { titulo: "Sinônimos e termos a evitar", dica: "Outras palavras usadas para a mesma coisa." },
    { titulo: "No código", dica: "Classes, tabelas ou campos que representam o termo." },
  ],
  regra: [
    { titulo: "Regra", dica: "Enunciado curto e verificável." },
    { titulo: "Motivação", dica: "Por que a regra existe (legal, financeira, operacional...)." },
    { titulo: "Exemplos e casos-limite", dica: "Situações concretas, incluindo exceções." },
    { titulo: "Onde é aplicada", dica: "Pontos do código ou processos que garantem a regra." },
  ],
  agregado: [
    { titulo: "Descrição", dica: "O que o agregado representa." },
    { titulo: "Invariantes", dica: "O que precisa ser verdade sempre." },
    { titulo: "Ciclo de vida", dica: "Estados e transições permitidas." },
    { titulo: "Composição", dica: "Entidades e objetos de valor internos." },
  ],
  evento: [
    { titulo: "Quando ocorre", dica: "O fato de negócio que o evento representa." },
    { titulo: "Dados", dica: "Informações carregadas pelo evento." },
    { titulo: "Quem reage", dica: "Consumidores e efeitos." },
  ],
  "caso-de-uso": [
    { titulo: "Ator e objetivo", dica: "Quem inicia e o que quer alcançar." },
    { titulo: "Fluxo principal", dica: "Passos, em linguagem de negócio." },
    { titulo: "Regras envolvidas", dica: "Links para documentos de regra." },
    { titulo: "Resultado", dica: "Estado final e eventos emitidos." },
  ],
  decisao: [
    { titulo: "Contexto", dica: "A situação que exigiu a decisão." },
    { titulo: "Decisão", dica: "O que foi decidido." },
    { titulo: "Consequências", dica: "Ganhos, custos e restrições resultantes." },
  ],
};

export function templateBody(tipo: DocType): string {
  return SECTIONS[tipo]
    .map((s) => `## ${s.titulo}\n\n<!-- ${s.dica} -->\n`)
    .join("\n");
}
