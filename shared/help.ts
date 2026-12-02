// Guia "Como usar" do app: as mesmas respostas aparecem na página de ajuda e alimentam a "Ajuda IA"
// (sem chave de IA no servidor, a ajuda responde procurando aqui; com a chave, a IA usa este guia como base).
export interface HelpEntry { id: string; topic: string; q: string; a: string; k: string[]; admin?: boolean }

export const HELP_TOPICS = ['Começando', 'Fretes e pátio', 'GPS e viagem', 'Fazenda (produtor rural)', 'Documentos', 'Rádio PX e chat', 'Conta e saldo', 'Cargos e avisos', 'Novidades, patrocinadores e Broadcast', 'Administração'];

export const HELP: HelpEntry[] = [
  { id: 'cadastro', topic: 'Começando', q: 'Como faço meu cadastro?',
    a: 'Na tela de entrada, toque em "Sou motorista e quero me cadastrar", informe nome, e-mail e uma senha (mínimo 8 caracteres). Você já entra com um saldo inicial em ONC e um caminhão virtual cedido para puxar fretes. Cooperativas, fazendas e transportadoras são cadastradas pelo administrador.',
    k: ['cadastro', 'cadastrar', 'criar conta', 'registrar', 'entrar', 'conta nova'] },
  { id: 'senha', topic: 'Começando', q: 'Esqueci minha senha. E agora?',
    a: 'Fale com o administrador pelo WhatsApp ou Instagram (em Como usar e ajuda, ou na tela de entrada). Ele define uma senha nova para você. Depois de entrar, troque em Minha conta → Trocar senha.',
    k: ['senha', 'esqueci', 'recuperar', 'trocar senha', 'login', 'nao consigo entrar'] },
  { id: 'instalar', topic: 'Começando', q: 'Como instalo o app no celular?',
    a: 'Android (Chrome): menu ⋮ → "Instalar app" ou "Adicionar à tela inicial". iPhone (Safari): botão Compartilhar → "Adicionar à Tela de Início". O ícone do ONOOBI aparece junto dos outros apps.',
    k: ['instalar', 'celular', 'tela inicial', 'icone', 'app', 'iphone', 'android'] },
  { id: 'tutorial', topic: 'Começando', q: 'Como vejo o tutorial de novo?',
    a: 'Abra o menu (☰) → Como usar e ajuda → "Ver o tutorial de novo". Você pode pular o tutorial a qualquer momento.',
    k: ['tutorial', 'passo a passo', 'como usar', 'ajuda', 'rever'] },
  { id: 'demora', topic: 'Começando', q: 'Por que o site demora para abrir às vezes?',
    a: 'No plano gratuito do servidor, o site "dorme" depois de 15 minutos sem ninguém usando e leva cerca de 1 minuto para acordar no próximo acesso. Depois disso fica rápido. No plano pago ele não dorme.',
    k: ['demora', 'lento', 'carregando', 'nao abre', 'dormindo', 'travado'] },

  { id: 'frete', topic: 'Fretes e pátio', q: 'Como pego um frete?',
    a: 'Abra a Central de fretes (botão "Central" na barra de baixo ou no menu). Toque num frete disponível e em Reservar. Ele precisa servir para a sua carreta (graneleira, tanque, baú…). Depois acompanhe tudo no Painel do motorista.',
    k: ['frete', 'carga', 'pegar', 'reservar', 'aceitar', 'trabalho', 'central'] },
  { id: 'frete_erro', topic: 'Fretes e pátio', q: 'Por que não consigo reservar um frete?',
    a: 'Os motivos mais comuns: a carreta do seu caminhão não serve para aquele produto (ex.: diesel exige tanque, sementes exigem baú), o frete é exclusivo de uma transportadora, ou seu caminhão já está em outra viagem. A mensagem em vermelho explica o motivo.',
    k: ['nao consigo', 'reservar', 'erro', 'carreta', 'incompativel', 'exclusivo'] },
  { id: 'fila', topic: 'Fretes e pátio', q: 'Como funciona a fila de carregamento e descarga?',
    a: 'Com o frete reservado, no Painel do motorista toque em "Cheguei na origem — entrar na fila". A voz avisa "seu caminhão está na fila pra carregar". Cada caminhão leva de 2 a 3 minutos na bica: se alguém está carregando, você espera a vez. Na sua vez você ouve "você vai carregar agora" e, no fim, "você já está carregado, sua nota fiscal já está na mão, boa viagem". No destino, a descarga funciona do mesmo jeito.',
    k: ['fila', 'patio', 'carregar', 'carregamento', 'descarga', 'descarregar', 'espera', 'bica', 'moega'] },

  { id: 'gps', topic: 'GPS e viagem', q: 'Como uso o GPS?',
    a: 'Toque em GPS (barra de baixo ou menu). Com a carga carregada, toque em "Iniciar viagem". A voz avisa onde virar. Para abastecer ou ir à oficina, toque em Posto ou Oficina e escolha um: o GPS muda para lá e depois volta sozinho para a rota normal. O mapa é uma malha simplificada do app.',
    k: ['gps', 'rota', 'mapa', 'viagem', 'posto', 'oficina', 'abastecer', 'desvio', 'virar'] },
  { id: 'voz', topic: 'GPS e viagem', q: 'O app não fala / não tem som.',
    a: 'O celular só libera som depois de um toque: toque em qualquer lugar da tela. Confira o volume, o botão de voz (alto-falante) e, no iPhone, tire do modo silencioso. As falas também aparecem escritas na tela.',
    k: ['som', 'voz', 'nao fala', 'audio', 'mudo', 'volume', 'silencioso'] },
  { id: 'telemetria', topic: 'GPS e viagem', q: 'Como ligo o app ao Euro Truck Simulator 2?',
    a: 'No computador do jogo, instale o plugin de telemetria e rode o ONOOBI CONNECT com o endereço do site (peça o pacote ao administrador). Ele envia o aceite e a entrega da carga e a quilometragem. Sem o jogo ligado, a viagem é feita pelo GPS do app e fica marcada como simulada.',
    k: ['ets2', 'euro truck', 'jogo', 'telemetria', 'connect', 'plugin', 'pc'] },

  { id: 'fazenda_criar', topic: 'Fazenda (produtor rural)', q: 'Como crio a minha fazenda?',
    a: 'Com o cargo de Produtor Rural, abra o seu painel (botão Painel) e toque em "Criar minha fazenda": escolha o nome e a cidade. A fazenda já vem com uma área cedida com o Talhão 1, um silo, depósito de insumos, tanque de diesel, pátio de máquinas, capital inicial em ONC e os documentos da fazenda. Se você não tem o cargo, peça ao administrador.',
    k: ['criar fazenda', 'minha fazenda', 'fazenda', 'produtor', 'produtor rural', 'comecar a plantar'] },
  { id: 'terras', topic: 'Fazenda (produtor rural)', q: 'Como compro terras?',
    a: 'Menu → Compra de terras (ou "Comprar terras" no painel do produtor). Escolha uma área e toque em Comprar: o valor sai do saldo da fazenda. A compra cria uma propriedade nova com o primeiro talhão e os documentos da terra (matrícula, CAR, CCIR e ITR virtuais). Sempre há terras à venda em várias regiões.',
    k: ['terra', 'terras', 'comprar terra', 'area', 'hectare', 'propriedade', 'sitio'] },
  { id: 'silo_construir', topic: 'Fazenda (produtor rural)', q: 'Como construo um silo?',
    a: 'No painel do produtor, toque em "Construir silo", escolha a capacidade em toneladas (e se quer secador) e confirme. O custo sai do saldo da fazenda e o silo fica pronto na hora, com alvará, licença e vistoria virtuais. Em Silos e armazéns você acompanha ocupação, umidade, secagem e aeração.',
    k: ['silo', 'construir silo', 'armazem', 'armazenar', 'secador', 'aeracao'] },
  { id: 'plantar', topic: 'Fazenda (produtor rural)', q: 'Como planto e colho?',
    a: 'Em Talhões e lavouras, toque no talhão e escolha a operação (preparar o solo, corrigir, plantar, tratar, colher). Cada operação precisa de máquina: trator e o implemento certo, ou a colheitadeira. A operação anda com o tempo do jogo; na colheita, os grãos vão para o silo da fazenda.',
    k: ['plantar', 'plantio', 'colher', 'colheita', 'talhao', 'lavoura', 'safra', 'semear'] },
  { id: 'maquinas', topic: 'Fazenda (produtor rural)', q: 'Onde consigo máquinas para a fazenda?',
    a: 'Na Concessionária: dá para comprar à vista, financiar pelo ONOOBI BANK ou alugar. As máquinas compradas aparecem na Garagem. As marcas do catálogo são fictícias.',
    k: ['maquina', 'trator', 'plantadeira', 'colheitadeira', 'concessionaria', 'garagem', 'alugar'] },
  { id: 'vender_safra', topic: 'Fazenda (produtor rural)', q: 'Como vendo a minha produção?',
    a: 'Menu → Compras e vendas → Vender produção: escolha o produto do seu silo, a quantidade e o comprador e toque em "Vender e solicitar frete". A venda gera um frete na Central para um motorista levar; você recebe quando a carga é entregue.',
    k: ['vender', 'venda', 'producao', 'safra', 'soja', 'milho', 'comprador'] },
  { id: 'docs_fazenda', topic: 'Fazenda (produtor rural)', q: 'Quais são os documentos da fazenda?',
    a: 'Matrícula do imóvel (na criação da fazenda e em cada terra comprada), CAR, CCIR e ITR de cada propriedade, inscrição estadual de produtor, alvará, licença de operação e vistoria de cada silo e depósito, e receituário agronômico quando você aplica defensivo. Ficam em Documentos e no painel do produtor. Todos são virtuais, sem valor fiscal.',
    k: ['documentos da fazenda', 'matricula', 'car', 'ccir', 'itr', 'inscricao estadual', 'licenca', 'alvara', 'receituario'] },
  { id: 'cena_fazenda', topic: 'Fazenda (produtor rural)', q: 'O que é a cena animada da fazenda?',
    a: 'Em Fazenda e talhões aparece a sua propriedade em 2,5D: talhões, sede, silos (com o nível de grãos), máquinas trabalhando nas linhas da operação, caminhões das cargas reais e o clima do momento (chuva, tempestade, neblina, seca, dia e noite). Tudo vem do servidor: se você fechar o app, a operação continua. Em celular mais fraco, escolha a qualidade "baixa" ou "parada" na própria cena. O botão "mapa de focos" mostra onde estão pragas, doenças e daninhas.',
    k: ['cena', 'animacao', 'mapa', '3d', 'isometrico', 'maquina', 'clima', 'qualidade', 'travando'] },
  { id: 'monitoramento', topic: 'Fazenda (produtor rural)', q: 'Como vejo pragas, doenças e daninhas dos talhões?',
    a: 'Menu → Monitoramento agronômico (ou o botão Monitoramento na fazenda). Cada talhão mostra os problemas com nome (ex.: ferrugem-asiática, lagarta-do-cartucho, buva), o nível de 0 a 100, a perda estimada, o mapa de focos e as recomendações do assistente com custo em ONC. O botão Iniciar já abre a operação certa no talhão. É uma simulação: não use como recomendação agronômica real.',
    k: ['praga', 'doenca', 'daninha', 'ferrugem', 'lagarta', 'buva', 'percevejo', 'monitoramento', 'agronomo', 'recomendacao', 'calagem'] },
  { id: 'imoveis', topic: 'Fazenda (produtor rural)', q: 'Como vendo, compro ou arrendo uma propriedade de outro jogador?',
    a: 'Para anunciar: Fazenda → Ficha (da propriedade) → Anunciar venda ou Oferecer para arrendar. Para comprar ou arrendar: menu → Terras e imóveis → aba Imóveis à venda e para arrendar. Na compra, o comprador paga 2% de corretagem e recebe a matrícula nova. No arrendamento, o 1º aluguel é pago na hora e os outros a cada período do jogo; se faltar saldo, o contrato é rescindido e a terra volta ao dono. A área cedida no início não pode ser vendida.',
    k: ['vender', 'vender terra', 'comprar terra', 'arrendar', 'arrendamento', 'aluguel', 'imovel', 'propriedade', 'matricula', 'corretagem'] },
  { id: 'vender_banco', topic: 'Fazenda (produtor rural)', q: 'Posso vender a terra para o banco?',
    a: 'Sim. Na ficha da propriedade, "Vender ao banco" paga na hora 80% do valor patrimonial (valor virtual calculado pela área, fertilidade e correção do solo). O ONOOBI BANK coloca a terra à venda pelo valor cheio e qualquer fazenda pode comprar.',
    k: ['banco', 'vender ao banco', 'liquidez', 'recompra', 'valor patrimonial'] },

  { id: 'nota', topic: 'Documentos', q: 'Como assino a nota fiscal?',
    a: 'Quando o caminhão termina de carregar, aparece o botão Assinar no Painel do motorista (e em Documentos). A assinatura é fictícia, com o nome do seu cadastro. Para escolher entre letra cursiva ou desenhar com o dedo, vá em Documentos → Minha assinatura. Os documentos são virtuais, do jogo, sem valor fiscal.',
    k: ['nota', 'nota fiscal', 'assinar', 'assinatura', 'nfe', 'danfe'] },
  { id: 'documentos', topic: 'Documentos', q: 'Onde ficam meus documentos?',
    a: 'Menu → Documentos. Lá ficam notas, CT-e, MDF-e, comprovantes, CNH e CRLV virtuais e outros, com data e código de verificação. Todos são simulações do jogo, sem valor fiscal ou jurídico.',
    k: ['documento', 'documentos', 'cte', 'mdfe', 'cnh', 'crlv', 'comprovante'] },

  { id: 'radio', topic: 'Rádio PX e chat', q: 'Como falo no rádio PX?',
    a: 'Menu → Chat e rádio PX → Rádio PX. Ligue no botão POWER, escolha o canal no botão CANAL (toque nas setas ou gire), depois aperte e segure o microfone para falar e solte para enviar (até 20 segundos). Permita o uso do microfone quando o celular pedir. Quem estiver no mesmo canal ouve na hora, mesmo em servidores diferentes do jogo.',
    k: ['radio', 'px', 'falar', 'microfone', 'canal', 'transmitir', 'ptt'] },
  { id: 'bipe', topic: 'Rádio PX e chat', q: 'Como troco o bipe do meu rádio?',
    a: 'Na tela do rádio PX, em "Meu bipe": escolha um bipe pronto, envie um arquivo de áudio do celular ou cole o link de um áudio da internet. O app corta para até 3 segundos e você escolhe o trecho. Todo mundo no canal ouve o seu bipe quando você termina de falar.',
    k: ['bipe', 'bip', 'beep', 'roger', 'som do radio', 'toque'] },
  { id: 'apelido', topic: 'Rádio PX e chat', q: 'Como coloco meu apelido no rádio?',
    a: 'Na tela do rádio PX, preencha "Seu apelido no rádio" (ex.: Batista 163) e toque em Salvar. É o nome que aparece para quem ouve.',
    k: ['apelido', 'nome no radio', 'prefixo', 'callsign'] },
  { id: 'chat', topic: 'Rádio PX e chat', q: 'Como uso o chat?',
    a: 'Menu → Chat e rádio PX. Há o canal geral, o do seu estado, o da sua organização, o de cada carga e as conversas privadas. Você pode denunciar mensagens e bloquear pessoas.',
    k: ['chat', 'mensagem', 'conversa', 'privado', 'denunciar', 'bloquear'] },

  { id: 'onc', topic: 'Conta e saldo', q: 'O que é ONC? Dá para sacar?',
    a: 'ONC é a moeda virtual do jogo. Não tem valor real, não vira dinheiro nem criptomoeda e não pode ser sacada. Ela serve só para a economia dentro do app (fretes, compras, empréstimos virtuais).',
    k: ['onc', 'moeda', 'dinheiro', 'sacar', 'pix', 'saldo', 'real'] },
  { id: 'saldo', topic: 'Conta e saldo', q: 'Onde vejo meu saldo e extrato?',
    a: 'Menu → Carteira ONC e banco. Lá ficam o saldo, o extrato de cada pagamento de frete e os empréstimos virtuais. O resumo também aparece em Minha conta.',
    k: ['saldo', 'extrato', 'carteira', 'banco', 'pagamento', 'emprestimo'] },
  { id: 'sair', topic: 'Conta e saldo', q: 'Como saio da minha conta?',
    a: 'Menu → Minha conta → "Sair desta conta". No computador, também há o botão de sair no canto de cima.',
    k: ['sair', 'deslogar', 'logout', 'trocar de conta'] },

  { id: 'cargos', topic: 'Cargos e avisos', q: 'O que são os cargos?',
    a: 'O administrador dá um cargo para cada pessoa: Motorista, Motorista Sênior, Produtor Rural, Operador de Pátio, Despachante de Fretes, Moderador, Gerente ou Administrador (e outros que ele criar). Cada cargo abre um painel diferente ao entrar no app. Quando seu cargo muda, aparece o aviso na sua tela.',
    k: ['cargo', 'cargos', 'promovido', 'promocao', 'painel', 'gerente', 'operador', 'despachante', 'moderador'] },
  { id: 'video', topic: 'Cargos e avisos', q: 'Apareceu um vídeo ou uma imagem na minha tela. O que é?',
    a: 'É um anúncio do administrador para todos. Se estiver sem som, toque em "Ativar som". Quando o botão de fechar liberar, você pode fechar; ele não aparece de novo.',
    k: ['video', 'anuncio', 'propaganda', 'youtube', 'tela'] },
  { id: 'notificacoes', topic: 'Cargos e avisos', q: 'Onde vejo os avisos?',
    a: 'No sino, no topo da tela. O número mostra quantos avisos você ainda não leu.',
    k: ['aviso', 'notificacao', 'sino', 'alerta'] },
  { id: 'suporte', topic: 'Cargos e avisos', q: 'Como falo com o suporte?',
    a: 'Em Como usar e ajuda há os botões de WhatsApp e Instagram do ONOOBI. A tela de entrada também mostra esses contatos.',
    k: ['suporte', 'contato', 'whatsapp', 'instagram', 'falar com', 'dono', 'admin'] },

  { id: 'novidades', topic: 'Novidades, patrocinadores e Broadcast', q: 'Fechei um anúncio. Onde encontro de novo?',
    a: 'Menu → Novidades e ofertas. Tudo o que a administração publicou para você fica lá: comunicados, vídeos, catálogos em PDF, cupons, sorteios e recompensas. Dá para assistir de novo, abrir os links e baixar documentos.',
    k: ['anuncio', 'propaganda', 'publicidade', 'fechei', 'novidades', 'ofertas', 'cupom', 'video', 'comunicado', 'rever'] },
  { id: 'anuncio_dirigindo', topic: 'Novidades, patrocinadores e Broadcast', q: 'Um anúncio vai aparecer enquanto eu dirijo ou descarrego?',
    a: 'Não. Os anúncios que cobrem a tela esperam um momento seguro: não aparecem enquanto a telemetria mostra o caminhão andando, durante carga ou descarga, no GPS em uso nem por cima de confirmações. Aparecem um de cada vez, com intervalo entre eles. Comunicados urgentes da administração passam na frente quando for seguro.',
    k: ['anuncio', 'dirigindo', 'atrapalha', 'tela', 'gps', 'descarga', 'carga', 'seguranca'] },
  { id: 'confirmar_leitura', topic: 'Novidades, patrocinadores e Broadcast', q: 'O que é "Li e confirmo" nos comunicados?',
    a: 'Alguns comunicados oficiais pedem confirmação de leitura. Toque em "Li e confirmo" e ele não aparece mais; se fechar sem confirmar, ele volta na próxima vez que abrir o app. A administração vê quem leu e quem confirmou.',
    k: ['confirmar', 'leitura', 'li e confirmo', 'comunicado', 'urgente'] },
  { id: 'push', topic: 'Novidades, patrocinadores e Broadcast', q: 'Como recebo notificações com o app fechado?',
    a: 'Em Novidades e ofertas (ou em Notificações), toque em "Receber notificações mesmo com o app fechado" e permita. No iPhone, primeiro adicione o app à Tela de Início (Compartilhar → Adicionar à Tela de Início) e abra por lá. Para desligar, toque em Desativar no mesmo lugar.',
    k: ['push', 'notificacao', 'notificações', 'app fechado', 'avisos', 'celular', 'iphone'] },
  { id: 'cupom_promo', topic: 'Novidades, patrocinadores e Broadcast', q: 'Como uso cupons, recompensas e sorteios?',
    a: 'Abra a publicação em Novidades e ofertas e toque em "Pegar cupom", "Resgatar recompensa" ou "Quero participar". O código do cupom aparece depois do resgate (toque para copiar). Recompensas são ONOOBI COINS (moeda virtual do jogo) e caem na sua carteira; cada pessoa resgata uma vez. Sorteios têm regulamento e os ganhadores recebem um aviso.',
    k: ['cupom', 'recompensa', 'sorteio', 'premio', 'codigo', 'onc', 'resgatar', 'participar'] },
  { id: 'patrocinadores', topic: 'Novidades, patrocinadores e Broadcast', q: 'Onde vejo os patrocinadores?',
    a: 'Menu → Patrocinadores: site, Instagram, WhatsApp, catálogo, vídeo, cupom e as campanhas de cada parceiro, na ordem definida pela administração.',
    k: ['patrocinador', 'parceiro', 'parceria', 'apoio', 'empresa'] },
  { id: 'broadcast', topic: 'Novidades, patrocinadores e Broadcast', q: 'O que é o ONOOBI Broadcast?',
    a: 'É a rádio institucional: mensagens de voz da administração (comunicados narrados, boletins, eventos, notícias). Menu → ONOOBI Broadcast. Quando houver transmissão ao vivo, chega um aviso e você escolhe ouvir (o som chega com alguns segundos de atraso).',
    k: ['broadcast', 'radio', 'ao vivo', 'transmissao', 'audio', 'boletim', 'voz'] },
  { id: 'adm_publicidade', topic: 'Administração', admin: true, q: 'Como crio uma campanha de publicidade?',
    a: 'Menu → Central de Publicidade → Campanhas → Nova campanha. Escolha como aparece (tela cheia, janela, vídeo, banner, página inicial, carrossel, fixada ou notificação), envie a foto/GIF/vídeo/PDF ou cole o link (YouTube, Instagram, Facebook, TikTok, site), grave a narração se quiser, defina tempo na tela, botões, visual, agenda, frequência e público. Use "Testar na minha tela" para ver exatamente como fica e depois Publicar (agora ou agendado).',
    k: ['campanha', 'publicidade', 'anuncio', 'criar', 'publicar', 'agenda', 'publico', 'banner', 'tela cheia'] },
  { id: 'adm_comunicado', topic: 'Administração', admin: true, q: 'Como envio um comunicado oficial com confirmação de leitura?',
    a: 'Central de Publicidade → Comunicados → Novo comunicado. Escolha a importância (informativo, importante, urgente, manutenção, atualização, evento, econômico, regulamento), marque "Pedir confirmação de leitura" e, se quiser, "Fixar no topo". Depois, na lista, o botão Leitura mostra quem viu e quem confirmou.',
    k: ['comunicado', 'oficial', 'confirmação', 'leitura', 'urgente', 'fixar'] },
  { id: 'adm_relatorios', topic: 'Administração', admin: true, q: 'Onde vejo os resultados das campanhas?',
    a: 'Central de Publicidade → Relatórios: exibições, pessoas alcançadas, cliques, taxa de cliques, tempo médio, vídeos até o fim, links mais acessados, alcance por categoria e por horário. Exporte em CSV ou PDF; filtrando por patrocinador, o PDF vira o relatório para enviar a ele (sem dados pessoais).',
    k: ['metricas', 'relatorio', 'cliques', 'exibicoes', 'pdf', 'csv', 'patrocinador', 'resultado'] },
  { id: 'adm_marketing', topic: 'Administração', admin: true, q: 'Posso deixar outra pessoa cuidar da publicidade?',
    a: 'Sim. Em Administração → Usuários, dê o cargo "Comunicação e Marketing". Essa pessoa passa a ter a Central de Publicidade (campanhas, comunicados, patrocinadores, notificações, Broadcast e relatórios), sem acesso ao resto da administração.',
    k: ['marketing', 'permissao', 'cargo', 'publicidade', 'autorizar', 'equipe'] },
  { id: 'adm_cargo', topic: 'Administração', admin: true, q: 'Como dou um cargo para alguém?',
    a: 'Administração → Usuários: na linha da pessoa, escolha o cargo na coluna Cargo. Na hora aparece na tela dela "Parabéns, você foi promovido(a)…" (se estiver com o app fechado, aparece quando abrir). Em Administração → Cargos você cria cargos novos, com nome, nível, cor, insígnia e o painel que abrem.',
    k: ['dar cargo', 'promover', 'cargo', 'mudar cargo', 'criar cargo'] },
  { id: 'adm_video', topic: 'Administração', admin: true, q: 'Como passo um vídeo ou uma imagem na tela de todos?',
    a: 'Administração → Anúncios. Escolha: "Vídeo por link" (YouTube ou o link do ARQUIVO de vídeo do Discord), "Vídeo do celular" (envia um vídeo da sua galeria) ou "Imagem" (da galeria ou por link). Escreva um título se quiser e toque em "Exibir agora para todos". Quem está com o app aberto vê na hora; quem abrir depois vê enquanto o anúncio estiver ativo.',
    k: ['video', 'anuncio', 'propaganda', 'youtube', 'discord', 'passar video', 'imagem', 'foto', 'celular', 'galeria'] },
  { id: 'adm_docs', topic: 'Administração', admin: true, q: 'Onde vejo os documentos de cada motorista?',
    a: 'Administração → Documentos: todos os documentos ficam separados por nome da pessoa e por data, com busca por nome, filtro por tipo e período.',
    k: ['documentos', 'motoristas', 'notas', 'ver documentos', 'admin'] },
  { id: 'adm_contato', topic: 'Administração', admin: true, q: 'Como mudo o WhatsApp e o Instagram que aparecem no app?',
    a: 'Administração → Contato e ajuda: troque o número do WhatsApp (com o código do país) e o usuário do Instagram e salve.',
    k: ['whatsapp', 'instagram', 'contato', 'mudar numero'] },
];

