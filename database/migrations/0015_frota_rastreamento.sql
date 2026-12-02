-- ONOOBI AGRO LOG — GERENCIAMENTO LOGÍSTICO: rastreamento, terminal embarcado, macros, mensagens, bloqueio operacional,
-- plano de viagem e cercas virtuais, rede conveniada, cartão de abastecimento, checklist, tacógrafo, risco e desempenho.
-- Nada existente é apagado. As coordenadas de posição são as do mapa do jogo (x, z), separadas de lat/lon.

-- ---------------------------------------------------------------------------
-- Cargos e permissões novos
-- ---------------------------------------------------------------------------
ALTER TABLE onoobi.cargos DROP CONSTRAINT IF EXISTS cargos_painel_check;
ALTER TABLE onoobi.cargos ADD CONSTRAINT cargos_painel_check
  CHECK (painel IN ('motorista','produtor','patio','despacho','moderacao','gerencia','marketing','rastreamento','logistica','administracao'));
INSERT INTO onoobi.cargos (code, name, nivel, painel, cor, insignia, descricao, builtin) VALUES
 ('operador_rastreamento', 'Operador de Rastreamento', 5, 'rastreamento', '#00695c', '📡',
  'Central de rastreamento e gerenciamento de risco de todas as frotas: mapa, mensagens, macros, ocorrências e bloqueio preventivo.', true),
 ('gerente_logistica', 'Gerente de Logística', 7, 'logistica', '#2e7d32', '🧭',
  'Frotas, planos de viagem, rede conveniada, cartões de abastecimento, checklists, tacógrafo, risco e desempenho dos motoristas.', true)
ON CONFLICT (code) DO NOTHING;

