# Cérebro de projeto

Ferramentas para criar e manter o **cérebro** de um projeto: a fonte da verdade sobre o domínio e as regras de
negócio, organizada por contextos delimitados (DDD), legível por pessoas e consultável por agentes de IA.

O repositório tem duas partes **independentes**, distribuídas como plugins do Claude Code:

| Plugin | Papel | Skill | Servidor MCP |
|---|---|---|---|
| [`cerebro`](packages/cerebro) | O cérebro em si: formato, consulta e **manutenção**. | `/cerebro:manter-cerebro` | `cerebro` |
| [`brain-creator`](packages/brain-creator) | **Criação**: setup e extração do modelo de negócio a partir do código. | `/brain-creator:criar-cerebro` | `brain-creator` |

## Criação desacoplada do cérebro

```
                     escreve pela API pública
  ┌───────────────┐  (ferramentas MCP do cerebro)   ┌──────────────────────────────┐
  │ brain-creator │ ──────────────────────────────▶ │           cerebro            │
  │  (temporário) │                                  │  formato · consulta ·        │
  │ lê o código,  │ ──── usa só a API "cerebro" ───▶ │  manutenção · validação      │
  │ faz perguntas │      (nunca o contrário)         └──────────────┬───────────────┘
  └───────────────┘                                                 │ lê e escreve
                                                                    ▼
                                             cérebro/  (Markdown + manifesto do formato)
```

- **O cérebro se descreve sozinho.** Todo cérebro carrega `.cerebro/manifesto.json` (versão do formato),
  `CONVENCOES.md` (o formato, gerado a partir do código) e `AGENTS.md`/`CLAUDE.md` (regras para agentes).
  Pessoas e agentes conseguem mantê-lo até sem nenhum plugin.
- **A manutenção não depende da criação.** O plugin `cerebro` funciona com qualquer cérebro no formato, seja ele
  gerado pelo brain-creator, escrito à mão ou herdado. Ele também funciona aberto direto no repositório do
  cérebro, sem o projeto de código.
- **O brain-creator é um cliente.** Ele não escreve documentos: quem escreve é o servidor `cerebro`
  (`salvar_documento`, `confirmar_documento`...). O estado da criação (perguntas e respostas) fica em `.criacao/`,
  fora do conhecimento, e pode ser apagado quando a criação termina.
- **A dependência tem uma só direção**, verificada por teste (`test/arquitetura.test.ts`): `brain-creator → cerebro`.

Depois de criado o cérebro, o plugin `brain-creator` pode ser desinstalado.

## Instalação

```text
/plugin marketplace add agaragon/brain-creator
/plugin install cerebro@brain-creator          # sempre: consulta e manutenção
/plugin install brain-creator@brain-creator    # só para criar o cérebro
```

