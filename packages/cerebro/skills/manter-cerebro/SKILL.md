---
name: manter-cerebro
description: Mantém o "cérebro" do projeto (fonte da verdade sobre domínio e regras de negócio). Incorpora feedback e conhecimento novo, revisa rascunhos com o usuário, detecta documentos desatualizados em relação ao código e responde perguntas sobre o negócio. Use quando o usuário quiser corrigir, atualizar, revisar ou consultar o cérebro.
argument-hint: "[o que mudar ou verificar, ex.: 'o prazo de cancelamento agora é 7 dias']"
---

# Manutenção do cérebro

Fale com o usuário em português, de forma breve.

1. Confira se as ferramentas MCP do servidor `cerebro` deste plugin estão disponíveis (ex.: `status_cerebro`).
   Se não estiverem, peça ao usuário para rodar `/mcp` (ou `/reload-plugins`) e tente de novo.
2. Se `status_cerebro` indicar:
   - `nao_configurado`: pergunte se o usuário quer **conectar** este projeto a um cérebro existente.
     - Cérebro no GitHub: peça autorização e clone (`gh repo clone <dono>/<nome> cerebro`), depois
       `conectar_cerebro` com modo `github`.
     - Diretório local: `conectar_cerebro` com modo `local` e o caminho.
     - Para **criar** um cérebro novo a partir do código, indique o plugin `brain-creator`
       (`/brain-creator:criar-cerebro`). Esta skill não cria cérebros.
     - Se o usuário não quiser conectar, encerre.
   - `ausente`: o projeto já aponta para um cérebro no GitHub (`remoto`) que não está nesta máquina. Peça
     autorização para cloná-lo no `cerebro` indicado e siga.
3. Leia o método em `${CLAUDE_SKILL_DIR}/manutencao.md` e siga-o.
4. Pedido do usuário nesta chamada, se houver: `$ARGUMENTS`.
