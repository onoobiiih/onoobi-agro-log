-- ONOOBI AGRO LOG — MEDIA & ADVERTISING CENTER + ONOOBI BROADCAST
--  * biblioteca de mídia (imagem, GIF, vídeo, áudio, PDF) com processamento em segundo plano;
--  * campanhas de publicidade e comunicados oficiais (formatos, duração, agenda, público, frequência, prioridade);
--  * métricas (exibições, cliques, conclusão), confirmação de leitura, promoções, sorteios e recompensas em ONC;
--  * patrocinadores, contratos comerciais (valores REAIS, fora da economia ONC), notificações push e Broadcast.
-- Os anúncios antigos (tabela announcements) continuam funcionando e ficam no histórico.

-- ---------------------------------------------------------------------------
-- Permissão: novo painel/cargo "Comunicação e Marketing" (o administrador tem acesso a tudo)
-- ---------------------------------------------------------------------------
ALTER TABLE onoobi.cargos DROP CONSTRAINT IF EXISTS cargos_painel_check;
ALTER TABLE onoobi.cargos ADD CONSTRAINT cargos_painel_check
  CHECK (painel IN ('motorista','produtor','patio','despacho','moderacao','gerencia','marketing','administracao'));
INSERT INTO onoobi.cargos (code, name, nivel, painel, cor, insignia, descricao, builtin) VALUES
 ('comunicacao_marketing', 'Comunicação e Marketing', 6, 'marketing', '#d81b60', '📣',
  'Cuida da Central de Publicidade e Comunicação: campanhas, comunicados, patrocinadores, notificações e o ONOOBI Broadcast.', true)
ON CONFLICT (code) DO NOTHING;

-- atividade recente (segmentação por usuários ativos/inativos)
ALTER TABLE onoobi.users ADD COLUMN last_seen_at timestamptz;

-- ---------------------------------------------------------------------------
-- Biblioteca de mídia
-- ---------------------------------------------------------------------------
ALTER TABLE onoobi.media DROP CONSTRAINT IF EXISTS media_kind_check;
ALTER TABLE onoobi.media ADD CONSTRAINT media_kind_check CHECK (kind IN ('imagem','video','audio','pdf'));
ALTER TABLE onoobi.media DROP CONSTRAINT IF EXISTS media_mime_check;
ALTER TABLE onoobi.media ADD CONSTRAINT media_mime_check CHECK (mime ~ '^(image|video|audio|application)/[a-z0-9.+-]+$');
ALTER TABLE onoobi.media
  ADD COLUMN categoria   text NOT NULL DEFAULT 'geral'
                         CHECK (categoria IN ('geral','banner','logomarca','patrocinador','campanha','comunicado','broadcast','musica','documento')),
  ADD COLUMN tags        text[] NOT NULL DEFAULT '{}',
  ADD COLUMN role        text NOT NULL DEFAULT 'original' CHECK (role IN ('original','pagina','poster','otimizado','processado','mixado','segmento')),
  ADD COLUMN parent_id   uuid REFERENCES onoobi.media(id) ON DELETE CASCADE,
  ADD COLUMN page_no     integer,
  ADD COLUMN duration_s  numeric(9,2),
  ADD COLUMN width       integer,
  ADD COLUMN height      integer,
  ADD COLUMN pages       integer,
  ADD COLUMN has_audio   boolean,
  ADD COLUMN info        jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN processing  text NOT NULL DEFAULT 'pronto' CHECK (processing IN ('pendente','processando','pronto','falhou','indisponivel'));
CREATE INDEX media_parent_idx ON onoobi.media (parent_id, role, page_no);
CREATE INDEX media_lib_idx ON onoobi.media (created_at DESC) WHERE parent_id IS NULL;

