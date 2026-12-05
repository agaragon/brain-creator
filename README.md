# brain-creator

Servidor [MCP](https://modelcontextprotocol.io) que ajuda a **criar e manter o "cérebro" de um projeto**: a
fonte da verdade sobre o domínio e as regras de negócio, organizada por contextos delimitados (DDD), legível por
pessoas e consultável por agentes de IA.

O brain-creator não vem com conteúdo. Ele fornece:

1. **Uma estrutura** para o cérebro: Markdown com frontmatter, versionável no Git, com tipos de documento
   inspirados em DDD.
2. **Um método de criação**: o agente analisa o repositório, infere o modelo de negócio, escreve rascunhos com
   evidências e valida com o usuário por meio de **poucas perguntas objetivas**.
3. **Um servidor MCP** para que qualquer agente consulte o cérebro e o mantenha vivo (feedback → alteração).

## Como funciona

```
┌──────────────┐  ferramentas MCP   ┌───────────────────────────────┐
│    Agente    │ ─────────────────▶ │         brain-creator          │
│ (Claude etc.)│ ◀───────────────── │                               │
└──────┬───────┘   evidências e     │  scanner ──▶ repositório      │
       │           documentos       │  store   ──▶ brain/*.md       │
       │ perguntas                  │  perguntas ▶ brain/.brain/    │
       ▼                            └───────────────────────────────┘
   👤 Usuário
```

O servidor **não chama nenhum LLM**. Quem lê, interpreta e escreve é o agente conectado. O servidor entrega:

- **evidências baratas e determinísticas**: stack, estrutura, módulos candidatos a contexto, arquivos com sinais de
  domínio e nomes de tipos recorrentes;
- **o método**, como prompt MCP (`criar_cerebro`), que diz ao agente em que ordem trabalhar e como perguntar;
- **persistência com regras**: caminhos canônicos, validação, status (`rascunho` → `confirmado`), evidências
  obrigatórias e limite de perguntas.

Isso mantém o projeto simples, sem chave de API, e funcionando com qualquer cliente MCP.

## Estrutura do cérebro

```
brain/
  README.md                        # índice gerado automaticamente
  contextos/
    <contexto>/
      README.md                    # tipo: contexto
      glossario/<termo>.md         # tipo: termo (linguagem ubíqua)
      modelo/<agregado>.md         # tipo: agregado
      regras/<regra>.md            # tipo: regra
      eventos/<evento>.md          # tipo: evento
      casos-de-uso/<caso>.md       # tipo: caso-de-uso
  decisoes/<adr>.md                # tipo: decisao
  .brain/
    config.json
    perguntas.json                 # perguntas e respostas (histórico)
```

Exemplo de documento:

```markdown
---
id: pedido-faturado-nao-cancela
tipo: regra
titulo: Pedido faturado não pode ser cancelado
contexto: pedidos
status: confirmado        # rascunho | confirmado | obsoleto
origem: usuario           # inferido | usuario | manual
evidencias:
  - src/modules/pedidos/domain/order.entity.ts:5
relacionados: [pedido, faturamento]
atualizado_em: 2026-12-05
---

## Regra
Um pedido com status "faturado" não pode ser cancelado.

## Motivação
A nota fiscal já foi emitida; a reversão acontece por devolução.

## Exemplos e casos-limite
...

## Onde é aplicada
`Order.cancel()`
```

## Uso

Requer Node.js 20+.

```bash
npm install
npm run build
```

### Claude Code

Na raiz do projeto que vai ganhar um cérebro:

```bash
claude mcp add brain -- node /caminho/para/brain-creator/dist/index.js --repo .
```

Depois, peça ao agente: _"use o prompt criar_cerebro do servidor brain"_ (ou `/mcp__brain__criar_cerebro`).

### Claude Desktop e outros clientes

```json
{
  "mcpServers": {
    "brain": {
      "command": "node",
      "args": ["/caminho/para/brain-creator/dist/index.js", "--repo", "/caminho/do/projeto"]
    }
  }
}
```

| Opção     | Variável     | Padrão                 |
|-----------|--------------|------------------------|
| `--repo`  | `BRAIN_REPO` | diretório atual        |
| `--brain` | `BRAIN_DIR`  | `<repo>/brain`         |

## O que o servidor oferece

**Prompts**

| Prompt             | Para quê |
|--------------------|----------|
| `criar_cerebro`    | Método completo: retomar → reconhecer → mapear contextos → rascunhar → perguntar → validar. Aceita `foco`. |
| `aplicar_feedback` | Incorpora uma correção, propondo as mudanças antes de salvar. |

**Ferramentas**

| Grupo        | Ferramentas |
|--------------|-------------|
| Estado       | `status_cerebro`, `inicializar_cerebro` |
| Repositório  | `analisar_repositorio`, `ler_arquivo_repositorio`, `buscar_no_repositorio` |
| Documentos   | `obter_template`, `salvar_documento`, `confirmar_documento`, `marcar_obsoleto`, `listar_documentos`, `obter_documento`, `buscar_no_cerebro`, `validar_cerebro` |
| Perguntas    | `registrar_perguntas` (máx. 5 por rodada, 7 abertas), `listar_perguntas`, `responder_pergunta`, `descartar_pergunta` |

**Recursos**: `brain://indice`, `brain://documento/{id}` e `brain://metodo`.

## Desenvolvimento

```bash
npm test          # vitest (inclui teste ponta a ponta com cliente MCP em memória)
npm run typecheck
npm run dev       # roda direto do TypeScript
```

Organização do código:

```
src/
  core/            # sem dependência de MCP
    brain/         # modelo de documentos, persistência, validação
    scanner/       # varredura heurística do repositório
    questions/     # perguntas ao usuário
    repo.ts        # leitura e busca segura no repositório
  mcp/             # adaptação para o protocolo (ferramentas, prompts, recursos)
  index.ts         # CLI / transporte stdio
```

## Próximos passos possíveis

- **Fluxo de mudança por PR**: `propor_alteracao` criando branch e PR em vez de escrever direto, para revisão humana.
- **Detecção de deriva**: comparar evidências com o histórico do Git e apontar documentos possivelmente desatualizados.
- **Scanner mais profundo**: parsers por linguagem (tree-sitter) para extrair estados, enums e validações com mais precisão.
- **Busca semântica** no cérebro, para bases grandes.
- **Site para desenvolvedores** gerado a partir do mesmo Markdown (MkDocs/Docusaurus).
- **Transporte HTTP** para servir o cérebro de forma centralizada para a equipe.
