# brain-creator

Plugin do Claude Code (skill de setup + servidor [MCP](https://modelcontextprotocol.io)) que ajuda a **criar e manter o "cérebro" de um projeto**: a
fonte da verdade sobre o domínio e as regras de negócio, organizada por contextos delimitados (DDD), legível por
pessoas e consultável por agentes de IA.

O brain-creator não vem com conteúdo. Ele fornece:

1. **Uma estrutura** para o cérebro: Markdown com frontmatter, versionável no Git, com tipos de documento
   inspirados em DDD.
2. **Uma skill de setup** (`/brain-creator:criar-cerebro`) que define onde o cérebro fica (novo repositório no
   GitHub, cérebro existente ou diretório local) e inicia a criação.
3. **Um método de criação**: o agente analisa o repositório, infere o modelo de negócio, escreve rascunhos com
   evidências e valida com o usuário por meio de **poucas perguntas objetivas**.
4. **Um servidor MCP** para que qualquer agente consulte o cérebro e o mantenha vivo (feedback → alteração).

## Como funciona

```
┌──────────────┐  ferramentas MCP   ┌───────────────────────────────┐
│    Agente    │ ─────────────────▶ │         brain-creator          │
│ (Claude etc.)│ ◀───────────────── │                               │
└──────┬───────┘   evidências e     │  scanner ──▶ repositório      │
       │           documentos       │  store   ──▶ cerebro/*.md     │
       │ perguntas                  │  perguntas ▶ cerebro/.brain/  │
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
cerebro/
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

## Instalação

O brain-creator é um **plugin do Claude Code**: traz a skill de setup e o servidor MCP juntos.

```text
/plugin marketplace add agaragon/brain-creator
/plugin install brain-creator@brain-creator
```

No Claude Code 2.1.275 ou mais recente, também funciona em um passo:
`/plugin install brain-creator --marketplace agaragon/brain-creator`.

Requer Node.js 20+ e, para a opção GitHub, o [`gh`](https://cli.github.com) autenticado.

## Uso: a skill `criar-cerebro`

Na raiz do projeto, chame:

```text
/brain-creator:criar-cerebro            # ou com um foco: /brain-creator:criar-cerebro faturamento
```

A skill primeiro **só verifica** a situação do projeto. Se não houver cérebro configurado, ela pergunta onde ele
deve ficar:

| Opção | O que acontece |
|-------|----------------|
| **Novo repositório no GitHub** | Pede autorização com dono, nome e visibilidade (privado por padrão), cria o repositório, clona em `cerebro/` (ignorado pelo Git do projeto) e envia a estrutura inicial. |
| **Conectar a um cérebro existente** | Clona um repositório do GitHub em `cerebro/` ou aponta para um diretório local, e confere se é um cérebro. |
| **Localmente, neste repositório** | Cria `cerebro/` dentro do projeto, versionado junto com o código. |
| **Nenhuma** | Encerra sem criar nada. |

Depois do setup, a skill segue o [método de criação](skills/criar-cerebro/metodo.md): analisa o código, propõe
os contextos delimitados, escreve rascunhos com evidências e faz poucas perguntas para validá-los.

O setup grava `.cerebro.json` na raiz do projeto:

```json
{ "versao": 1, "modo": "github", "caminho": "cerebro", "remoto": "dono/projeto-cerebro" }
```

**Versione esse arquivo.** Quando outra pessoa da equipe rodar a skill, ela verá que o projeto já tem um cérebro
e só oferecerá cloná-lo.

O servidor MCP lê `.cerebro.json` a cada chamada, então funciona logo depois do setup, sem reiniciar a sessão.

### Sem o plugin (outros clientes MCP)

```bash
npm install && npm run bundle
node dist/brain-creator.mjs configurar --modo local --repo /caminho/do/projeto
node dist/brain-creator.mjs init --projeto "Meu projeto" --repo /caminho/do/projeto
```

```json
{
  "mcpServers": {
    "brain": { "command": "node", "args": ["/caminho/brain-creator/dist/brain-creator.mjs", "--repo", "/caminho/do/projeto"] }
  }
}
```

| Opção     | Variável     | Padrão                          |
|-----------|--------------|---------------------------------|
| `--repo`  | `BRAIN_REPO` | diretório atual                 |
| `--brain` | `BRAIN_DIR`  | o que diz `.cerebro.json`       |

Comandos da CLI (respondem em JSON): `status`, `configurar`, `init` e `serve` (padrão). Veja `--help`.

## O que o servidor oferece

**Prompts**

| Prompt             | Para quê |
|--------------------|----------|
| `criar_cerebro`    | O mesmo método da skill, para clientes sem skills. Aceita `foco`. |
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
npm run bundle    # gera dist/brain-creator.mjs
claude --plugin-dir .   # testa o plugin localmente
```

`dist/brain-creator.mjs` é versionado de propósito: a instalação de plugins não roda build, então o plugin usa
esse arquivo único. **Rode `npm run bundle` e faça commit dele sempre que mudar o código em `src/`.**

Organização do código:

```
.claude-plugin/    # manifesto do plugin (com o servidor MCP) e do marketplace
skills/
  criar-cerebro/
    SKILL.md       # setup: GitHub / conectar / local / nenhuma
    metodo.md      # método de criação (lido pela skill e pelo prompt MCP)
src/
  cli.ts           # comandos status, configurar, init
  core/            # sem dependência de MCP
    config.ts      # .cerebro.json: onde está o cérebro
    status.ts      # situação do cérebro (usada pela skill e pelo status_cerebro)
    brain/         # modelo de documentos, persistência, validação
    scanner/       # varredura heurística do repositório
    questions/     # perguntas ao usuário
    repo.ts        # leitura e busca segura no repositório
  mcp/             # adaptação para o protocolo (ferramentas, prompts, recursos)
  index.ts         # entrada: servidor stdio ou comandos da CLI
```

## Próximos passos possíveis

- **Fluxo de mudança por PR**: no modo GitHub, alterações do cérebro em branch e PR, para revisão humana.
- **Detecção de deriva**: comparar evidências com o histórico do Git e apontar documentos possivelmente desatualizados.
- **Scanner mais profundo**: parsers por linguagem (tree-sitter) para extrair estados, enums e validações com mais precisão.
- **Busca semântica** no cérebro, para bases grandes.
- **Site para desenvolvedores** gerado a partir do mesmo Markdown (MkDocs/Docusaurus).
- **Transporte HTTP** para servir o cérebro de forma centralizada para a equipe.
