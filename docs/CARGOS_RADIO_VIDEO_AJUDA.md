# v0.3 — Cargos, rádio PX novo, documentos de todos, vídeo-anúncio, tutorial e ajuda

## Cargos e painéis

O administrador dá um cargo a cada pessoa em **Administração → Usuários** (coluna *Cargo*). Cada cargo
tem um **painel**: a tela que a pessoa vê ao entrar no app e as áreas que ela pode abrir.

| Cargo padrão | Nível | Painel ao entrar | Pode ver |
|---|---|---|---|
| 🚚 Motorista | 1 | Painel geral / do motorista | fretes, pátio, GPS, documentos próprios, chat e rádio |
| ⭐ Motorista Sênior | 2 | igual ao motorista | igual ao motorista, com a insígnia de sênior |
| 🏗️ Operador de Pátio | 3 | Painel do pátio | filas de carga e descarga de **todas** as unidades |
| 📋 Despachante de Fretes | 4 | Painel de despacho | todas as cargas em andamento, fretes abertos e pátio |
| 🛡️ Moderador | 5 | Painel de moderação | denúncias do chat, apagar mensagens, silenciar (não silencia administrador) |
| 💼 Gerente | 7 | Painel de gerência | equipe, **documentos de todos**, cargas, pátio e moderação |
| 👑 Administrador | 10 | Administração | tudo |

- Em **Administração → Cargos** dá para renomear os cargos, mudar nível, cor e insígnia e **criar cargos
  novos** escolhendo qual painel eles abrem. Excluir um cargo criado faz quem o tinha voltar a Motorista.
  O cargo Administrador e o Motorista não mudam de painel; ninguém tira o próprio cargo de administrador e
  o sistema nunca fica sem nenhum administrador.
- **Aviso na tela:** ao trocar o cargo, a pessoa recebe na hora, em tela cheia, *“Parabéns! Você foi
  promovido(a) a …”* com confete e voz. Se o app estiver fechado, o aviso aparece quando ela abrir. Se o
  novo cargo tiver nível **menor**, a mensagem é neutra (*“Seu cargo agora é …”*).
- As permissões são conferidas **no servidor** (não só escondidas na tela).

## Rádio PX novo

- Visual de rádio PX: visor âmbar com canal, medidor S, indicadores TX/RX/AM, botões giratórios de
  **VOLUME** e **CANAL** (toque do lado esquerdo diminui e do direito aumenta, ou gire arrastando),
  **POWER**, atalhos CH ▲▼, CH 9 e CH 19, LEDs de transmissão/recepção, alto-falante e o **microfone de
  mão** com o botão PTT: aperte e segure para falar, solte para enviar.
- **Meu bipe** (roger beep, toca quando a pessoa solta o microfone, para todos no canal):
  - 8 bipes prontos (Clássico, Duplo, Subida, Descida, Grave, Trinado, Morse “K”, Chirp) ou *Sem bipe*;
  - **arquivo do celular** (mp3, m4a, wav, ogg…): o app mostra a forma de onda, você escolhe o trecho e ele
    guarda até **3 segundos** (ajustável em *Parâmetros → comunicacao → bipe_max_s*) em WAV leve;
  - **link da internet**: cole o link direto do áudio; o servidor baixa com proteções (só https, nada da
    rede interna, até 2 MB, redirecionamentos conferidos) e o app corta igual ao arquivo.
  Use só áudios que você tem direito de usar.

## Documentos de todos para a administração

**Administração → Documentos** (e a aba *Documentos* do painel de gerência) lista **todos** os documentos
virtuais separados **por nome da pessoa** e, dentro de cada pessoa, **por data** (hoje, ontem, dia da
semana), com busca por nome/carga/número, filtro por tipo e período, e o total emitido hoje. A lista
se atualiza sozinha quando um documento novo é emitido. Os documentos continuam sendo simulações, sem
valor fiscal.

## Vídeo-anúncio

**Administração → Vídeo-anúncio**: cole um link do **YouTube** (watch, youtu.be, shorts, live) ou o
link do **arquivo** de vídeo do **Discord** (`cdn.discordapp.com/attachments/…`), ou um link direto
`.mp4/.webm`. O vídeo abre por cima da tela de todos que estiverem com o app aberto e de quem abrir
depois, enquanto estiver ativo (1 h a 7 dias, ou até encerrar). Cada pessoa vê uma vez.

- Som: os navegadores de celular só liberam som depois que a pessoa tocou na tela. Se ela ainda não
  tocou, aparece **“Toque para assistir com som”**; num vídeo direto que começou mudo, aparece **“Ativar
  som”**. No YouTube pelo iPhone pode ser preciso tocar no ▶ do player.
- O botão de fechar libera depois de alguns segundos (0 a 60, escolha do administrador).
- O painel mostra quantas pessoas viram e fecharam; *Encerrar* fecha o vídeo na tela de todos na hora.
- O link de **mensagem** do Discord (`discord.com/channels/…`) não é um vídeo: o app explica como copiar o
  link do arquivo. Links de arquivo do Discord **expiram** depois de um tempo — o painel mostra a validade
  quando o link informa. Para anúncios longos, prefira YouTube (pode ser *não listado*).

## Tutorial, “Como usar”, Ajuda IA e contato

- **Tutorial** na primeira vez que a pessoa entra, com passos do jeito do cargo dela e o botão **Pular
  tutorial**. Dá para rever em **Como usar e ajuda → Ver o tutorial de novo**.
- **Como usar e ajuda** (ícone **?** no topo e item no menu): guia com perguntas e respostas por assunto,
  **Ajuda IA** e os botões de **WhatsApp** e **Instagram**.
- **Ajuda IA:** sem chave de IA no servidor, responde procurando no guia do app (resposta marcada como
  *do guia*). Com `ANTHROPIC_API_KEY` e *Parâmetros → assistente → provedor = "anthropic"*, uma IA responde
  usando o guia como base (marcada como *da IA, pode errar*); se não souber, indica o suporte.
- **Contato:** WhatsApp e Instagram aparecem também na tela de entrada (para quem não consegue entrar).
  Para trocar: **Administração → Contato e ajuda**. O número precisa do código do país (ex.: `+1 352…` nos
  EUA ou `+55 35…` no Brasil).

## O que foi testado

- 11 testes automáticos novos (`server/test/v03.test.ts`): permissões por cargo, aviso em tempo real,
  sincronização cargo ↔ administrador, cargos personalizados, moderação, documentos de todos, bipes (WAV
  válido, tamanho e duração, bloqueio da rede interna, páginas e arquivos grandes), vídeo-anúncio
  (YouTube, Discord, substituição, encerrar, contagem) e Ajuda IA pelo guia.
- Telas conferidas num celular simulado (390×844): tutorial, rádio, transmissão, promoção, painéis de
  pátio, despacho, moderação e gerência, documentos, cargos, vídeo-anúncio, ajuda e bipe por arquivo.
- **Não testado aqui:** reprodução real do YouTube e de links do Discord (sem internet neste ambiente),
  bipe por link de sites reais e a Ajuda IA com a chave da Anthropic.
