# Cofre no relógio (Amazfit T-Rex 3) — versão 2.4

Esta versão foi feita a partir do app que você já usava, o **Obsidian Notes 0.5.2**. Ela mantém as mesmas telas, o teclado, os botões físicos, o salvamento automático e a fila offline. A diferença é que não precisa mais do **Obsidian Bridge**: o app Zepp no celular fala direto com o repositório `minhas-notas` no GitHub, o mesmo usado pelo Cofre no navegador.

```
Relógio ⇄ Bluetooth ⇄ app Zepp (serviço do Cofre) ⇄ internet ⇄ GitHub (minhas-notas)
```

## O que dá para fazer no relógio

**Tela inicial**
- **Nova nota**: pede o nome e, em seguida, o texto inicial. Se cancelar o texto, a nota é criada vazia.
- **Expandir/Recolher todas as pastas** logo abaixo.
- **★ Favoritos** no topo, depois as notas soltas e então as **pastas, recolhidas por padrão**. Toque numa pasta para abrir ou fechar. As subpastas aparecem recuadas, e o relógio lembra quais pastas você deixou abertas.
- **Cores**: notas e pastas aparecem com fundo e barra na cor escolhida no app web. Notas de uma pasta colorida herdam a cor.
- **Ordem**: igual à escolhida no app web. Na Personalizada, a ordem é a que você arrastou lá. Também há A–Z e "Mais recentes", que usa as notas abertas por último no relógio. Dentro de uma pasta aberta, as notas aparecem antes das subpastas.
- Cada nota mostra quantas tarefas estão feitas (`✓ 3/5`) ou "Texto", e cada pasta mostra quantas notas tem.
- **Atualizar** no fim da lista.

**Dentro da nota**
- **Marcar e desmarcar** tarefas com um toque. O app salva sozinho cerca de 1,5 s depois.
- **Nova tarefa** e **Anotar texto** usam o teclado do relógio e acrescentam no fim da nota.
- **Editar nota inteira** abre o texto todo no teclado. Funciona para notas curtas; o teclado do relógio é limitado.
- **Ocultar/mostrar concluídas**: checklists com 15 tarefas ou mais já abrem só com as pendentes.
- **Favoritar / Remover dos favoritos.**
- **Apagar nota**: a nota vai para a pasta `.trash` do repositório, a mesma lixeira do Obsidian. Ela some da lista, mas dá para recuperar.
- O texto aparece limpo: sem `**`, `[[ ]]`, códigos de cor ou frontmatter. Tabelas aparecem como `A · B`.

**Sem conexão**
- As notas já baixadas abrem normalmente.
- Marcações e textos ficam numa fila no relógio e são enviados quando o celular reconectar.
- Se a mesma nota foi alterada em outro aparelho, o relógio reaplica as suas marcações por cima da versão nova, sem apagar o que foi escrito lá.
- Criar, apagar e favoritar precisam de conexão.

**Notas arquivadas (2.3)**
- As notas arquivadas (pasta `Arquivo/`, a mesma do app web) ficam numa seção **Arquivo** no fim da lista, recolhida. Toque para abrir.
- Segurar SELECT numa nota → **ARQUIVAR** (ou **DESARQUIVAR**, se ela já estiver no Arquivo). Precisa de conexão com o celular.
- Notas arquivadas saem dos favoritos da lista (voltam ao desarquivar).

**Estabilidade (2.4)**
- Abrir ou recolher pasta troca os dados da lista na tela, sem destruir e recriar a lista.
- Toques e teclas mudam de tela depois do evento, nunca de dentro dele. Ao fechar o app, temporizadores e respostas atrasadas são descartados.
- Notas longas mostram 150 linhas por vez, com **Mostrar mais** no fim.

## Botões físicos

| Tela   | SELECT        | Segurar SELECT                | Botão de atalho | VOLTAR          |
|--------|---------------|-------------------------------|-----------------|-----------------|
| Início | abrir / ação  | opções da nota (favoritar, arquivar, apagar) | nova nota  | sair            |
| Nota   | marcar / ação | nova tarefa                   | nova tarefa     | voltar (salva)  |

## Instalar / atualizar

Na pasta `relogio` (dentro do repositório `cofre-app`):

```bash
zeus preview
```

Escolha **Amazfit T-Rex 3** e escaneie o QR code no app Zepp (Perfil → Modo desenvolvedor → Escanear). O app instala por cima da versão anterior do Cofre e mantém as configurações.

## Configurações (app Zepp → Perfil → T-Rex 3 → Apps → Cofre)

- Usuário do GitHub, Repositório, Branch e Token: os mesmos do Cofre no navegador.
- **Pasta para notas criadas no relógio** (opcional), por exemplo `Relógio`. Vazio = raiz.
- **Cor de destaque no relógio**: "Igual ao app web" (padrão) ou uma das 9 cores. Ela aparece nos botões, na caixinha marcada e nos títulos.

## Desempenho (2.1)

- Cada nota baixada fica no próprio arquivo, em vez de tudo num único armazenamento que era regravado a cada pequena mudança.
- Em segundo plano, o app só baixa as favoritas, as notas com checklist e as que você já abriu, e só quando mudaram. As demais baixam ao abrir.
- A lista é refeita no máximo uma vez por minuto ao voltar ao app ou reconectar, a não ser que haja algo pendente para enviar.
- Com as pastas recolhidas, a lista inicial fica curta.
- Na primeira abertura, os dados da versão 2.0 são migrados sozinhos.

> Não atualize o `@zeppos/zml`: ele está fixado na versão 0.0.27 porque as mais novas não compilam para o T-Rex 3.

## Estrutura

| Arquivo | Onde roda | O que faz |
| --- | --- | --- |
| `page/home/index.page.js` | relógio | todas as telas (baseado no Obsidian Notes 0.5.2) |
| `assets/trex3/ui/` | relógio | fundos por cor, caixinhas e ícones |
| `app-side/cofre.js` | celular | conversa com o GitHub: listar, abrir, salvar, criar, apagar, favoritar, cor de destaque |
| `app-side/index.js` | celular | liga o relógio ao `cofre.js` |
| `setting/index.js` | celular | tela de configurações no app Zepp |
