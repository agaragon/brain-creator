import { promises as fs } from "node:fs";
import path from "node:path";
import { z } from "zod";

/**
 * Questions the agent asks the user to validate what it inferred while
 * CREATING the brain. They live in <brain>/.creation/, brain-creator state
 * that is not part of the knowledge: the brain works and is maintained
 * without it, and the directory can be deleted once creation is over.
 */
export const CREATION_STATE_DIR = ".creation";

/** Maximum open questions at a time: avoids interrogations. */
export const MAX_OPEN_QUESTIONS = 7;
/** Maximum per round (per call). */
export const MAX_PER_ROUND = 5;

export const questionInputSchema = z.object({
  question: z.string().min(5),
  /** Why the agent could not answer it alone. */
  reason: z.string().min(3),
  /** The agent's current hypothesis, so the user only confirms or corrects it. */
  hypothesis: z.string().optional(),
  options: z.array(z.string()).max(6).optional(),
  context: z.string().optional(),
  /** Ids of the documents that depend on the answer. */
  documents: z.array(z.string()).default([]),
  priority: z.enum(["high", "medium", "low"]).default("medium"),
});
export type QuestionInput = z.input<typeof questionInputSchema>;

export interface Question extends z.infer<typeof questionInputSchema> {
  id: string;
  status: "open" | "answered" | "discarded";
  answer?: string;
  created_at: string;
  answered_at?: string;
}

export class QuestionStore {
  private readonly file: string;

  constructor(brainRoot: string) {
    this.file = path.join(brainRoot, CREATION_STATE_DIR, "questions.json");
  }

  async all(): Promise<Question[]> {
    try {
      return JSON.parse(await fs.readFile(this.file, "utf8")) as Question[];
    } catch {
      return [];
    }
  }

  async open(): Promise<Question[]> {
    const order = { high: 0, medium: 1, low: 2 };
    return (await this.all())
      .filter((q) => q.status === "open")
      .sort((a, b) => order[a.priority] - order[b.priority]);
  }

  async add(inputs: QuestionInput[]): Promise<{ created: Question[]; skipped: string[] }> {
    if (inputs.length > MAX_PER_ROUND) {
      throw new Error(`At most ${MAX_PER_ROUND} questions per round. Prioritize the ones that unblock the model the most.`);
    }
    const all = await this.all();
    const openCount = all.filter((q) => q.status === "open").length;
    if (openCount + inputs.length > MAX_OPEN_QUESTIONS) {
      throw new Error(
        `There are already ${openCount} open questions (limit ${MAX_OPEN_QUESTIONS}). Get answers before adding new ones.`,
      );
    }
    const created: Question[] = [];
    const skipped: string[] = [];
    let next = all.reduce((m, q) => Math.max(m, Number(q.id.slice(2)) || 0), 0) + 1;
    for (const raw of inputs) {
      const input = questionInputSchema.parse(raw);
      const dup = all.find((q) => q.status !== "discarded" && norm(q.question) === norm(input.question));
      if (dup) {
        skipped.push(`${input.question} (already recorded as ${dup.id})`);
        continue;
      }
      const q: Question = {
        ...input,
        id: `Q-${String(next++).padStart(3, "0")}`,
        status: "open",
        created_at: new Date().toISOString(),
      };
      all.push(q);
      created.push(q);
    }
    await this.write(all);
    return { created, skipped };
  }

  async answer(id: string, answer: string): Promise<Question> {
    return this.update(id, (q) => {
      q.status = "answered";
      q.answer = answer;
      q.answered_at = new Date().toISOString();
    });
  }

  async discard(id: string, reason?: string): Promise<Question> {
    return this.update(id, (q) => {
      q.status = "discarded";
      if (reason) q.answer = `(discarded) ${reason}`;
    });
  }

  private async update(id: string, fn: (q: Question) => void): Promise<Question> {
    const all = await this.all();
    const q = all.find((x) => x.id === id);
    if (!q) throw new Error(`Question not found: ${id}`);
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
