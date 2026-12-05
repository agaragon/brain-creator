import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { MAX_PER_ROUND } from "../core/questions/store.js";

/**
 * O servidor não chama nenhum LLM: quem raciocina é o agente conectado.
 * Estes prompts são o "método" que o agente segue para construir e manter
 * o cérebro usando as ferramentas do servidor.
 */

export const CREATE_BRAIN_METHOD = `
Você vai construir o "cérebro" deste projeto: a fonte da verdade sobre o domínio
e as regras de negócio, organizada por contextos delimitados (DDD), escrita para
ser lida por pessoas e consultada por agentes.

## Princípios
- Negócio primeiro: escreva na linguagem do negócio, não na do código. O código é evidência, não o conteúdo.
- Nada sem evidência: todo documento inferido cita os arquivos (e linhas) que o sustentam.
- Inferido ≠ verdade: o que vem do código entra como status "rascunho", origem "inferido". Só vira "confirmado" quando o usuário valida.
- Pouco e certo é melhor que muito e duvidoso: prefira 5 regras bem fundamentadas a 30 superficiais.
- Respeite o tempo do usuário: perguntas curtas, poucas, e só sobre o que o código não pode responder.

## Fase 0: retomar
Chame status_cerebro. Se o cérebro já existe, continue de onde parou (perguntas abertas, rascunhos) em vez de recomeçar.
Se não existe, chame inicializar_cerebro (pergunte o nome do projeto só se não for óbvio pelo repositório).

## Fase 1: reconhecimento
1. analisar_repositorio para obter stack, estrutura, módulos candidatos e arquivos com sinais de domínio.
2. Leia primeiro a documentação existente (README, docs/, ADRs): é a forma mais barata de entender o propósito.
3. Leia os arquivos de modelo e persistência (entidades, schemas, migrations): revelam os conceitos e seus estados.
4. Leia regras, validações e casos de uso: revelam as regras de negócio.
5. Testes com nomes descritivos costumam ser as regras mais explícitas do sistema; leia-os.
6. Use buscar_no_repositorio para seguir um conceito pelo código (onde é criado, alterado, validado).
Não tente ler tudo: amostre com critério e aprofunde onde há densidade de domínio.

## Fase 2: mapa de contextos
Proponha os contextos delimitados (normalmente de 2 a 6). Para cada um, salve um documento tipo "contexto"
(rascunho) com propósito, responsabilidades e relações. Os módulos do código são pistas, não a resposta:
um módulo técnico ("utils", "shared") não é contexto; um contexto pode estar espalhado em vários módulos.
Apresente o mapa ao usuário em poucas linhas antes de seguir: é a decisão de maior impacto.

## Fase 3: rascunho por contexto
Para cada contexto, em ordem de importância para o negócio:
- termos: conceitos centrais da linguagem ubíqua (o que significam para o negócio, sinônimos, onde estão no código);
- agregados: invariantes e ciclo de vida/estados;
- regras: uma regra por documento, com enunciado verificável e onde é aplicada;
- eventos e casos de uso quando forem relevantes.
Use obter_template(tipo) para as seções. Ids em kebab-case, descritivos e únicos.
Ligue documentos com "relacionados". Quando não souber algo (principalmente a MOTIVAÇÃO de uma regra),
escreva a hipótese marcada como "_Hipótese:_" e transforme a dúvida em pergunta.

## Fase 4: perguntas ao usuário
Registre com registrar_perguntas no máximo ${MAX_PER_ROUND} por rodada e apresente-as na conversa, numeradas.
Boas perguntas:
- confirmam uma hipótese ("Entendi que um pedido só pode ser cancelado antes do faturamento. Correto?");
- oferecem opções quando há ambiguidade;
- separam regra de acidente ("O limite de 3 tentativas é regra de negócio ou só uma configuração técnica?");
- esclarecem nomes ("No código aparece 'Customer' e 'Client'. Para o negócio são a mesma coisa?");
- delimitam fronteiras ("Cobrança e Faturamento são áreas distintas na empresa?").
Não pergunte o que dá para descobrir lendo o código, nem detalhes de implementação.
Para cada resposta: responder_pergunta, atualize os documentos afetados (origem "usuario" quando o conteúdo veio da resposta)
e confirmar_documento quando o usuário validou o documento. Se o usuário quiser parar, pare: rascunhos são um resultado válido.

## Fase 5: fechamento
Rode validar_cerebro e corrija os erros. Termine com um resumo curto: contextos, número de documentos
confirmados e em rascunho, perguntas pendentes e o que valeria aprofundar na próxima sessão.
`.trim();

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
              CREATE_BRAIN_METHOD +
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
