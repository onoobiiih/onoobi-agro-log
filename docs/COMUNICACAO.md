# Comunicação entre jogadores: chat e rádio PX

O chat e o rádio são do **app**, não do jogo: quem está em servidores diferentes do ETS2 (ou nem está jogando) conversa normalmente.

## Chat

| Canal | Quem participa |
|---|---|
| Geral | todos |
| Estrada `UF` | todos (aparece para quem tem empresa naquele estado) |
| Empresa | membros da organização |
| Carga `CG-…` | motorista, contratante, transportadora, origem e destino da carga |
| Conversa privada | as duas pessoas (toque no nome de alguém numa mensagem) |

Mensagens chegam em tempo real pelo WebSocket, com contador de não lidas. Até 1.000 caracteres; limite de mensagens por minuto (`comunicacao.mensagens_por_minuto`).

**Moderação**: denunciar mensagem (os administradores são notificados), bloquear pessoa (some do seu chat e do histórico do rádio; a pessoa não consegue mais mandar mensagem privada para você), apagar a própria mensagem; o administrador apaga qualquer mensagem e silencia contas (**Administração → Moderação**). Filtro de palavras configurável (`comunicacao.palavras_bloqueadas`).

## Rádio PX

- 40 canais; o administrador pode dar nome a eles (`comunicacao.canais_radio`).
- **Aperte e segure para falar** (até `duracao_max_radio_s`, padrão 20 s). Ao soltar, a transmissão vai para todos que estão **sintonizados no mesmo canal naquele momento**.
- Quem recebe ouve com **efeito de rádio** (chiado de abertura, faixa de voz estreita, leve saturação e “roger beep”). O rádio continua ligado em qualquer tela, inclusive no GPS.
- Funciona como os apps de “walkie-talkie”: grava, envia e toca em seguida (não é áudio contínuo ao vivo). Para conversa simultânea de baixa latência seria preciso WebRTC — ver ROADMAP.
- As transmissões ficam guardadas por `retencao_radio_h` (24 h) para quem quiser ouvir de novo, e depois são apagadas.
- Apelido de rádio (ex.: “Batista 163”) em **Comunicação → Rádio PX**.

### Permissões e privacidade

- O navegador pede permissão de **microfone** na primeira transmissão. Sem permissão, dá para ouvir mas não falar.
- No iPhone o áudio é gravado em AAC (`audio/mp4`) e no Android/Chrome em Opus (`audio/webm`); o servidor aceita os dois.
- O áudio fica no seu servidor (tabela `radio_transmissions`), limitado a 400 KB por transmissão e a `transmissoes_por_minuto` por pessoa.
- Na demonstração publicada não há servidor: o rádio toca transmissões de exemplo com **voz sintetizada** e o microfone pode não estar disponível dentro do visualizador.