Requer Node.js 20+ e, para cérebros no GitHub, o [`gh`](https://cli.github.com) autenticado.

## Criar: `/brain-creator:criar-cerebro [foco]`

A skill primeiro **só verifica** a situação. Se não houver cérebro, ela pergunta onde ele deve ficar:

| Opção | O que acontece |
|-------|----------------|
| **Novo repositório no GitHub** | Pede autorização (dono, nome, visibilidade; privado por padrão), cria o repositório, clona em `cerebro/` (ignorado pelo Git do projeto) e envia a estrutura inicial. |
| **Conectar a um cérebro existente** | Clona do GitHub ou aponta para um diretório local, e confere se ali há um cérebro. |
| **Localmente, neste repositório** | Cria `cerebro/` dentro do projeto, versionado com o código. |
| **Nenhuma** | Encerra sem criar nada. |

Depois do setup, a skill segue o [método de criação](packages/brain-creator/skills/criar-cerebro/metodo.md):
analisa o código, propõe os contextos delimitados, escreve rascunhos com evidências e faz poucas perguntas
(no máximo 5 por rodada) para validá-los.

## Manter: `/cerebro:manter-cerebro [pedido]`

Segue o [método de manutenção](packages/cerebro/skills/manter-cerebro/manutencao.md):

- **feedback e conhecimento novo**: propõe as alterações e só salva depois da aprovação;
- **revisão de rascunhos**: apresenta poucos documentos por vez e confirma com o usuário;
- **deriva**: `verificar_deriva` aponta documentos cujas evidências sumiram do código ou mudaram (pelo Git)
  depois da última atualização;
- **consulta**: responde perguntas de negócio a partir do cérebro, citando os documentos.

Se o projeto ainda não está vinculado a um cérebro, a skill oferece **conectar** a um existente. Ela não cria
cérebros.

## Vínculo projeto → cérebro: `.cerebro.json`

```json
{ "versao": 1, "modo": "github", "caminho": "cerebro", "remoto": "dono/projeto-cerebro" }
```

Fica na raiz do projeto de código e deve ser versionado: é com ele que outras pessoas da equipe se conectam ao
mesmo cérebro. O cérebro em si não sabe quais projetos o usam. O servidor `cerebro` procura o cérebro nesta ordem:

1. `--brain` ou `BRAIN_DIR`;
2. `.cerebro.json`;
3. o próprio diretório, se ele for um cérebro.

## Estrutura de um cérebro

```
cerebro/
  README.md                        # índice gerado
  CONVENCOES.md                    # o formato (gerado)
  AGENTS.md, CLAUDE.md             # regras para agentes
  .cerebro/manifesto.json          # { formato, projeto, descricao }
  contextos/<contexto>/
    README.md                      # tipo: contexto
    glossario/<termo>.md           # tipo: termo
    modelo/<agregado>.md           # tipo: agregado
    regras/<regra>.md              # tipo: regra
    eventos/<evento>.md            # tipo: evento
    casos-de-uso/<caso>.md         # tipo: caso-de-uso
  decisoes/<adr>.md                # tipo: decisao
  .criacao/                        # estado do brain-creator (descartável)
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
relacionados: [pedido]
atualizado_em: 2026-12-05
---

## Regra
Um pedido faturado não pode ser cancelado.

## Motivação
A nota fiscal já foi emitida; a reversão acontece por devolução.
...
```

## Ferramentas MCP

**cerebro**: `status_cerebro`, `conectar_cerebro`, `inicializar_cerebro`, `listar_documentos`, `obter_documento`,
`buscar_no_cerebro`, `obter_template`, `salvar_documento`, `confirmar_documento`, `marcar_obsoleto`,
`validar_cerebro`, `verificar_deriva`; prompt `manter_cerebro`; recursos `cerebro://indice`,
`cerebro://convencoes` e `cerebro://documento/{id}`.

**brain-creator**: `analisar_repositorio`, `ler_arquivo_repositorio`, `buscar_no_repositorio`,
`registrar_perguntas`, `listar_perguntas`, `responder_pergunta`, `descartar_pergunta`; prompt `criar_cerebro`.

### Sem o Claude Code

Os bundles são autocontidos, então qualquer cliente MCP pode rodá-los com `node`:

```json
{
  "mcpServers": {
    "cerebro": { "command": "node", "args": ["/caminho/packages/cerebro/dist/cerebro.mjs", "--raiz", "/caminho/do/projeto"] },
    "brain-creator": { "command": "node", "args": ["/caminho/packages/brain-creator/dist/brain-creator.mjs", "--repo", "/caminho/do/projeto"] }
  }
}
```

O bundle do `cerebro` também é uma CLI: `status`, `validar` (sai com código 1 se houver erros, útil no CI do
repositório do cérebro), `conectar` e `init`. Veja `--help`.

## Desenvolvimento

```bash
npm install
npm run check     # typecheck + testes (inclui ponta a ponta com os dois servidores e teste de arquitetura)
npm run bundle    # gera packages/*/dist/*.mjs
claude --plugin-dir packages/cerebro --plugin-dir packages/brain-creator   # testar os plugins localmente
```

Os bundles em `packages/*/dist/` são versionados de propósito: instalar um plugin não roda build.
**Rode `npm run bundle` e faça commit deles sempre que mudar o código.**

```
packages/
  cerebro/                 # independente
    src/formato/           # modelo dos documentos, manifesto, autodescrição (CONVENCOES/AGENTS)
    src/                   # store, validação, deriva, vínculo, status, CLI, servidor MCP
    src/lib.ts             # API pública usada por outras ferramentas
    skills/manter-cerebro/
  brain-creator/           # depende só de "cerebro" (lib.ts)
    src/scanner/           # varredura heurística do código
    src/questions/         # perguntas da criação (.criacao/)
    src/mcp/               # servidor de criação
    skills/criar-cerebro/
test/                      # testes por pacote + arquitetura
```

## Próximos passos possíveis

- Alterações no cérebro por PR (modo GitHub), para revisão humana.
- Workflow de CI para o repositório do cérebro rodando `cerebro validar`, gerado no setup.
- Scanner por linguagem (tree-sitter) para extrair estados, enums e validações com mais precisão.
- Busca semântica no cérebro e site para desenvolvedores gerado a partir do mesmo Markdown.
