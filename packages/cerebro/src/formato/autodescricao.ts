import { CONTEXTUAL_TYPES, DOC_TYPES, ORIGINS, SECTIONS, STATUSES, pathFor, type DocType } from "./model.js";
import { FORMAT_VERSION, MANIFEST_FILE } from "./manifesto.js";

/**
 * Arquivos que todo cérebro carrega consigo, para que pessoas e agentes
 * consigam mantê-lo sem depender de nenhuma ferramenta, nem da que o criou.
 */

const EXEMPLO: Record<DocType, { id: string; contexto?: string }> = {
  contexto: { id: "pedidos" },
  termo: { id: "pedido", contexto: "pedidos" },
  regra: { id: "pedido-faturado-nao-cancela", contexto: "pedidos" },
  agregado: { id: "pedido", contexto: "pedidos" },
  evento: { id: "pedido-confirmado", contexto: "pedidos" },
  "caso-de-uso": { id: "confirmar-pedido", contexto: "pedidos" },
  decisao: { id: "adr-001-faturamento-separado" },
};

export function renderConvencoes(): string {
  const tipos = DOC_TYPES.map((t) => {
    const ex = EXEMPLO[t];
    const secoes = SECTIONS[t].map((s) => `\`${s.titulo}\``).join(", ");
    return `| \`${t}\` | \`${pathFor({ tipo: t, id: `<id>`, contexto: ex.contexto ? "<contexto>" : undefined })}\` | ${secoes} |`;
  }).join("\n");

  return `# Convenções do cérebro (formato ${FORMAT_VERSION})

> Gerado pela ferramenta \`cerebro\`. Descreve o formato; não edite à mão.

Este diretório é a fonte da verdade sobre o domínio e as regras de negócio do projeto.
Cada documento é um arquivo Markdown com um cabeçalho YAML (frontmatter).

## Tipos de documento

| Tipo | Caminho | Seções do corpo (\`## ...\`) |
|---|---|---|
${tipos}

Tipos que pertencem a um contexto: ${CONTEXTUAL_TYPES.map((t) => `\`${t}\``).join(", ")}.

## Frontmatter

\`\`\`yaml
id: pedido-faturado-nao-cancela   # kebab-case, único no cérebro, igual ao nome do arquivo
tipo: regra                       # ${DOC_TYPES.join(" | ")}
titulo: Pedido faturado não pode ser cancelado
contexto: pedidos                 # id do contexto (obrigatório para ${CONTEXTUAL_TYPES.join(", ")})
status: rascunho                  # ${STATUSES.join(" | ")}
origem: inferido                  # ${ORIGINS.join(" | ")}
evidencias:                       # onde isso aparece no código (caminho[:linha])
  - src/pedidos/order.ts:42
relacionados: [pedido]            # ids de outros documentos
atualizado_em: 2026-01-31
\`\`\`

## Status e origem

- **rascunho**: ainda não validado por uma pessoa. **confirmado**: validado por uma pessoa. **obsoleto**: não vale mais, mantido por histórico.
- **inferido**: deduzido (por exemplo, do código). **usuario**: dito por uma pessoa. **manual**: escrito diretamente por uma pessoa.

## Arquivos especiais

- \`README.md\`: índice gerado; não edite.
- \`${MANIFEST_FILE}\`: versão do formato e nome do projeto.
- Diretórios que começam com \`.\` (ex.: \`.criacao/\`) são estado de ferramentas e não fazem parte do conhecimento.
`;
}

export const AGENTS_MD = `# Instruções para agentes

Este repositório/diretório é o **cérebro** do projeto: a fonte da verdade sobre o domínio e as regras de negócio.
O formato está em [CONVENCOES.md](CONVENCOES.md).

## Ao consultar
- Prefira documentos \`confirmado\`; trate \`rascunho\` como hipótese e diga isso ao usuário.
- Ignore documentos \`obsoleto\`, a não ser que a pergunta seja histórica.

## Ao alterar
- Proponha a mudança ao usuário (documento, o que muda e por quê) antes de salvar.
- Uma regra por documento; escreva na linguagem do negócio, não na do código.
- Conhecimento novo vindo de uma pessoa: \`origem: usuario\`. Deduzido por você: \`origem: inferido\` e \`status: rascunho\`.
- Só marque \`confirmado\` quando uma pessoa validou explicitamente.
- Algo deixou de valer: marque \`obsoleto\` em vez de apagar.
- Mantenha \`evidencias\` e \`relacionados\` corretos e atualize \`atualizado_em\`.
- Se as ferramentas MCP do \`cerebro\` estiverem disponíveis, use-as (\`salvar_documento\`, \`validar_cerebro\`...):
  elas aplicam estas regras, regeneram o índice e validam. Sem elas, edite os arquivos seguindo CONVENCOES.md.
`;

export const CLAUDE_MD = "@AGENTS.md\n";
