import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../src/mcp/server.js";

const FIXTURE = path.resolve(__dirname, "fixtures/loja");
let brainRoot: string;
let client: Client;

function text(r: unknown): string {
  return (r as { content: { text: string }[] }).content[0]!.text;
}
async function call(name: string, args: Record<string, unknown> = {}) {
  const r = await client.callTool({ name, arguments: args });
  if (r.isError) throw new Error(text(r));
  const t = text(r);
  try {
    return JSON.parse(t);
  } catch {
    return t;
  }
}

beforeAll(async () => {
  brainRoot = path.join(await fs.mkdtemp(path.join(os.tmpdir(), "brain-mcp-")), "cerebro");
  const server = createServer({ repoRoot: FIXTURE, brainOverride: brainRoot });
  const [a, b] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: "teste", version: "0" });
  await Promise.all([server.connect(a), client.connect(b)]);
});

afterAll(async () => {
  await client.close();
});

describe("servidor MCP", () => {
  it("expõe ferramentas, prompts e recursos", async () => {
    const tools = (await client.listTools()).tools.map((t) => t.name);
    expect(tools).toEqual(expect.arrayContaining([
      "status_cerebro", "inicializar_cerebro", "analisar_repositorio", "ler_arquivo_repositorio",
      "buscar_no_repositorio", "salvar_documento", "buscar_no_cerebro", "validar_cerebro",
      "registrar_perguntas", "responder_pergunta",
    ]));
    const prompts = (await client.listPrompts()).prompts.map((p) => p.name);
    expect(prompts).toEqual(["criar_cerebro", "aplicar_feedback"]);

    const p = await client.getPrompt({ name: "criar_cerebro", arguments: { foco: "faturamento" } });
    const promptText = (p.messages[0]!.content as { text: string }).text;
    expect(promptText).toContain("## Fase 0: retomar");
    expect(promptText).toContain("Comece por: faturamento");
  });

  it("executa o fluxo completo de criação", async () => {
    expect((await call("status_cerebro")).situacao).toBe("ausente");
    await fs.mkdir(brainRoot, { recursive: true });
    expect((await call("status_cerebro")).situacao).toBe("nao_inicializado");
    await call("inicializar_cerebro", { projeto: "Loja" });
    expect((await call("status_cerebro")).situacao).toBe("vazio");

    const scan = await call("analisar_repositorio");
    expect(scan.contextos_candidatos.map((c: { nome: string }) => c.nome)).toContain("pedidos");

    await call("salvar_documento", { tipo: "contexto", id: "pedidos", titulo: "Pedidos", evidencias: ["src/modules/pedidos"] });
    const saved = await call("salvar_documento", {
      tipo: "regra", id: "pedido-faturado-nao-cancela", titulo: "Pedido faturado não pode ser cancelado",
      contexto: "pedidos", evidencias: ["src/modules/pedidos/domain/order.entity.ts:5"], relacionados: ["pedidos"],
      corpo: "## Regra\n\nPedido faturado não pode ser cancelado.\n\n## Motivação\n\n_Hipótese:_ nota fiscal emitida.\n",
    });
    expect(saved.salvo).toBe("contextos/pedidos/regras/pedido-faturado-nao-cancela.md");
    expect(saved.pendencias.map((p: { mensagem: string }) => p.mensagem)).toContain('seção ausente: "Onde é aplicada"');

    const { criadas } = await call("registrar_perguntas", {
      perguntas: [{
        pergunta: "Pedido faturado nunca pode ser cancelado, nem com estorno?",
        motivo: "o código só bloqueia, não explica o porquê",
        hipotese: "Por causa da nota fiscal emitida",
        documentos: ["pedido-faturado-nao-cancela"],
        prioridade: "alta",
      }],
    });
    expect((await call("status_cerebro")).perguntas_abertas).toHaveLength(1);

    await call("responder_pergunta", { id: criadas[0].id, resposta: "Correto, só via devolução." });
    await call("confirmar_documento", { id: "pedido-faturado-nao-cancela" });

    const found = await call("buscar_no_cerebro", { consulta: "nota fiscal" });
    expect(found[0]).toMatchObject({ id: "pedido-faturado-nao-cancela", status: "confirmado" });

    const resource = await client.readResource({ uri: "brain://documento/pedido-faturado-nao-cancela" });
    expect((resource.contents[0] as { text: string }).text).toContain("status: confirmado");

    const status = await call("status_cerebro");
    expect(status).toMatchObject({ situacao: "em_construcao", documentos: 2, confirmados: 1, erros: 0 });
  });

  it("devolve erros como resultado da ferramenta", async () => {
    const r = await client.callTool({ name: "ler_arquivo_repositorio", arguments: { caminho: "../../etc/passwd" } });
    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(/fora da raiz/);
  });
});

describe("servidor MCP sem cérebro configurado", () => {
  it("orienta a rodar a skill e passa a funcionar quando .cerebro.json aparece, sem reiniciar", async () => {
    const project = await fs.mkdtemp(path.join(os.tmpdir(), "proj-"));
    const server = createServer({ repoRoot: project });
    const [a, b] = InMemoryTransport.createLinkedPair();
    const c = new Client({ name: "t", version: "0" });
    await Promise.all([server.connect(a), c.connect(b)]);

    const st = JSON.parse(text(await c.callTool({ name: "status_cerebro", arguments: {} })));
    expect(st.situacao).toBe("nao_configurado");
    expect(st.proximo_passo).toContain("/brain-creator:criar-cerebro");

    const r = await c.callTool({ name: "listar_documentos", arguments: {} });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain("não configurado");

    await fs.writeFile(path.join(project, ".cerebro.json"), JSON.stringify({ modo: "local", caminho: "cerebro" }));
    await fs.mkdir(path.join(project, "cerebro"));
    await c.callTool({ name: "inicializar_cerebro", arguments: { projeto: "P" } });
    const st2 = JSON.parse(text(await c.callTool({ name: "status_cerebro", arguments: {} })));
    expect(st2).toMatchObject({ situacao: "vazio", modo: "local", cerebro: path.join(project, "cerebro") });
    await c.close();
  });
});
