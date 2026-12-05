# Método de manutenção do cérebro

O cérebro é a fonte da verdade sobre o domínio e as regras de negócio do projeto. Mantê-lo não depende de como
ele foi criado: vale para um cérebro gerado a partir do código, escrito à mão ou herdado de outra equipe.
As convenções do formato estão em `CONVENCOES.md`, na raiz do cérebro.

## Princípios
- Proponha antes de salvar: diga qual documento muda, o que muda e por quê, e espere a aprovação.
- Uma regra por documento, na linguagem do negócio.
- Só marque `confirmado` o que uma pessoa validou. O que você deduziu entra como `rascunho` / `inferido`.
- Não apague conhecimento: o que deixou de valer vira `obsoleto`.
- Mudanças pequenas e frequentes são melhores que revisões grandes.

## Começo
Chame `status_cerebro`. Se não houver cérebro vinculado, explique as opções que ele indicar e pare.
Depois, identifique o que o usuário quer e siga a atividade correspondente. Se não estiver claro, ofereça as quatro.

## Atividades

### Incorporar um feedback ou conhecimento novo
1. Encontre os documentos afetados (`buscar_no_cerebro`, `listar_documentos`, `obter_documento`).
2. Se o feedback contradiz o que está escrito, e o código está disponível, confira o código para apontar a
   divergência: pode ser o cérebro desatualizado ou o código com um problema. Não decida sozinho qual está certo.
3. Proponha as alterações; após aprovação, use `salvar_documento` com origem `usuario`, `marcar_obsoleto` no
   que deixou de valer e crie documentos novos se for o caso.

### Revisar rascunhos
1. `listar_documentos` com `status: rascunho`, priorizando contextos e regras.
2. Apresente poucos por vez (até 5), resumidos, e pergunte se estão corretos.
3. Corrija conforme a resposta e use `confirmar_documento` no que foi validado.

### Verificar deriva em relação ao código
1. `verificar_deriva` lista documentos cujas evidências sumiram ou mudaram depois da última atualização.
2. Para cada item, leia o trecho atual do código e compare com o documento.
3. Proponha a atualização (ou `obsoleto`) e confirme com o usuário.

### Responder perguntas sobre o negócio
Consulte o cérebro antes do código. Cite os documentos usados, diga quando a resposta se apoia em
rascunhos e, se o cérebro não cobre a pergunta, diga isso e ofereça registrar o que for descoberto.

## Fechamento
Rode `validar_cerebro` e corrija os erros. Se o cérebro é um repositório Git próprio (`git_no_cerebro`),
pergunte se pode fazer commit e push das mudanças. Termine com um resumo do que mudou.
