---
name: criar-cerebro
description: Configura e constrói o "cérebro" do projeto, a fonte da verdade sobre o domínio e as regras de negócio. Oferece criar um repositório no GitHub para o cérebro, conectar a um cérebro existente ou criar localmente, e então conduz a extração do modelo de negócio a partir do código, com poucas perguntas ao usuário.
argument-hint: "[foco opcional, ex.: faturamento]"
disable-model-invocation: true
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/dist/brain-creator.mjs" *)
---

# Setup do cérebro do projeto

Você vai configurar onde o cérebro deste projeto fica e, em seguida, construí-lo.
Fale com o usuário em português, de forma breve.

Neste documento, `BC` é o comando abaixo, executado na raiz do projeto. Ele sempre responde em JSON:

```bash
node "${CLAUDE_PLUGIN_ROOT}/dist/brain-creator.mjs" <comando> [opções]
```

**Regra principal: nada é criado, clonado ou alterado antes de o usuário escolher uma opção e autorizar.**
O passo 1 só lê.

## 1. Verificar a situação

Rode `BC status` e siga pelo campo `situacao`:

| situacao | O que fazer |
|---|---|
| `nao_configurado` | Passo 2 (escolher a opção). |
| `ausente` | O projeto já aponta para um cérebro (`.cerebro.json`), mas ele não está nesta máquina. Vá ao passo 3B e use o `remoto` informado, sem perguntar qual repositório. |
| `nao_inicializado` | O diretório existe sem estrutura. Pergunte se pode inicializá-lo e, se sim, rode `BC init --projeto "<nome>"`. Depois, passo 4. |
| `vazio` ou `em_construcao` | Já configurado. Informe onde está (`cerebro`, `modo`, `remoto`) e o resumo (`mensagem`) e vá ao passo 4. Se o usuário disser que quer outra configuração, volte ao passo 2. |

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
Não siga para o passo 4.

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
   BC configurar --modo github --caminho cerebro --remoto <dono>/<nome>
   BC init --projeto "<projeto>"
   git -C cerebro add -A && git -C cerebro commit -m "Estrutura inicial do cérebro" && git -C cerebro push -u origin HEAD
   ```
   Use `--public` só se o usuário pediu. Se `cerebro/` já existir no projeto, combine outro caminho e use-o em
   `--caminho`.

### 3B. Conectar a um cérebro existente

1. Pergunte qual é o cérebro, a menos que `BC status` já tenha informado o `remoto`:
   um repositório do GitHub (`dono/nome` ou URL) ou um diretório local.
2. **GitHub:** peça autorização para clonar em `cerebro/` e rode:
   ```bash
   gh repo clone <dono>/<nome> cerebro     # ou: git clone <url> cerebro
   BC configurar --modo github --caminho cerebro --remoto <dono>/<nome>
   ```
   **Diretório local:** `BC configurar --modo local --caminho <diretório>`.
3. Rode `BC status`. Se vier `nao_inicializado`, o repositório não é um cérebro: pergunte se deve inicializá-lo
   (`BC init --projeto "<projeto>"`) ou cancelar. Se for cancelar, desfaça só o que esta skill criou e encerre.
4. Se vier `em_construcao`, mostre o resumo e pergunte se o usuário quer continuar a construção agora (passo 4)
   ou apenas usar o cérebro como está. No segundo caso, encerre com o passo 5.

### 3C. Localmente, neste repositório

1. Confirme o caminho (padrão `cerebro/`) e peça autorização para criar o diretório.
2. Rode:
   ```bash
   BC configurar --modo local --caminho cerebro
   BC init --projeto "<projeto>"
   ```

Depois de qualquer opção, avise que o arquivo `.cerebro.json` foi criado na raiz do projeto e que vale versioná-lo:
é com ele que outras pessoas da equipe se conectam ao mesmo cérebro rodando esta skill.
Não faça commit no repositório do projeto: o usuário decide quando.

## 4. Construir o cérebro

1. Confira se as ferramentas do servidor MCP `brain` deste plugin estão disponíveis (ex.: `status_cerebro`).
   Se não estiverem, peça ao usuário para rodar `/mcp` (ou `/reload-plugins`) e tente de novo. Se continuarem
   indisponíveis, encerre explicando que o setup está pronto e que basta chamar esta skill novamente.
2. Leia o método em `${CLAUDE_SKILL_DIR}/metodo.md` e siga-o a partir da Fase 0.
3. Foco desta sessão, se o usuário informou: `$ARGUMENTS`. Com foco, comece por essa área e mapeie os demais
   contextos só o suficiente para delimitá-la.

O usuário pode parar a qualquer momento: rascunhos já são um resultado válido.

## 5. Encerrar

Termine com um resumo curto:
- onde está o cérebro (caminho e, se houver, o repositório no GitHub);
- o que foi criado ou alterado nesta sessão;
- pendências: perguntas abertas, rascunhos e commits ou pushes que o usuário preferiu não fazer.
