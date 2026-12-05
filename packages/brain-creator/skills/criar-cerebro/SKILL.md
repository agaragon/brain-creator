---
name: criar-cerebro
description: Cria o "cérebro" do projeto, a fonte da verdade sobre o domínio e as regras de negócio. Oferece criar um repositório no GitHub para o cérebro, conectar a um cérebro existente ou criar localmente, e então conduz a extração do modelo de negócio a partir do código, com poucas perguntas ao usuário.
argument-hint: "[foco opcional, ex.: faturamento]"
disable-model-invocation: true
---

# Setup e criação do cérebro do projeto

Fale com o usuário em português, de forma breve.

Esta skill usa dois servidores MCP:
- **cerebro** (plugin `cerebro`): onde o cérebro está e tudo que lê ou escreve nele (`status_cerebro`,
  `conectar_cerebro`, `inicializar_cerebro`, `salvar_documento`...). É ele que mantém o cérebro depois.
- **brain-creator** (este plugin): análise do código e perguntas ao usuário, só durante a criação.

**Regra principal: nada é criado, clonado ou alterado antes de o usuário escolher uma opção e autorizar.**
Os passos 0 e 1 só leem.

## 0. Pré-requisitos

Confira se as ferramentas dos dois servidores estão disponíveis (ex.: `status_cerebro` e `analisar_repositorio`).
- Sem as do `cerebro`: explique que o plugin `cerebro` é necessário (ele mantém o cérebro depois de criado),
  peça para instalá-lo (`/plugin install cerebro@brain-creator`) e encerre.
- Sem as do `brain-creator`: peça para rodar `/mcp` (ou `/reload-plugins`) e tente de novo.

## 1. Verificar a situação

Chame `status_cerebro` e siga pelo campo `situacao`:

| situacao | O que fazer |
|---|---|
| `nao_configurado` | Passo 2 (escolher a opção). |
| `ausente` | O projeto já aponta para um cérebro no GitHub (`remoto`) que não está nesta máquina. Vá ao passo 3B usando esse `remoto`, sem perguntar qual repositório. |
| `nao_inicializado` | O diretório vinculado existe, mas não é um cérebro. Pergunte se pode inicializá-lo (`inicializar_cerebro`); depois, passo 4. |
| `vazio` | Setup feito, falta conteúdo: passo 4. |
| `com_conteudo` | O cérebro já existe. Informe onde está e o resumo. Pergunte se o usuário quer continuar a criação (passo 4, útil se ela foi interrompida) ou se prefere manter o que existe com `/cerebro:manter-cerebro`. No segundo caso, encerre. |

Para o nome do projeto, use o `name` do manifesto (package.json, pyproject.toml etc.) ou o nome do diretório.
Só pergunte se não for óbvio.

## 2. Escolher a opção

Pergunte com opções (use a ferramenta de pergunta com opções, se houver; senão, uma lista numerada):

> Onde o cérebro deste projeto deve ficar?
> 1. **Novo repositório no GitHub**: um repositório próprio para o cérebro, compartilhável com a equipe.
> 2. **Conectar a um cérebro existente**: um repositório do GitHub ou um diretório que já contém um cérebro.
> 3. **Localmente, neste repositório**: um diretório `cerebro/` versionado junto com o código.
> 4. **Nenhuma**: não configurar agora.

Se o usuário escolher **Nenhuma**, ou recusar todas, responda em uma linha que nada foi criado e **encerre a skill**.

## 3. Executar a opção

Se o usuário recusar a autorização dentro de uma opção, ofereça as opções restantes do passo 2 uma vez.
Se ele recusar de novo, encerre como em **Nenhuma**.

### 3A. Novo repositório no GitHub

1. Confira se `gh` está instalado e autenticado (`gh auth status`). Se não estiver, explique que é preciso
   rodar `gh auth login` e ofereça as outras opções.
2. Monte a proposta: dono = usuário do `gh` (`gh api user --jq .login`), a menos que ele indique uma
   organização; nome = `<projeto>-cerebro`; visibilidade **privada**.
3. **Peça autorização explícita** mostrando exatamente o que será feito, por exemplo:
   "Posso criar o repositório privado `dono/projeto-cerebro` no GitHub, cloná-lo em `cerebro/` (ignorado pelo Git
   deste projeto) e enviar a estrutura inicial?" Aceite ajustes de nome, dono e visibilidade.
4. Com a autorização:
   ```bash
   gh repo create <dono>/<nome> --private --description "Cérebro do projeto <projeto>"
   gh repo clone <dono>/<nome> cerebro
   ```
   Depois chame `conectar_cerebro` (modo `github`, caminho `cerebro`, remoto `<dono>/<nome>`) e
   `inicializar_cerebro` (projeto), e envie a estrutura:
   ```bash
   git -C cerebro add -A && git -C cerebro commit -m "Estrutura inicial do cérebro" && git -C cerebro push -u origin HEAD
   ```
   Use `--public` só se o usuário pediu. Se `cerebro/` já existir no projeto, combine outro caminho.

### 3B. Conectar a um cérebro existente

1. Pergunte qual é o cérebro, a menos que o passo 1 já tenha informado o `remoto`:
   um repositório do GitHub (`dono/nome` ou URL) ou um diretório local.
2. **GitHub:** peça autorização para clonar em `cerebro/`, rode `gh repo clone <dono>/<nome> cerebro` (ou
   `git clone <url> cerebro`) e chame `conectar_cerebro` com modo `github`.
   **Diretório local:** `conectar_cerebro` com modo `local` e o caminho.
3. Chame `status_cerebro`. Se vier `nao_inicializado`, o repositório não é um cérebro: pergunte se deve
   inicializá-lo (`inicializar_cerebro`) ou cancelar. Se for cancelar, desfaça só o que esta skill criou e encerre.
4. Se vier `com_conteudo`, a conexão era o objetivo: mostre o resumo, indique `/cerebro:manter-cerebro` para
   o dia a dia e pergunte se o usuário ainda quer rodar a criação (passo 4). Se não, encerre com o passo 5.

### 3C. Localmente, neste repositório

Confirme o caminho (padrão `cerebro/`) e peça autorização para criar o diretório. Depois chame
`conectar_cerebro` (modo `local`) e `inicializar_cerebro` (projeto).

Depois de qualquer opção, avise que o arquivo `.cerebro.json` foi criado na raiz do projeto e que vale versioná-lo:
é com ele que outras pessoas da equipe se conectam ao mesmo cérebro. Não faça commit no repositório do projeto:
o usuário decide quando.

## 4. Construir o cérebro

Leia o método em `${CLAUDE_SKILL_DIR}/metodo.md` e siga-o a partir da Fase 0.
Foco desta sessão, se o usuário informou: `$ARGUMENTS`. Com foco, comece por essa área e mapeie os demais
contextos só o suficiente para delimitá-la. O usuário pode parar a qualquer momento: rascunhos já são um
resultado válido.

## 5. Encerrar

Termine com um resumo curto:
- onde está o cérebro (caminho e, se houver, o repositório no GitHub);
- o que foi criado ou alterado nesta sessão;
- pendências: perguntas abertas, rascunhos e commits ou pushes que o usuário preferiu não fazer;
- que daqui em diante a manutenção é com `/cerebro:manter-cerebro` e que este plugin pode até ser desinstalado.