CREATE TABLE onoobi.media_jobs (
  id          bigserial PRIMARY KEY,
  media_id    uuid NOT NULL REFERENCES onoobi.media(id) ON DELETE CASCADE,
  kind        text NOT NULL CHECK (kind IN ('analisar','paginas_pdf','audio','mixar','otimizar_video')),
  params      jsonb NOT NULL DEFAULT '{}'::jsonb,
  status      text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente','processando','pronto','falhou')),
  result      jsonb,
  error       text,
  created_by  uuid REFERENCES onoobi.users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  started_at  timestamptz,
  finished_at timestamptz
);
CREATE INDEX media_jobs_pending_idx ON onoobi.media_jobs (id) WHERE status = 'pendente';

-- ---------------------------------------------------------------------------
-- Patrocinadores e contratos comerciais
-- ---------------------------------------------------------------------------
CREATE TABLE onoobi.sponsor_tiers (
  code  text PRIMARY KEY CHECK (code ~ '^[a-z0-9_]{2,30}$'),
  name  text NOT NULL CHECK (length(name) BETWEEN 2 AND 60),
  sort  integer NOT NULL DEFAULT 10,
  cor   text NOT NULL DEFAULT '#b8860b' CHECK (cor ~ '^#[0-9a-fA-F]{6}$')
);
INSERT INTO onoobi.sponsor_tiers (code, name, sort, cor) VALUES
 ('master', 'Patrocinador master', 1, '#b8860b'),
 ('oficial', 'Patrocinador oficial', 2, '#1565c0'),
 ('parceiro', 'Parceiro comercial', 3, '#2e7d32');

