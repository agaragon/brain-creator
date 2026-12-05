import { promises as fs } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createCerebroServer } from "../../packages/cerebro/src/mcp/server.js";
import { createCreatorServer } from "../../packages/brain-creator/src/mcp/server.js";
import { MAX_OPEN_QUESTIONS, QuestionStore } from "../../packages/brain-creator/src/questions/store.js";
import { connect, FIXTURE, tmpDir } from "../helpers.js";

describe("QuestionStore", () => {
  it("limita perguntas por rodada e abertas, evita duplicatas e guarda estado em .criacao/", async () => {
    const root = await tmpDir();
    const q = new QuestionStore(root);
    const mk = (n: number) => ({ pergunta: `Pergunta número ${n}?`, motivo: "não está no código" });
    await expect(q.add([1, 2, 3, 4, 5, 6].map(mk))).rejects.toThrow(/No máximo 5/);

    const { criadas } = await q.add([1, 2, 3, 4, 5].map(mk));
    expect(criadas.map((c) => c.id)).toEqual(["P-001", "P-002", "P-003", "P-004", "P-005"]);
    await fs.access(path.join(root, ".criacao/perguntas.json"));

    const dup = await q.add([{ pergunta: "pergunta  NÚMERO 1", motivo: "xxx" }]);
    expect(dup.criadas).toHaveLength(0);
    expect(dup.ignoradas[0]).toContain("P-001");
    await expect(q.add([6, 7, 8].map(mk))).rejects.toThrow(new RegExp(`limite ${MAX_OPEN_QUESTIONS}`));

    await q.answer("P-001", "Sim");
    await q.discard("P-002", "irrelevante");
    expect((await q.open()).map((x) => x.id)).toEqual(["P-003", "P-004", "P-005"]);
  });
});

describe("servidor MCP brain-creator", () => {
  it("expõe só ferramentas de criação; a escrita no cérebro fica com o servidor cerebro", async () => {
    const { client } = await connect(createCreatorServer({ repoRoot: FIXTURE }));
    const tools = (await client.listTools()).tools.map((t) => t.name).sort();
    expect(tools).toEqual([
      "analisar_repositorio", "buscar_no_repositorio", "descartar_pergunta", "ler_arquivo_repositorio",
      "listar_perguntas", "registrar_perguntas", "responder_pergunta",
    ]);
    const p = await client.getPrompt({ name: "criar_cerebro", arguments: { foco: "faturamento" } });
    const text = (p.messages[0]!.content as { text: string }).text;
    expect(text).toContain("## Fase 0: retomar");
    expect(text).toContain("Comece por: faturamento");
  });

  it("perguntas exigem um cérebro inicializado", async () => {
    const { callError } = await connect(createCreatorServer({ repoRoot: await tmpDir() }));
    expect(await callError("listar_perguntas")).toMatch(/criar-cerebro/);
  });

  it("devolve erros como resultado da ferramenta (path traversal)", async () => {
    const { callError } = await connect(createCreatorServer({ repoRoot: FIXTURE }));
    expect(await callError("ler_arquivo_repositorio", { caminho: "../../etc/passwd" })).toMatch(/fora da raiz/);
  });
});

describe("fluxo completo: criar com os dois servidores, manter só com o cerebro", () => {
  it("cria, valida com perguntas e depois mantém sem o brain-creator", async () => {
    // cópia do fixture para não sujar o repositório
    const project = await tmpDir("loja-");
    await fs.cp(FIXTURE, project, { recursive: true });

    const cerebro = await connect(createCerebroServer({ root: project }));
    const creator = await connect(createCreatorServer({ repoRoot: project }));

    // setup (o que a skill faz na opção "localmente")
    await cerebro.call("conectar_cerebro", { modo: "local" });
    await fs.mkdir(path.join(project, "cerebro"));
    await cerebro.call("inicializar_cerebro", { projeto: "Loja" });

    // criação
    const scan = await creator.call("analisar_repositorio");
    expect(scan.contextos_candidatos.map((c: { nome: string }) => c.nome)).toContain("pedidos");
    expect(JSON.stringify(scan)).not.toContain("cerebro/"); // o próprio cérebro não é analisado

    await cerebro.call("salvar_documento", { tipo: "contexto", id: "pedidos", titulo: "Pedidos", evidencias: ["src/modules/pedidos"] });
    const saved = await cerebro.call("salvar_documento", {
      tipo: "regra", id: "pedido-faturado-nao-cancela", titulo: "Pedido faturado não pode ser cancelado",
      contexto: "pedidos", evidencias: ["src/modules/pedidos/domain/order.entity.ts:5"], relacionados: ["pedidos"],
      corpo: "## Regra\n\nPedido faturado não pode ser cancelado.\n\n## Motivação\n\n_Hipótese:_ nota fiscal emitida.\n",
    });
    expect(saved.pendencias.map((p: { mensagem: string }) => p.mensagem)).toContain('seção ausente: "Onde é aplicada"');

    const { criadas } = await creator.call("registrar_perguntas", {
      perguntas: [{ pergunta: "Pedido faturado nunca pode ser cancelado?", motivo: "o código não explica o porquê", documentos: ["pedido-faturado-nao-cancela"] }],
    });
    await creator.call("responder_pergunta", { id: criadas[0].id, resposta: "Correto, só via devolução." });
    await cerebro.call("confirmar_documento", { id: "pedido-faturado-nao-cancela" });

    // criação encerrada: apagar o estado da criação não afeta o cérebro
    await fs.rm(path.join(project, "cerebro/.criacao"), { recursive: true });
    const status = await cerebro.call("status_cerebro");
    expect(status).toMatchObject({ situacao: "com_conteudo", documentos: 2, confirmados: 1, erros: 0 });

    // manutenção, só com o servidor cerebro
    await cerebro.call("salvar_documento", {
      tipo: "regra", id: "pedido-faturado-nao-cancela", titulo: "Pedido faturado só é desfeito por devolução",
      contexto: "pedidos", origem: "usuario", status: "confirmado", relacionados: ["pedidos"],
      evidencias: ["src/modules/pedidos/domain/order.entity.ts:5"],
    });
    const doc = await cerebro.call("obter_documento", { id: "pedido-faturado-nao-cancela" });
    expect(doc).toMatchObject({ titulo: "Pedido faturado só é desfeito por devolução", status: "confirmado" });
    expect(doc.corpo).toContain("_Hipótese:_ nota fiscal emitida."); // corpo preservado
  });
});