const STOP = new Set(['como', 'para', 'onde', 'qual', 'quais', 'que', 'meu', 'minha', 'meus', 'minhas', 'uma', 'uns', 'com', 'sem', 'por', 'pra', 'pro',
  'esta', 'esse', 'essa', 'isso', 'faco', 'fazer', 'consigo', 'posso', 'tem', 'ter', 'dos', 'das', 'nos', 'nas', 'mais', 'muito', 'quando', 'voce', 'app', 'aplicativo']);
export const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
const tokens = (s: string) => fold(s).split(' ').filter((t) => t.length >= 3 && !STOP.has(t));

/** Procura no guia. Devolve as entradas mais parecidas com a pergunta (a primeira é a melhor). */
export function searchHelp(question: string, opts: { admin?: boolean; limit?: number } = {}): HelpEntry[] {
  const qf = fold(question);
  const qt = tokens(question);
  if (!qt.length) return [];
  const scored = HELP.filter((e) => opts.admin || !e.admin).map((e) => {
    let score = 0;
    for (const k of e.k) { const kf = fold(k); if (kf.includes(' ') ? qf.includes(kf) : qt.includes(kf)) score += kf.includes(' ') ? 5 : 3; }
    const qq = new Set(tokens(e.q)), aa = new Set(tokens(e.a));
    for (const t of qt) { if (qq.has(t)) score += 2; else if (aa.has(t)) score += 0.5; }
    return { e, score };
  }).filter((x) => x.score >= 2.5).sort((a, b) => b.score - a.score);
  return scored.slice(0, opts.limit ?? 3).map((x) => x.e);
}

/** O guia inteiro em texto (contexto para a IA). */
export function helpAsText(admin = false) {
  return HELP.filter((e) => admin || !e.admin).map((e) => `P: ${e.q}\nR: ${e.a}`).join('\n\n');
}