CREATE TABLE onoobi.sponsors (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name          text NOT NULL CHECK (length(name) BETWEEN 2 AND 80),
  tier          text NOT NULL DEFAULT 'parceiro' REFERENCES onoobi.sponsor_tiers(code) ON UPDATE CASCADE,
  description   text CHECK (length(description) <= 2000),
  logo_id       uuid REFERENCES onoobi.media(id) ON DELETE SET NULL,
  banner_id     uuid REFERENCES onoobi.media(id) ON DELETE SET NULL,
  video_id      uuid REFERENCES onoobi.media(id) ON DELETE SET NULL,
  video_url     text CHECK (length(video_url) <= 500),
  catalog_id    uuid REFERENCES onoobi.media(id) ON DELETE SET NULL,
  gallery       uuid[] NOT NULL DEFAULT '{}',
  instagram     text CHECK (length(instagram) <= 200),
  whatsapp      text CHECK (length(whatsapp) <= 40),
  site          text CHECK (length(site) <= 500),
  cupom         text CHECK (length(cupom) <= 60),
  cupom_texto   text CHECK (length(cupom_texto) <= 200),
  starts_on     date,
  ends_on       date,
  sort          integer NOT NULL DEFAULT 100,
  active        boolean NOT NULL DEFAULT true,
  marca_autorizada boolean NOT NULL DEFAULT false,   -- o patrocinador autorizou o uso da marca e das imagens
  created_by    uuid REFERENCES onoobi.users(id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

-- Valores REAIS (contratos de publicidade): apenas registro administrativo — nunca entram no razão ONC.
CREATE TABLE onoobi.ad_contracts (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  advertiser      text NOT NULL CHECK (length(advertiser) BETWEEN 2 AND 120),
  sponsor_id      uuid REFERENCES onoobi.sponsors(id) ON DELETE SET NULL,
  responsible     text CHECK (length(responsible) <= 120),
  contact         text CHECK (length(contact) <= 200),
  value_cents     bigint NOT NULL DEFAULT 0 CHECK (value_cents >= 0),
  currency        text NOT NULL DEFAULT 'BRL' CHECK (currency ~ '^[A-Z]{3}$'),
  payment_method  text CHECK (length(payment_method) <= 60),
  payment_status  text NOT NULL DEFAULT 'pendente' CHECK (payment_status IN ('pendente','pago','parcial','atrasado','cancelado')),
  starts_on       date,
  ends_on         date,
  renew_on        date,
  campaigns_qty   integer CHECK (campaigns_qty >= 0),
  impressions_qty integer CHECK (impressions_qty >= 0),
  placement       text CHECK (length(placement) <= 200),
  contract_pdf_id uuid REFERENCES onoobi.media(id) ON DELETE SET NULL,
  notes           text CHECK (length(notes) <= 2000),
  created_by      uuid REFERENCES onoobi.users(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Campanhas (publicidade comercial e comunicados oficiais)
-- ---------------------------------------------------------------------------
CREATE TABLE onoobi.campaigns (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tipo          text NOT NULL DEFAULT 'publicidade' CHECK (tipo IN ('publicidade','comunicado')),
  nivel         text CHECK (nivel IN ('informativo','importante','urgente','manutencao','atualizacao','evento','economico','regulamento')),
  title         text NOT NULL CHECK (length(title) BETWEEN 2 AND 140),
  body          text CHECK (length(body) <= 4000),
  status        text NOT NULL DEFAULT 'rascunho' CHECK (status IN ('rascunho','agendada','ativa','pausada','encerrada','cancelada')),
  formato       text NOT NULL DEFAULT 'janela'
                CHECK (formato IN ('tela_cheia','janela','banner_topo','banner_rodape','inicio','carrossel','notificacao','fixada','video')),
  push          boolean NOT NULL DEFAULT false,
  notificar     boolean NOT NULL DEFAULT false,
  na_central    boolean NOT NULL DEFAULT true,
  media_id      uuid REFERENCES onoobi.media(id) ON DELETE SET NULL,
  extra_media   uuid[] NOT NULL DEFAULT '{}',
  link_url      text CHECK (length(link_url) <= 1000),        -- YouTube, Instagram, Facebook, TikTok ou site
  narration_id  uuid REFERENCES onoobi.media(id) ON DELETE SET NULL,
  audio         jsonb NOT NULL DEFAULT '{}'::jsonb,           -- volume, abaixar vídeo, substituir áudio, música, atraso
  captions      jsonb NOT NULL DEFAULT '[]'::jsonb,           -- [{ini, fim, texto}]
  pdf           jsonb NOT NULL DEFAULT '{}'::jsonb,           -- página, sequência, segundos por página, download, compartilhar
  buttons       jsonb NOT NULL DEFAULT '[]'::jsonb,           -- [{texto, url, estilo, posicao, ao_final}]
  qr            boolean NOT NULL DEFAULT false,
  design        jsonb NOT NULL DEFAULT '{}'::jsonb,           -- editor visual
  duracao       jsonb NOT NULL DEFAULT '{}'::jsonb,           -- segundos, trecho, fechar após, autoplay, repetir
  frequencia    jsonb NOT NULL DEFAULT '{}'::jsonb,           -- modo, intervalo, limite diário, limite total
  agenda        jsonb NOT NULL DEFAULT '{}'::jsonb,           -- dias da semana, horário, fuso
  publico       jsonb NOT NULL DEFAULT '{"todos": true}'::jsonb,
  promo         jsonb NOT NULL DEFAULT '{}'::jsonb,           -- cupom, código, recompensa ONC, sorteio, limite, validade
  starts_at     timestamptz,
  ends_at       timestamptz,
  prioridade    integer NOT NULL DEFAULT 5 CHECK (prioridade BETWEEN 1 AND 10),
  requer_confirmacao boolean NOT NULL DEFAULT false,
  fixado        boolean NOT NULL DEFAULT false,
  sponsor_id    uuid REFERENCES onoobi.sponsors(id) ON DELETE SET NULL,
  contract_id   uuid REFERENCES onoobi.ad_contracts(id) ON DELETE SET NULL,
  created_by    uuid REFERENCES onoobi.users(id),
  updated_by    uuid REFERENCES onoobi.users(id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  published_at  timestamptz,
  ended_at      timestamptz,
  push_sent_at  timestamptz,
  notified_at   timestamptz,
  orcamento_onc_cents bigint NOT NULL DEFAULT 0 CHECK (orcamento_onc_cents >= 0),   -- recompensas autorizadas
  legacy_announcement_id bigint
);
CREATE INDEX campaigns_live_idx ON onoobi.campaigns (status, prioridade DESC) WHERE status IN ('ativa','agendada');

CREATE TABLE onoobi.campaign_events (
  id          bigserial PRIMARY KEY,
  campaign_id uuid NOT NULL REFERENCES onoobi.campaigns(id) ON DELETE CASCADE,
  user_id     uuid REFERENCES onoobi.users(id) ON DELETE SET NULL,
  kind        text NOT NULL CHECK (kind IN ('exibicao','clique','fechou','concluiu','confirmou','central','teste')),
  ms          integer CHECK (ms BETWEEN 0 AND 86400000),
  pct         integer CHECK (pct BETWEEN 0 AND 100),
  link        text CHECK (length(link) <= 1000),
  device      text CHECK (device IN ('celular','tablet','computador')),
  painel      text,
  org_type    text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX campaign_events_c_idx ON onoobi.campaign_events (campaign_id, kind, created_at);
CREATE INDEX campaign_events_u_idx ON onoobi.campaign_events (user_id, campaign_id, kind, created_at);

CREATE TABLE onoobi.campaign_acks (
  campaign_id uuid NOT NULL REFERENCES onoobi.campaigns(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES onoobi.users(id) ON DELETE CASCADE,
  confirmed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (campaign_id, user_id)
);

-- Promoções: resgate de cupom/recompensa (um por pessoa) e participação em sorteio
CREATE TABLE onoobi.promo_redemptions (
  id          bigserial PRIMARY KEY,
  campaign_id uuid NOT NULL REFERENCES onoobi.campaigns(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES onoobi.users(id) ON DELETE CASCADE,
  kind        text NOT NULL CHECK (kind IN ('cupom','recompensa','sorteio')),
  reward_cents bigint CHECK (reward_cents >= 0),
  winner      boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (campaign_id, user_id, kind)
);

-- ---------------------------------------------------------------------------
-- Notificações push (Web Push com VAPID)
-- ---------------------------------------------------------------------------
CREATE TABLE onoobi.push_keys (
  id          integer PRIMARY KEY CHECK (id = 1),
  public_key  text NOT NULL,
  private_enc text NOT NULL,           -- chave privada cifrada com DATA_ENCRYPTION_KEY
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE onoobi.push_subscriptions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES onoobi.users(id) ON DELETE CASCADE,
  endpoint    text NOT NULL UNIQUE CHECK (length(endpoint) <= 1000),
  p256dh      text NOT NULL CHECK (length(p256dh) <= 200),
  auth        text NOT NULL CHECK (length(auth) <= 100),
  user_agent  text CHECK (length(user_agent) <= 300),
  created_at  timestamptz NOT NULL DEFAULT now(),
  last_ok_at  timestamptz,
  fail_count  integer NOT NULL DEFAULT 0
);
CREATE INDEX push_subscriptions_user_idx ON onoobi.push_subscriptions (user_id);

CREATE TABLE onoobi.admin_notices (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title       text NOT NULL CHECK (length(title) BETWEEN 2 AND 140),
  body        text CHECK (length(body) <= 1000),
  image_id    uuid REFERENCES onoobi.media(id) ON DELETE SET NULL,
  link        text CHECK (length(link) <= 1000),
  button      text CHECK (length(button) <= 40),
  publico     jsonb NOT NULL DEFAULT '{"todos": true}'::jsonb,
  push        boolean NOT NULL DEFAULT false,
  recipients  integer NOT NULL DEFAULT 0,
  push_sent   integer NOT NULL DEFAULT 0,
  created_by  uuid REFERENCES onoobi.users(id),
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- ONOOBI BROADCAST (mensagens de voz institucionais e transmissões ao vivo)
-- ---------------------------------------------------------------------------
CREATE TABLE onoobi.broadcasts (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title        text NOT NULL CHECK (length(title) BETWEEN 2 AND 140),
  categoria    text NOT NULL DEFAULT 'comunicado'
               CHECK (categoria IN ('comunicado','boas_vindas','evento','patrocinador','mercado','noticias','atualizacao','boletim')),
  description  text CHECK (length(description) <= 2000),
  media_id     uuid REFERENCES onoobi.media(id) ON DELETE SET NULL,
  image_id     uuid REFERENCES onoobi.media(id) ON DELETE SET NULL,
  captions     jsonb NOT NULL DEFAULT '[]'::jsonb,
  publico      jsonb NOT NULL DEFAULT '{"todos": true}'::jsonb,
  status       text NOT NULL DEFAULT 'rascunho' CHECK (status IN ('rascunho','agendado','publicado','arquivado')),
  publish_at   timestamptz,
  published_at timestamptz,
  notify       boolean NOT NULL DEFAULT true,
  push         boolean NOT NULL DEFAULT false,
  live         boolean NOT NULL DEFAULT false,
  live_started_at timestamptz,
  live_ended_at   timestamptz,
  created_by   uuid REFERENCES onoobi.users(id),
  created_at   timestamptz NOT NULL DEFAULT now()
);
-- trechos da transmissão ao vivo (cada trecho é um arquivo curto; ficam para ouvir depois)
CREATE TABLE onoobi.broadcast_segments (
  broadcast_id uuid NOT NULL REFERENCES onoobi.broadcasts(id) ON DELETE CASCADE,
  seq          integer NOT NULL CHECK (seq >= 0),
  media_id     uuid NOT NULL REFERENCES onoobi.media(id) ON DELETE CASCADE,
  duration_s   numeric(7,2),
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (broadcast_id, seq)
);

CREATE TABLE onoobi.broadcast_listens (
  broadcast_id uuid NOT NULL REFERENCES onoobi.broadcasts(id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES onoobi.users(id) ON DELETE CASCADE,
  ms           integer NOT NULL DEFAULT 0,
  completed    boolean NOT NULL DEFAULT false,
  first_at     timestamptz NOT NULL DEFAULT now(),
  last_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (broadcast_id, user_id)
);

-- ---------------------------------------------------------------------------
-- Anúncios antigos encerrados entram no histórico de campanhas (os ativos seguem como estão)
-- ---------------------------------------------------------------------------
INSERT INTO onoobi.campaigns (tipo, title, body, status, formato, media_id, link_url, duracao, created_by, created_at, published_at, ended_at, legacy_announcement_id)
SELECT 'publicidade', COALESCE(a.title, 'Anúncio'), a.message, 'encerrada', CASE WHEN a.kind = 'imagem' THEN 'janela' ELSE 'video' END,
       a.media_id, CASE WHEN a.media_id IS NULL THEN a.url END, jsonb_build_object('fechar_apos_s', a.skip_after_s),
       a.created_by, a.created_at, a.created_at, COALESCE(a.ended_at, a.ends_at), a.id
  FROM onoobi.announcements a
 WHERE a.ended_at IS NOT NULL OR (a.ends_at IS NOT NULL AND a.ends_at <= now());

-- ---------------------------------------------------------------------------
-- Parâmetros
-- ---------------------------------------------------------------------------
INSERT INTO onoobi.settings (key, value, description) VALUES
('publicidade', '{"intervalo_entre_campanhas_s": 90, "max_bloqueantes_por_hora": 4, "alerta_contrato_dias": 7, "recompensa_max_total_onc": 50000,
  "pdf_max_paginas": 60, "audio_max_mb": 20, "pdf_max_mb": 25, "push_contato": "mailto:suporte@onoobi.app"}',
 'Central de Publicidade: intervalo mínimo entre anúncios na tela, limite por hora, aviso de contratos, teto de recompensas em ONC, PDF, áudio e push')
ON CONFLICT (key) DO NOTHING;
UPDATE onoobi.schema_info SET value = '14' WHERE key = 'schema_version';
