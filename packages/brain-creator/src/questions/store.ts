import { promises as fs } from "node:fs";
import path from "node:path";
import { z } from "zod";

/**
 * Perguntas que o agente faz ao usuário para validar o que inferiu durante
 * a CRIAÇÃO do cérebro. Ficam em <cérebro>/.criacao/, estado do
 * brain-creator que não faz parte do conhecimento: o cérebro funciona e é
 * mantido sem ele, e o diretório pode ser apagado ao fim da criação.
 */
export const CREATION_STATE_DIR = ".criacao";

/** Máximo de perguntas abertas ao mesmo tempo: evita interrogatórios. */
export const MAX_OPEN_QUESTIONS = 7;
/** Máximo por rodada (por chamada de registro). */
export const MAX_PER_ROUND = 5;

export const questionInputSchema = z.object({
  pergunta: z.string().min(5),
  /** Por que o agente não conseguiu responder sozinho. */
  motivo: z.string().min(3),
  /** Hipótese atual do agente, para o usuário só confirmar ou corrigir. */
  hipotese: z.string().optional(),
  opcoes: z.array(z.string()).max(6).optional(),
  contexto: z.string().optional(),
  /** Ids dos documentos que dependem da resposta. */
  documentos: z.array(z.string()).default([]),
  prioridade: z.enum(["alta", "media", "baixa"]).default("media"),
});
export type QuestionInput = z.input<typeof questionInputSchema>;

export interface Question extends z.infer<typeof questionInputSchema> {
  id: string;
  status: "aberta" | "respondida" | "descartada";
  resposta?: string;
  criada_em: string;
  respondida_em?: string;
}

export class QuestionStore {
  private readonly file: string;

  constructor(brainRoot: string) {
    this.file = path.join(brainRoot, CREATION_STATE_DIR, "perguntas.json");
  }

  async all(): Promise<Question[]> {
    try {
      return JSON.parse(await fs.readFile(this.file, "utf8")) as Question[];
    } catch {
      return [];
    }
  }

  async open(): Promise<Question[]> {
    const order = { alta: 0, media: 1, baixa: 2 };
    return (await this.all())
      .filter((q) => q.status === "aberta")
      .sort((a, b) => order[a.prioridade] - order[b.prioridade]);
  }

  async add(inputs: QuestionInput[]): Promise<{ criadas: Question[]; ignoradas: string[] }> {
    if (inputs.length > MAX_PER_ROUND) {
      throw new Error(
        `No máximo ${MAX_PER_ROUND} perguntas por rodada. Priorize as que mais desbloqueiam o modelo.`,
      );
    }
    const all = await this.all();
    const openCount = all.filter((q) => q.status === "aberta").length;
    if (openCount + inputs.length > MAX_OPEN_QUESTIONS) {
      throw new Error(
        `Já existem ${openCount} perguntas abertas (limite ${MAX_OPEN_QUESTIONS}). ` +
          "Obtenha respostas antes de registrar novas.",
      );
    }
    const criadas: Question[] = [];
    const ignoradas: string[] = [];
    let next = all.reduce((m, q) => Math.max(m, Number(q.id.slice(2)) || 0), 0) + 1;
    for (const raw of inputs) {
      const input = questionInputSchema.parse(raw);
      const dup = all.find(
        (q) => q.status !== "descartada" && norm(q.pergunta) === norm(input.pergunta),
      );
      if (dup) {
        ignoradas.push(`${input.pergunta} (já registrada como ${dup.id})`);
        continue;
      }
      const q: Question = {
        ...input,
        id: `P-${String(next++).padStart(3, "0")}`,
        status: "aberta",
        criada_em: new Date().toISOString(),
      };
      all.push(q);
      criadas.push(q);
    }
    await this.write(all);
    return { criadas, ignoradas };
  }

  async answer(id: string, resposta: string): Promise<Question> {
    return this.update(id, (q) => {
      q.status = "respondida";
      q.resposta = resposta;
      q.respondida_em = new Date().toISOString();
    });
  }

  async discard(id: string, motivo?: string): Promise<Question> {
    return this.update(id, (q) => {
      q.status = "descartada";
      if (motivo) q.resposta = `(descartada) ${motivo}`;
    });
  }

  private async update(id: string, fn: (q: Question) => void): Promise<Question> {
    const all = await this.all();
    const q = all.find((x) => x.id === id);
    if (!q) throw new Error(`Pergunta não encontrada: ${id}`);
    fn(q);
    await this.write(all);
    return q;
  }

  private async write(all: Question[]): Promise<void> {
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    await fs.writeFile(this.file, JSON.stringify(all, null, 2) + "\n", "utf8");
  }
}

function norm(s: string): string {
  return s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}
