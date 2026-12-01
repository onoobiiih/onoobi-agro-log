# Publicar o site grátis (Render) — e deixar sempre no ar quando quiser

O projeto já vem pronto para o [Render](https://render.com): o arquivo `render.yaml` na raiz cria o
site e o banco de dados de uma vez. Você começa **sem pagar nada** e, quando o pessoal estiver
usando de verdade, troca para o plano pago com dois cliques para o site **não dormir mais**.

## O que você recebe

- Um endereço com HTTPS, no formato `https://onoobi-agro-log-xxxx.onrender.com` (HTTPS é o que
  libera o microfone do rádio PX, a instalação no celular e as vozes em todos os aparelhos).
- **Administrador**: o e-mail e a senha que você digitar na criação (`ADMIN_EMAIL` e `ADMIN_PASSWORD`).
- **Mundo base**: 10 agentes automatizados e fictícios para a economia girar desde o primeiro dia —
  fornecedores de fertilizante, sementes/defensivos, diesel e grãos; trading, porto, confinamento,
  revenda de insumos, rede de postos e concessionária — e 4 fretes já publicados.
- **Cadastro aberto de motoristas**: cada um entra pelo link, toca em *Sou motorista e quero me
  cadastrar* e já recebe 5.000 ONC (moeda virtual) e um **caminhão virtual cedido** (carreta LS
  graneleira) para aceitar fretes na hora. Tudo isso é ajustável em **Administração → Parâmetros → cadastro**.
- **Nenhuma conta de demonstração** e nenhuma senha conhecida. Cooperativas, fazendas e
  transportadoras são cadastradas por você em **Administração**.

## Grátis ou pago

| | Grátis (US$ 0) | Sempre no ar |
|---|---|---|
| Site | **dorme** depois de 15 min sem acesso e leva cerca de **1 min para acordar** no próximo acesso | não dorme — instância de US$ 7/mês (512 MB) |
| Pátio, GPS e economia | param enquanto o site dorme e retomam quando acorda (a simulação recupera o tempo) | rodam o tempo todo |
| Banco de dados | 1 GB; **expira 30 dias depois de criado** (mais 14 dias de carência para passar ao pago, senão os dados são apagados) | US$ 6/mês (256 MB de RAM) + US$ 0,30 por GB de disco; não expira |
| Total | US$ 0 | **cerca de US$ 13/mês** + o disco do banco (cobrado em dólar no cartão) |

Preços e limites conferidos em render.com/pricing e na documentação do plano gratuito em
dezembro de 2026; confira lá antes de assinar, porque podem mudar. Enquanto alguém estiver jogando
com o ONOOBI CONNECT ligado, o site recebe dados o tempo todo e não chega a dormir.

> Use o gratuito para testar com a sua equipe. **Antes de completar 30 dias**, passe pelo menos o
> banco para o plano pago, ou tudo o que foi lançado (saldos, estoques, documentos) será perdido.

## Passo a passo

### 1. Código no GitHub

O Render publica a partir de um repositório do GitHub. Escolha um caminho:

- **Pelo Claude (mais fácil, dá para fazer no celular):** vincule a sua conta do GitHub nas
  configurações do Claude e peça "crie o repositório e me dê o link de publicação". O Claude cria o
  repositório com este projeto e devolve o link do passo 3 já pronto.
- **Pelo computador:** crie uma conta em github.com → **New repository** → nome `onoobi-agro-log`
  (pode ser privado) → **uploading an existing file** → descompacte o `.zip` e arraste o **conteúdo**
  da pasta `onoobi-agro-log` (o `render.yaml` tem de ficar na raiz). O GitHub aceita até 100 arquivos
  por envio, então mande em duas levas se precisar.

### 2. Conta no Render

Entre em render.com → **Get Started** → **Continue with GitHub**. O cartão só é necessário quando
você escolher um plano pago (se o Render pedir verificação antes, siga a tela dele). Se o repositório for privado, autorize o Render a ler esse repositório quando ele pedir.

### 3. Criar o site a partir do `render.yaml`

Abra o link abaixo trocando `SEU-USUARIO` pelo seu usuário do GitHub:

```
https://render.com/deploy?repo=https://github.com/SEU-USUARIO/onoobi-agro-log
```

(ou, no painel do Render: **New → Blueprint** → escolha o repositório).

O Render mostra o que vai criar — o serviço `onoobi-agro-log` e o banco `onoobi-db`, ambos no plano
**Free** — e pede duas informações:

- `ADMIN_EMAIL`: o seu e-mail (vai ser o login de administrador);
- `ADMIN_PASSWORD`: uma senha com **pelo menos 10 caracteres**.

Confirme (**Deploy Blueprint / Apply**). Os segredos de sessão e de criptografia são gerados sozinhos.

### 4. Esperar o primeiro build

Leva alguns minutos (ele monta o app e o servidor). Quando o serviço ficar **Live**, abra o endereço
`…onrender.com` que aparece no topo da página do serviço. Nos *Logs* você deve ver:

```
[início] administrador criado: voce@...
[início] mundo base criado: 10 agentes automatizados ...
[início] 4 fretes iniciais publicados pelos agentes automatizados.
ONOOBI AGRO LOG ouvindo em ...
```

### 5. Entrar e convidar o pessoal

1. Entre com o e-mail e a senha de administrador. Em **Minha conta** você pode trocar a senha.
2. Em **Administração**, cadastre a cooperativa, as fazendas e as transportadoras e ligue as pessoas a elas.
3. Mande o link para o grupo. Motoristas se cadastram sozinhos; para instalar no celular:
   Android (Chrome) → menu ⋮ → *Instalar app*; iPhone (Safari) → Compartilhar → *Adicionar à Tela de Início*.
4. Quem joga ETS2: instala o plugin e roda `onoobi-connect.exe --server https://SEU-ENDERECO.onrender.com`
   (veja [TELEMETRIA.md](TELEMETRIA.md)).

Para fechar o cadastro aberto (só por convite): **Administração → Parâmetros → cadastro →
`auto_cadastro_motorista: false`**.

## Deixar sempre no ar (plano pago)

No painel do Render, com um cartão cadastrado em **Billing**:

1. **Site**: abra o serviço `onoobi-agro-log` → **Settings** → tipo de instância (*Instance Type*) → escolha a menor
   instância paga (US$ 7/mês). O site para de dormir.
2. **Banco**: abra o banco `onoobi-db` e mude o tipo de instância para a menor paga (US$ 6/mês).
   Faça isso dentro dos 30 dias (ou nos 14 de carência) para não perder os dados.

Também dá para mudar pelo próprio `render.yaml` (os nomes dos planos estão comentados no arquivo):
`plan: free` → `plan: 0.5c-512mb` no serviço e `plan: free` → `plan: 0.1c-256mb` no banco.

## Usar o endereço do seu site

No serviço, **Settings → Custom Domains** → adicione, por exemplo, `app.seusite.com.br` e crie no
painel do seu domínio o registro **CNAME** que o Render indicar. O certificado HTTPS sai sozinho.
No seu site atual, coloque um botão ou item de menu apontando para esse endereço (não use iframe:
o servidor bloqueia o carregamento dentro de outras páginas por segurança).

## Variáveis opcionais (Environment, no painel do serviço)

| Variável | Para quê |
|---|---|
| `ANTHROPIC_API_KEY` | copiloto com IA generativa (pago à Anthropic, por uso). Sem ela o copiloto responde por regras, sem custo. Ative também em *Parâmetros → assistente*. |
| `ADMIN_NAME` | nome do administrador criado no primeiro início |
| `BASE_WORLD=off` | não criar os agentes automatizados num banco novo |
| `WEATHER_PROVIDER=off` | desligar a consulta ao Open-Meteo (clima passa a ser só simulado) |

## O que foi e o que não foi testado

- ✅ Testado aqui: a mesma estrutura de pastas e os mesmos comandos do `Dockerfile`, em modo produção,
  numa porta escolhida pela plataforma e com banco vazio (`scripts/smoke-render.sh`): administrador
  criado pelas variáveis, mundo base, fretes iniciais, cadastro de motorista com caminhão cedido,
  reserva de frete, fila do pátio, compressão do app e reinício sem duplicar nada.
- ⚠️ Não testado: o build do Docker e o deploy dentro do próprio Render (o ambiente onde o projeto
  foi gerado não tem Docker nem acesso ao Render). Se o primeiro build falhar, os *Logs* do serviço
  mostram o motivo.
- ⚠️ Sem teste de carga: a instância de 512 MB atende bem um grupo pequeno; com muita gente
  simultânea, suba o tamanho da instância no próprio painel.
- O banco gratuito **não tem backup**. Para dados que importam, passe o banco para o plano pago,
  confira as opções de backup dele no painel do Render e veja a seção *Produção* em [INSTALACAO.md](INSTALACAO.md).
