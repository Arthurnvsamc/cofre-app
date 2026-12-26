# Cofre: notas com sincronização grátis

É um app de notas em Markdown, compatível com o Obsidian. Abre no navegador do computador, do notebook e do celular, funciona sem internet e sincroniza tudo por um repositório **privado** do GitHub, que é gratuito.

## O que ele faz

- Editor Markdown com barra de formatação, nos modos **Editar**, **Dividido** e **Leitura**
- **Checklists** que você marca com um toque no modo leitura. O Enter continua a lista e o Ctrl+Enter marca a tarefa
- **Tabelas/planilhas** com editor em grade e fórmulas (`=SOMA(D1:D5)`, `=B1*C1`, `=MEDIA()`, `=MIN()`, `=MAX()`, `=CONT()`, `=ARRED()`, `=SE()`)
- **Imagens**: dá para colar (Ctrl+V), arrastar ou usar a câmera do celular. Fotos grandes são reduzidas automaticamente
- **Anexos** de qualquer tipo (PDF, .txt, .json, planilhas…) pelo botão 📎 ou arrastando. Aparecem na nota como um cartão com nome e tamanho; ao tocar, abrem no app, com botões Abrir, Baixar e Voltar para a nota. Limite de 45 MB por arquivo
- **Largura e alinhamento** (menu ⋯ ou botão na barra): texto com margens ou ocupando a tela toda; alinhado à esquerda, ao centro, à direita ou justificado. Cada aparelho guarda a sua escolha
- Links `[[Nota]]`, imagens `![[foto.png]]`, notas embutidas `![[Outra nota]]`, `#tags`, `==destaque==`, callouts `> [!tip]` e seção "Mencionado em" (backlinks)
- Pastas, busca no conteúdo, busca por `#tag`, **Ctrl+O** para abrir ou criar notas rapidamente, nota do dia
- Ao renomear uma nota, os links para ela são atualizados
- **Arquivar** notas e pastas (botão direito / segurar o dedo, ou menu ⋯) quando não quiser apagar: elas vão para a pasta `Arquivo/`, que fica no fim da barra lateral, recolhida, e não aparecem no relógio. **Desarquivar** devolve para a pasta de origem
- Botões de **desfazer/refazer** na barra (úteis no celular, que não tem Ctrl+Z). Cada nota guarda o próprio histórico enquanto o app está aberto, e o que chega pela sincronização não entra no desfazer
- Botões de **recuo** para a direita e para a esquerda (como Tab e Shift+Tab). Em listas e checklists criam subitens; em texto comum, o texto fica só recuado e não vira bloco de código (código é com ```)
- **Barra de ferramentas personalizável** (botão no fim da barra ou ⚙ → Personalizar barra): arraste para mudar a ordem e desligue o que não usa. Cada aparelho guarda a sua
- Funciona offline: as alterações ficam salvas no aparelho e sobem quando a internet volta
- Tela de carregamento ao abrir: mostra o progresso enquanto baixa as notas (num aparelho novo espera baixar tudo; nos outros, espera alguns segundos e continua sincronizando por trás)
- Conflitos não apagam nada. Se o mesmo arquivo for editado em dois aparelhos sem internet, a sua versão é salva como "(conflito …)"

Os arquivos ficam no mesmo formato do Obsidian (`.md` + pasta `attachments/`). Se um dia quiser, abra o mesmo repositório no Obsidian com o plugin gratuito **Obsidian Git**.

---

## Configuração (uma vez, ~10 minutos)

### 1. Criar o repositório das notas (privado)
1. Crie uma conta em https://github.com, se ainda não tiver.
2. Clique em **New repository**.
3. Nome: `minhas-notas`. Marque **Private**. Pode marcar "Add a README".
4. **Create repository**.

### 2. Criar o token de acesso
1. Vá em https://github.com/settings/personal-access-tokens/new (Fine-grained token).
2. Nome: `Cofre`. Escolha a validade que preferir, de até 1 ano.
3. Em **Repository access**, selecione **Only select repositories** → `minhas-notas`.
4. Em **Permissions → Repository permissions → Contents**, escolha **Read and write**.
5. **Generate token** e copie o código (`github_pat_…`).

> O token só dá acesso a esse repositório. Não compartilhe o código com ninguém.

### 3. Colocar o app no ar (para abrir no celular)
O caminho mais simples e gratuito é o GitHub Pages:
1. Crie **outro** repositório, **público**, por exemplo `cofre-app`. Ele vai conter só o programa, sem nenhuma nota.
2. Em **Add file → Upload files**, envie todos os arquivos desta pasta (`index.html`, `sw.js`, `manifest.webmanifest`, `icon.svg`, `icon-192.png`, `icon-512.png`).
3. Em **Settings → Pages**, escolha *Deploy from a branch*, depois `main`, depois `/ (root)` e **Save**.
4. Em 1 ou 2 minutos o app estará em `https://SEU-USUARIO.github.io/cofre-app/`.

(Outras opções gratuitas: arrastar a pasta em https://app.netlify.com/drop ou usar o Cloudflare Pages.)

### 4. Em cada aparelho (PC, notebook, celular)
1. Abra o endereço do app.
2. Clique no ⚙ (Configurações) e preencha seu usuário do GitHub, o repositório `minhas-notas`, a branch `main`, o token e um nome para o aparelho.
3. **Testar conexão**: deve aparecer "✓ Conectado (repositório privado)".
4. **Salvar**. A primeira sincronização começa na hora.
5. No celular, use o menu do navegador → **Adicionar à tela inicial** (Android/Chrome) ou **Compartilhar → Adicionar à Tela de Início** (iPhone/Safari). O app passa a abrir como um aplicativo.

Tem um cofre do Obsidian? Use **⚙ → Importar pasta** para trazer as notas.

## Como a sincronização funciona
- Ela acontece sozinha: ~12 s depois de você parar de editar, ao abrir o app, ao voltar para ele e a cada 3 minutos.
- O botão no rodapé do painel mostra o estado e força uma sincronização. O **Ctrl+S** faz o mesmo.
- Cada sincronização vira um *commit* no GitHub, então você tem **histórico completo** de todas as versões e pode recuperar qualquer coisa apagada.

## Relógio (Amazfit T-Rex 3)
O mini-app do relógio está na pasta [`relogio/`](relogio/). Ele mostra as notas e checklists, deixa marcar tarefas e anotar no pulso, e sincroniza pelo app Zepp direto com o GitHub. A instalação está no [`relogio/LEIA-ME.md`](relogio/LEIA-ME.md).