-- ---------------------------------------------------------------------------
-- Lugares do mapa do jogo aprendidos pela telemetria (inclusive mapas modificados) ou cadastrados à mão
-- ---------------------------------------------------------------------------
CREATE TABLE onoobi.game_places (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  game         text NOT NULL DEFAULT 'eut2',
  map_mod      text,
  game_city_id text,
  game_company_id text,
  name         text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  kind         text NOT NULL DEFAULT 'cidade' CHECK (kind IN ('cidade','empresa','ponto')),
  x            double precision NOT NULL,
  z            double precision NOT NULL,
  samples      integer NOT NULL DEFAULT 1,
  source       text NOT NULL DEFAULT 'telemetria' CHECK (source IN ('telemetria','manual')),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX game_places_key ON onoobi.game_places (game, COALESCE(game_city_id, ''), COALESCE(game_company_id, ''), kind) WHERE source = 'telemetria';

-- ---------------------------------------------------------------------------
-- Configurações de frota por empresa (transportadora ou motorista autônomo)
-- ---------------------------------------------------------------------------
CREATE TABLE onoobi.fleet_settings (
  org_id                 uuid PRIMARY KEY REFERENCES onoobi.organizations(id) ON DELETE CASCADE,
  checklist_obrigatorio  boolean NOT NULL DEFAULT true,
  checklist_aprovacao    boolean NOT NULL DEFAULT false,
  motorista_pode_rotear  boolean NOT NULL DEFAULT true,
  somente_rede           boolean NOT NULL DEFAULT true,     -- despesas só em estabelecimentos da rede
  corredor_m             integer NOT NULL DEFAULT 4000 CHECK (corredor_m BETWEEN 300 AND 50000),
  parada_max_min         integer NOT NULL DEFAULT 60 CHECK (parada_max_min BETWEEN 5 AND 1440),
  risco                  jsonb NOT NULL DEFAULT '{}'::jsonb, -- ações automáticas por tipo de ocorrência
  bonus                  jsonb NOT NULL DEFAULT '{}'::jsonb, -- bonificação por pontuação
  updated_at             timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Macros operacionais
-- ---------------------------------------------------------------------------
CREATE TABLE onoobi.tracker_macros (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id       uuid REFERENCES onoobi.organizations(id) ON DELETE CASCADE,  -- NULL = macro padrão do sistema
  numero       integer NOT NULL CHECK (numero BETWEEN 1 AND 999),
  code         text NOT NULL CHECK (code ~ '^[a-z0-9_]{2,40}$'),
  label        text NOT NULL CHECK (length(label) BETWEEN 2 AND 60),
  grupo        text NOT NULL DEFAULT 'operacao' CHECK (grupo IN ('jornada','viagem','carga','descarga','parada','solicitacao','ocorrencia','personalizada')),
  tipo         text NOT NULL DEFAULT 'informativa' CHECK (tipo IN ('informativa','solicitacao','emergencia')),
  campos       jsonb NOT NULL DEFAULT '[]'::jsonb,   -- [{k, label, tipo: texto|numero|opcao, opcoes?}]
  obrigatoria  boolean NOT NULL DEFAULT false,
  active       boolean NOT NULL DEFAULT true,
  builtin      boolean NOT NULL DEFAULT false,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX tracker_macros_num ON onoobi.tracker_macros (COALESCE(org_id, '00000000-0000-0000-0000-000000000000'::uuid), numero);
CREATE UNIQUE INDEX tracker_macros_code ON onoobi.tracker_macros (COALESCE(org_id, '00000000-0000-0000-0000-000000000000'::uuid), code);
INSERT INTO onoobi.tracker_macros (numero, code, label, grupo, tipo, campos, obrigatoria, builtin) VALUES
 (1,  'inicio_jornada',        'Início de jornada',            'jornada',     'informativa', '[]', true,  true),
 (2,  'fim_jornada',           'Fim de jornada',               'jornada',     'informativa', '[]', true,  true),
 (3,  'inicio_viagem',         'Início de viagem',             'viagem',      'informativa', '[]', true,  true),
 (4,  'chegada_carregamento',  'Chegada ao carregamento',      'carga',       'informativa', '[]', true,  true),
 (5,  'inicio_carregamento',   'Início de carregamento',       'carga',       'informativa', '[]', false, true),
 (6,  'fim_carregamento',      'Fim de carregamento',          'carga',       'informativa', '[]', false, true),
 (7,  'saida_carregamento',    'Saída do carregamento',        'carga',       'informativa', '[]', true,  true),
 (8,  'chegada_descarregamento','Chegada ao descarregamento',  'descarga',    'informativa', '[]', true,  true),
 (9,  'inicio_descarregamento','Início de descarregamento',    'descarga',    'informativa', '[]', false, true),
 (10, 'fim_descarregamento',   'Fim de descarregamento',       'descarga',    'informativa', '[]', true,  true),
 (11, 'solicitar_abastecimento','Solicitação de abastecimento','solicitacao', 'solicitacao',
      '[{"k":"posto","label":"Posto","tipo":"texto"},{"k":"litros","label":"Quantidade (litros)","tipo":"numero"},{"k":"valor","label":"Valor estimado (ONC)","tipo":"numero"},{"k":"motivo","label":"Motivo","tipo":"texto"}]', false, true),
 (12, 'solicitar_manutencao',  'Solicitação de manutenção',    'solicitacao', 'solicitacao',
      '[{"k":"oficina","label":"Oficina","tipo":"texto"},{"k":"servico","label":"Serviço","tipo":"texto"},{"k":"valor","label":"Valor estimado (ONC)","tipo":"numero"},{"k":"motivo","label":"Motivo","tipo":"texto"}]', false, true),
 (13, 'parada_alimentacao',    'Parada para alimentação',      'parada',      'informativa', '[]', false, true),
 (14, 'parada_descanso',       'Parada para descanso',         'parada',      'informativa', '[]', false, true),
 (15, 'pernoite',              'Pernoite',                     'parada',      'informativa', '[]', false, true),
 (16, 'reinicio_viagem',       'Reinício de viagem',           'viagem',      'informativa', '[]', false, true),
 (17, 'fiscalizacao',          'Fiscalização',                 'ocorrencia',  'informativa', '[{"k":"orgao","label":"Órgão/posto","tipo":"texto"}]', false, true),
 (18, 'problema_mecanico',     'Problema mecânico',            'ocorrencia',  'informativa', '[{"k":"descricao","label":"O que aconteceu","tipo":"texto"}]', false, true),
 (19, 'acidente',              'Acidente',                     'ocorrencia',  'emergencia',  '[{"k":"descricao","label":"Descrição","tipo":"texto"}]', false, true),
 (20, 'solicitar_desvio',      'Solicitação de desvio de rota','solicitacao', 'solicitacao', '[{"k":"via","label":"Por onde","tipo":"texto"},{"k":"motivo","label":"Motivo","tipo":"texto"}]', false, true),
 (21, 'solicitar_desbloqueio', 'Solicitação de desbloqueio',   'solicitacao', 'solicitacao', '[{"k":"motivo","label":"Justificativa","tipo":"texto"}]', false, true),
 (22, 'emergencia',            'Emergência',                   'ocorrencia',  'emergencia',  '[]', false, true);

CREATE TABLE onoobi.tracker_macro_events (
  id           bigserial PRIMARY KEY,
  macro_id     uuid REFERENCES onoobi.tracker_macros(id) ON DELETE SET NULL,
  code         text NOT NULL,
  label        text NOT NULL,
  tipo         text NOT NULL DEFAULT 'informativa',
  user_id      uuid NOT NULL REFERENCES onoobi.users(id) ON DELETE CASCADE,
  org_id       uuid REFERENCES onoobi.organizations(id) ON DELETE SET NULL,
  vehicle_id   uuid REFERENCES onoobi.vehicles(id) ON DELETE SET NULL,
  load_id      uuid REFERENCES onoobi.freight_loads(id) ON DELETE SET NULL,
  game_x       double precision,
  game_z       double precision,
  speed_kmh    numeric(6,1),
  fuel_pct     numeric(5,1),
  game_time_min integer,
  posicao_origem text NOT NULL DEFAULT 'telemetria' CHECK (posicao_origem IN ('telemetria','sem_telemetria')),
  data         jsonb NOT NULL DEFAULT '{}'::jsonb,
  status       text NOT NULL DEFAULT 'registrada' CHECK (status IN ('registrada','pendente','aprovada','reprovada','aprovada_limite')),
  response     jsonb,
  responded_by uuid REFERENCES onoobi.users(id),
  responded_at timestamptz,
  origem       text NOT NULL DEFAULT 'motorista' CHECK (origem IN ('motorista','sistema','central')),
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX tracker_macro_events_user ON onoobi.tracker_macro_events (user_id, id DESC);
CREATE INDEX tracker_macro_events_org ON onoobi.tracker_macro_events (org_id, id DESC);
CREATE INDEX tracker_macro_events_pend ON onoobi.tracker_macro_events (status) WHERE status = 'pendente';

-- ---------------------------------------------------------------------------
-- Mensagens do rastreador (uma linha por destinatário; mensagens para a frota têm batch)
-- ---------------------------------------------------------------------------
CREATE TABLE onoobi.tracker_messages (
  id           bigserial PRIMARY KEY,
  batch_id     uuid,
  org_id       uuid REFERENCES onoobi.organizations(id) ON DELETE SET NULL,
  from_user    uuid REFERENCES onoobi.users(id) ON DELETE SET NULL,
  from_central boolean NOT NULL DEFAULT false,      -- enviada pela central (transportadora/administração)
  to_user      uuid REFERENCES onoobi.users(id) ON DELETE CASCADE,  -- motorista (ou NULL = para a central da empresa)
  body         text NOT NULL CHECK (length(body) BETWEEN 1 AND 1000),
  kind         text NOT NULL DEFAULT 'texto' CHECK (kind IN ('texto','operacional','autorizacao','audio','sistema','bloqueio')),
  priority     text NOT NULL DEFAULT 'normal' CHECK (priority IN ('normal','alta','urgente')),
  requires_ack boolean NOT NULL DEFAULT false,
  quick_replies text[] NOT NULL DEFAULT '{}',
  reply_to     bigint REFERENCES onoobi.tracker_messages(id) ON DELETE SET NULL,
  media_id     uuid REFERENCES onoobi.media(id) ON DELETE SET NULL,
  macro_event_id bigint REFERENCES onoobi.tracker_macro_events(id) ON DELETE SET NULL,
  delivered_at timestamptz,
  read_at      timestamptz,
  acked_at     timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX tracker_messages_to ON onoobi.tracker_messages (to_user, id DESC);
CREATE INDEX tracker_messages_from ON onoobi.tracker_messages (from_user, id DESC);
CREATE INDEX tracker_messages_org ON onoobi.tracker_messages (org_id, id DESC);

-- ---------------------------------------------------------------------------
-- Bloqueio operacional (o SDK de telemetria só lê o jogo: o bloqueio age no sistema, nunca no caminhão em movimento)
-- ---------------------------------------------------------------------------
CREATE TABLE onoobi.vehicle_blocks (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES onoobi.users(id) ON DELETE CASCADE,
  vehicle_id    uuid REFERENCES onoobi.vehicles(id) ON DELETE SET NULL,
  org_id        uuid REFERENCES onoobi.organizations(id) ON DELETE SET NULL,
  motivo        text NOT NULL CHECK (motivo IN ('administrativo','preventivo','desvio_rota','parada_nao_autorizada','irregularidade','jornada',
                                                'sem_autorizacao','fraude','emergencia')),
  note          text CHECK (length(note) <= 500),
  status        text NOT NULL DEFAULT 'aguardando_parada' CHECK (status IN ('aguardando_parada','ativo','desbloqueio_solicitado','liberado','cancelado')),
  requested_by  uuid REFERENCES onoobi.users(id),
  requested_at  timestamptz NOT NULL DEFAULT now(),
  applied_at    timestamptz,
  release_requested_at timestamptz,
  released_by   uuid REFERENCES onoobi.users(id),
  released_at   timestamptz,
  release_note  text CHECK (length(release_note) <= 500),
  automatico    boolean NOT NULL DEFAULT false
);
CREATE UNIQUE INDEX vehicle_blocks_open ON onoobi.vehicle_blocks (user_id) WHERE status IN ('aguardando_parada','ativo','desbloqueio_solicitado');

-- ---------------------------------------------------------------------------
-- Rede de estabelecimentos conveniados
-- ---------------------------------------------------------------------------
CREATE TABLE onoobi.establishments (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        uuid REFERENCES onoobi.organizations(id) ON DELETE CASCADE,  -- NULL = cadastro geral da administração
  name          text NOT NULL CHECK (length(name) BETWEEN 2 AND 120),
  kind          text NOT NULL CHECK (kind IN ('posto','oficina','borracharia','autoeletrica','concessionaria','restaurante','estacionamento',
                                              'patio_descanso','pernoite','centro_manutencao','base_operacional')),
  cidade        text CHECK (length(cidade) <= 120),
  rodovia       text CHECK (length(rodovia) <= 60),
  place_id      uuid REFERENCES onoobi.game_places(id) ON DELETE SET NULL,
  game_x        double precision,
  game_z        double precision,
  raio_m        integer NOT NULL DEFAULT 600 CHECK (raio_m BETWEEN 50 AND 20000),
  servicos      text[] NOT NULL DEFAULT '{}',
  precos        jsonb NOT NULL DEFAULT '{}'::jsonb,          -- {"diesel_s10": 6.2, ...} em ONC
  horario       text CHECK (length(horario) <= 120),
  limite_despesa_cents bigint CHECK (limite_despesa_cents >= 0),
  status        text NOT NULL DEFAULT 'ativo' CHECK (status IN ('ativo','suspenso','descredenciado')),
  restrito_a    uuid[] NOT NULL DEFAULT '{}',                -- cadastro geral restrito a estas empresas (vazio = todas)
  created_by    uuid REFERENCES onoobi.users(id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX establishments_org ON onoobi.establishments (org_id);
-- estabelecimentos do cadastro geral homologados por uma transportadora
CREATE TABLE onoobi.fleet_network (
  org_id        uuid NOT NULL REFERENCES onoobi.organizations(id) ON DELETE CASCADE,
  establishment_id uuid NOT NULL REFERENCES onoobi.establishments(id) ON DELETE CASCADE,
  limite_despesa_cents bigint CHECK (limite_despesa_cents >= 0),
  added_by      uuid REFERENCES onoobi.users(id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, establishment_id)
);

-- ---------------------------------------------------------------------------
-- Plano de viagem e cercas virtuais
-- ---------------------------------------------------------------------------
CREATE TABLE onoobi.trip_plans (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  load_id       uuid NOT NULL REFERENCES onoobi.freight_loads(id) ON DELETE CASCADE,
  user_id       uuid NOT NULL REFERENCES onoobi.users(id) ON DELETE CASCADE,
  org_id        uuid REFERENCES onoobi.organizations(id) ON DELETE SET NULL,
  origem        jsonb NOT NULL DEFAULT '{}'::jsonb,
  destino       jsonb NOT NULL DEFAULT '{}'::jsonb,
  pontos        jsonb NOT NULL DEFAULT '[]'::jsonb,   -- pontos intermediários [{nome, x, z}]
  rodovias      text[] NOT NULL DEFAULT '{}',
  distancia_km  numeric(9,1),
  tempo_min     integer,
  eta           timestamptz,
  paradas       jsonb NOT NULL DEFAULT '[]'::jsonb,   -- paradas obrigatórias
  poi           jsonb NOT NULL DEFAULT '{}'::jsonb,   -- estabelecimentos por tipo
  corredor_m    integer NOT NULL DEFAULT 4000,
  status        text NOT NULL DEFAULT 'ativo' CHECK (status IN ('ativo','proposta','reprovado','substituido','concluido')),
  proposed_by   uuid REFERENCES onoobi.users(id),
  decided_by    uuid REFERENCES onoobi.users(id),
  decided_at    timestamptz,
  note          text CHECK (length(note) <= 500),
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX trip_plans_active ON onoobi.trip_plans (load_id) WHERE status = 'ativo';

CREATE TABLE onoobi.geofences (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        uuid REFERENCES onoobi.organizations(id) ON DELETE CASCADE,  -- NULL = vale para todas as frotas
  name          text NOT NULL CHECK (length(name) BETWEEN 2 AND 80),
  kind          text NOT NULL CHECK (kind IN ('autorizado','restrito')),
  game_x        double precision NOT NULL,
  game_z        double precision NOT NULL,
  raio_m        integer NOT NULL CHECK (raio_m BETWEEN 50 AND 100000),
  active        boolean NOT NULL DEFAULT true,
  created_by    uuid REFERENCES onoobi.users(id),
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Cartão de abastecimento virtual e despesas
-- ---------------------------------------------------------------------------
CREATE TABLE onoobi.fuel_cards (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        uuid NOT NULL REFERENCES onoobi.organizations(id) ON DELETE CASCADE,
  user_id       uuid REFERENCES onoobi.users(id) ON DELETE SET NULL,
  vehicle_id    uuid REFERENCES onoobi.vehicles(id) ON DELETE SET NULL,
  numero        text NOT NULL UNIQUE,
  limites       jsonb NOT NULL DEFAULT '{}'::jsonb,   -- diario_onc, por_viagem_onc, litros_max, manutencao_onc, emergencia_onc
  combustiveis  text[] NOT NULL DEFAULT '{diesel_s10}',
  estabelecimentos uuid[] NOT NULL DEFAULT '{}',      -- vazio = toda a rede da empresa
  active        boolean NOT NULL DEFAULT true,
  created_by    uuid REFERENCES onoobi.users(id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (user_id IS NOT NULL OR vehicle_id IS NOT NULL)
);
CREATE TABLE onoobi.card_transactions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  card_id       uuid REFERENCES onoobi.fuel_cards(id) ON DELETE SET NULL,
  org_id        uuid NOT NULL REFERENCES onoobi.organizations(id) ON DELETE CASCADE,
  user_id       uuid REFERENCES onoobi.users(id) ON DELETE SET NULL,
  vehicle_id    uuid REFERENCES onoobi.vehicles(id) ON DELETE SET NULL,
  load_id       uuid REFERENCES onoobi.freight_loads(id) ON DELETE SET NULL,
  establishment_id uuid REFERENCES onoobi.establishments(id) ON DELETE SET NULL,
  kind          text NOT NULL CHECK (kind IN ('abastecimento','manutencao','emergencia')),
  combustivel   text,
  litros        numeric(9,1),
  amount_cents  bigint NOT NULL CHECK (amount_cents >= 0),
  status        text NOT NULL CHECK (status IN ('aprovada','negada','pendente','irregular')),
  motivo        text,
  origem        text NOT NULL CHECK (origem IN ('telemetria','motorista','central')),
  macro_event_id bigint REFERENCES onoobi.tracker_macro_events(id) ON DELETE SET NULL,
  comprovante   text UNIQUE,
  decided_by    uuid REFERENCES onoobi.users(id),
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX card_transactions_org ON onoobi.card_transactions (org_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- Checklist de viagem
-- ---------------------------------------------------------------------------
CREATE TABLE onoobi.trip_checklists (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  load_id       uuid NOT NULL REFERENCES onoobi.freight_loads(id) ON DELETE CASCADE,
  user_id       uuid NOT NULL REFERENCES onoobi.users(id) ON DELETE CASCADE,
  org_id        uuid REFERENCES onoobi.organizations(id) ON DELETE SET NULL,
  vehicle_id    uuid REFERENCES onoobi.vehicles(id) ON DELETE SET NULL,
  itens         jsonb NOT NULL,          -- [{code, label, ok, obs}]
  fotos         uuid[] NOT NULL DEFAULT '{}',
  observacoes   text CHECK (length(observacoes) <= 1000),
  telemetria    jsonb,                   -- leitura real no momento (combustível, desgaste, engate)
  status        text NOT NULL DEFAULT 'enviado' CHECK (status IN ('enviado','aprovado','reprovado')),
  reviewed_by   uuid REFERENCES onoobi.users(id),
  reviewed_at   timestamptz,
  review_note   text CHECK (length(review_note) <= 500),
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX trip_checklists_load ON onoobi.trip_checklists (load_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- Gerenciamento de risco
-- ---------------------------------------------------------------------------
CREATE TABLE onoobi.risk_events (
  id            bigserial PRIMARY KEY,
  org_id        uuid REFERENCES onoobi.organizations(id) ON DELETE SET NULL,
  user_id       uuid REFERENCES onoobi.users(id) ON DELETE SET NULL,
  vehicle_id    uuid REFERENCES onoobi.vehicles(id) ON DELETE SET NULL,
  load_id       uuid REFERENCES onoobi.freight_loads(id) ON DELETE SET NULL,
  kind          text NOT NULL,
  level         text NOT NULL CHECK (level IN ('verde','amarelo','laranja','vermelho')),
  title         text NOT NULL,
  data          jsonb NOT NULL DEFAULT '{}'::jsonb,
  origem        text NOT NULL DEFAULT 'telemetria' CHECK (origem IN ('telemetria','estimado','sistema','motorista')),
  status        text NOT NULL DEFAULT 'aberto' CHECK (status IN ('aberto','esclarecimento','resolvido','descartado')),
  acoes         jsonb NOT NULL DEFAULT '[]'::jsonb,
  dedupe_key    text UNIQUE,
  resolved_by   uuid REFERENCES onoobi.users(id),
  resolved_at   timestamptz,
  resolution    text CHECK (length(resolution) <= 500),
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX risk_events_org ON onoobi.risk_events (org_id, created_at DESC);
CREATE INDEX risk_events_open ON onoobi.risk_events (status, level) WHERE status IN ('aberto','esclarecimento');
CREATE INDEX risk_events_user ON onoobi.risk_events (user_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- Desempenho dos motoristas (histórico e bonificação)
-- ---------------------------------------------------------------------------
CREATE TABLE onoobi.driver_scores (
  id            bigserial PRIMARY KEY,
  user_id       uuid NOT NULL REFERENCES onoobi.users(id) ON DELETE CASCADE,
  org_id        uuid REFERENCES onoobi.organizations(id) ON DELETE SET NULL,
  periodo_ini   date NOT NULL,
  periodo_fim   date NOT NULL,
  score         integer NOT NULL CHECK (score BETWEEN 0 AND 100),
  componentes   jsonb NOT NULL,
  bonus_cents   bigint NOT NULL DEFAULT 0,
  pago          boolean NOT NULL DEFAULT false,
  created_by    uuid REFERENCES onoobi.users(id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, org_id, periodo_ini, periodo_fim)
);

-- ---------------------------------------------------------------------------
-- Parâmetros (tacógrafo inspirado na Lei 13.103/2015 e no CTB; tudo configurável)
-- ---------------------------------------------------------------------------
INSERT INTO onoobi.settings (key, value, description) VALUES
('tacografo', '{"base_tempo":"jogo","direcao_continua_max_min":330,"pausa_min":30,"jornada_max_min":600,"interjornada_min":660,
  "tolerancia_velocidade_pct":10,"frenagem_brusca_kmh_s":25,"parado_descanso_min":15,"perda_telemetria_s":90}',
 'Tacógrafo e jornada: base de tempo (jogo ou real), direção contínua máxima, pausa mínima, jornada máxima, interjornada, tolerância de velocidade e frenagem brusca'),
('risco', '{"excesso_velocidade":{"nivel":"amarelo","acoes":["notificar"]},"desvio_rota":{"nivel":"laranja","acoes":["notificar"]},
  "parada_nao_autorizada":{"nivel":"amarelo","acoes":["notificar"]},"area_restrita":{"nivel":"vermelho","acoes":["notificar","bloquear"]},
  "excesso_jornada":{"nivel":"laranja","acoes":["notificar"]},"abastecimento_irregular":{"nivel":"laranja","acoes":["notificar","restringir"]},
  "manutencao_irregular":{"nivel":"laranja","acoes":["notificar","restringir"]},"perda_comunicacao":{"nivel":"amarelo","acoes":["notificar"]},
  "atraso_entrega":{"nivel":"amarelo","acoes":["notificar"]},"acidente":{"nivel":"vermelho","acoes":["notificar","esclarecimento"]},
  "manipulacao_dados":{"nivel":"vermelho","acoes":["notificar","bloquear"]},"emergencia":{"nivel":"vermelho","acoes":["notificar"]},
  "frenagem_brusca":{"nivel":"amarelo","acoes":[]}}',
 'Gerenciamento de risco: nível e ações automáticas por tipo de ocorrência (notificar, esclarecimento, restringir, bloquear)')
ON CONFLICT (key) DO NOTHING;

-- ---------------------------------------------------------------------------
-- Central administrativa: setor em que o administrador está operando (sem trocar de conta) e o motivo
-- ---------------------------------------------------------------------------
CREATE TABLE onoobi.admin_sector (
  user_id     uuid PRIMARY KEY REFERENCES onoobi.users(id) ON DELETE CASCADE,
  org_id      uuid REFERENCES onoobi.organizations(id) ON DELETE SET NULL,
  painel      text,
  motivo      text NOT NULL CHECK (length(motivo) BETWEEN 3 AND 300),
  since       timestamptz NOT NULL DEFAULT now()
);

-- amostras do trajeto: hora do jogo, motor e pausa (tacógrafo em tempo de jogo ou real)
ALTER TABLE onoobi.telemetry_samples
  ADD COLUMN game_time_min integer,
  ADD COLUMN engine boolean,
  ADD COLUMN paused boolean,
  ADD COLUMN fuel_pct numeric(5,1);
CREATE INDEX telemetry_samples_user_at ON onoobi.telemetry_samples (user_id, at);

UPDATE onoobi.schema_info SET value = '15' WHERE key = 'schema_version';

-- fotos do checklist e áudios do rastreador ficam na mesma biblioteca de arquivos, em categoria própria
ALTER TABLE onoobi.media DROP CONSTRAINT IF EXISTS media_categoria_check;
ALTER TABLE onoobi.media ADD CONSTRAINT media_categoria_check
  CHECK (categoria IN ('geral','banner','logomarca','patrocinador','campanha','comunicado','broadcast','musica','documento','rastreador'));

INSERT INTO onoobi.settings (key, value, description) VALUES
('frota', '{"consumo_referencia_l_100km":38,"manutencao_onc_por_pct":120,"cobrar_despesas_telemetria":true}',
 'Frota: consumo de referência para a pontuação, custo de manutenção por ponto de desgaste reparado (ONC) e cobrança automática das despesas detectadas pela telemetria')
ON CONFLICT (key) DO NOTHING;
