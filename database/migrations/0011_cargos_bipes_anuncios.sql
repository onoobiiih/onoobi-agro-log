-- ONOOBI AGRO LOG — v0.3: cargos com painéis próprios, bipes do rádio PX, vídeo-anúncio,
-- tutorial e contato de suporte.

-- ---------------------------------------------------------------------------
-- Cargos. Cada cargo abre um painel (o que a pessoa vê ao entrar) e libera permissões.
-- O cargo com painel "administracao" é o que dá acesso de administrador (is_admin).
-- ---------------------------------------------------------------------------
CREATE TABLE onoobi.cargos (
  code       text PRIMARY KEY CHECK (code ~ '^[a-z0-9_]{2,40}$'),
  name       text NOT NULL CHECK (length(name) BETWEEN 2 AND 40),
  nivel      integer NOT NULL DEFAULT 1 CHECK (nivel BETWEEN 1 AND 99),
  painel     text NOT NULL CHECK (painel IN ('motorista','patio','despacho','moderacao','gerencia','administracao')),
  cor        text NOT NULL DEFAULT '#2e7d32' CHECK (cor ~ '^#[0-9a-fA-F]{6}$'),
  insignia   text NOT NULL DEFAULT '🚚' CHECK (length(insignia) BETWEEN 1 AND 8),
  descricao  text CHECK (length(descricao) <= 300),
  builtin    boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO onoobi.cargos (code, name, nivel, painel, cor, insignia, descricao, builtin) VALUES
 ('motorista',        'Motorista',             1,  'motorista',     '#2e7d32', '🚚', 'Puxa fretes, usa o pátio, o GPS, os documentos, o chat e o rádio PX.', true),
 ('motorista_senior', 'Motorista Sênior',      2,  'motorista',     '#1565c0', '⭐', 'Motorista experiente: mesmo painel do motorista, com a insígnia de sênior.', true),
 ('operador_patio',   'Operador de Pátio',     3,  'patio',         '#ef6c00', '🏗️', 'Acompanha as filas de carga e descarga de todas as unidades em tempo real.', true),
 ('despachante',      'Despachante de Fretes', 4,  'despacho',      '#6a1b9a', '📋', 'Acompanha todas as cargas em andamento e os fretes abertos, além do pátio.', true),
 ('moderador',        'Moderador',             5,  'moderacao',     '#00838f', '🛡️', 'Cuida do chat e do rádio: denúncias, apagar mensagens e silenciar.', true),
 ('gerente',          'Gerente',               7,  'gerencia',      '#c62828', '💼', 'Visão gerencial: equipe, documentos de todos, cargas, pátio e moderação.', true),
 ('administrador',    'Administrador',         10, 'administracao', '#b8860b', '👑', 'Acesso total: cargos, parâmetros, economia, vídeo-anúncio e auditoria.', true);

ALTER TABLE onoobi.users
  ADD COLUMN cargo text NOT NULL DEFAULT 'motorista' REFERENCES onoobi.cargos(code) ON UPDATE CASCADE ON DELETE SET DEFAULT,
  ADD COLUMN tutorial_done_at timestamptz,
  ADD COLUMN radio_beep jsonb NOT NULL DEFAULT '{"tipo":"preset","preset":"classico"}'::jsonb;

-- Mantém is_admin e o cargo sempre de acordo (o cargo com painel "administracao" é o de administrador).
CREATE FUNCTION onoobi.users_cargo_sync() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE p text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.is_admin AND NEW.cargo = 'motorista' THEN NEW.cargo := 'administrador'; END IF;
  ELSIF NEW.cargo IS NOT DISTINCT FROM OLD.cargo AND NEW.is_admin IS DISTINCT FROM OLD.is_admin THEN
    -- só o is_admin mudou (rotas antigas): ajusta o cargo
    SELECT painel INTO p FROM onoobi.cargos WHERE code = NEW.cargo;
    IF NEW.is_admin AND p <> 'administracao' THEN NEW.cargo := 'administrador';
    ELSIF NOT NEW.is_admin AND p = 'administracao' THEN NEW.cargo := 'motorista';
    END IF;
  END IF;
  SELECT painel INTO p FROM onoobi.cargos WHERE code = NEW.cargo;
  NEW.is_admin := (p = 'administracao');
  RETURN NEW;
END $$;
CREATE TRIGGER users_cargo_sync BEFORE INSERT OR UPDATE OF cargo, is_admin ON onoobi.users
  FOR EACH ROW EXECUTE FUNCTION onoobi.users_cargo_sync();
UPDATE onoobi.users SET cargo = 'administrador' WHERE is_admin;

-- Histórico de cargos: cada mudança gera o aviso "Parabéns, você foi promovido(a)" na tela da pessoa
-- (seen_at nulo = ainda não viu; aparece quando ela abrir o app).
CREATE TABLE onoobi.cargo_history (
  id         bigserial PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES onoobi.users(id) ON DELETE CASCADE,
  from_cargo text,
  to_cargo   text NOT NULL,
  promovido  boolean NOT NULL,
  by_user_id uuid REFERENCES onoobi.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  seen_at    timestamptz
);
CREATE INDEX cargo_history_unseen_idx ON onoobi.cargo_history (user_id) WHERE seen_at IS NULL;

-- ---------------------------------------------------------------------------
-- Rádio PX: bipe (roger beep) de cada pessoa
-- ---------------------------------------------------------------------------
CREATE TABLE onoobi.user_beeps (
  user_id     uuid PRIMARY KEY REFERENCES onoobi.users(id) ON DELETE CASCADE,
  mime        text NOT NULL CHECK (mime IN ('audio/wav','audio/wave','audio/x-wav')),
  duration_ms integer NOT NULL CHECK (duration_ms BETWEEN 50 AND 5000),
  audio       bytea NOT NULL CHECK (octet_length(audio) <= 240000),
  source      text CHECK (length(source) <= 500),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE onoobi.radio_transmissions ADD COLUMN beep jsonb;

-- ---------------------------------------------------------------------------
-- Vídeo-anúncio: o administrador publica um vídeo que abre na tela de todos
-- ---------------------------------------------------------------------------
CREATE TABLE onoobi.announcements (
  id          bigserial PRIMARY KEY,
  kind        text NOT NULL CHECK (kind IN ('youtube','video')),
  url         text NOT NULL CHECK (length(url) <= 2000),
  video_id    text,
  title       text CHECK (length(title) <= 120),
  message     text CHECK (length(message) <= 600),
  skip_after_s integer NOT NULL DEFAULT 5 CHECK (skip_after_s BETWEEN 0 AND 120),
  created_by  uuid REFERENCES onoobi.users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  ends_at     timestamptz,
  ended_at    timestamptz
);
CREATE TABLE onoobi.announcement_views (
  announcement_id bigint NOT NULL REFERENCES onoobi.announcements(id) ON DELETE CASCADE,
  user_id         uuid NOT NULL REFERENCES onoobi.users(id) ON DELETE CASCADE,
  seen_at         timestamptz NOT NULL DEFAULT now(),
  closed_at       timestamptz,
  PRIMARY KEY (announcement_id, user_id)
);

-- ---------------------------------------------------------------------------
-- Parâmetros novos
-- ---------------------------------------------------------------------------
INSERT INTO onoobi.settings (key, value, description) VALUES
('contato', '{"whatsapp": "+1 352 356 4939", "instagram": "onoobiiih_", "texto": "Fale com o ONOOBI"}',
 'Contato de suporte mostrado em "Como usar e ajuda" e na tela de entrada (WhatsApp com código do país; Instagram sem @)')
ON CONFLICT (key) DO NOTHING;
UPDATE onoobi.settings
   SET value = value || '{"bipe_max_s": 3, "bipe_link_max_kb": 2048}'::jsonb
 WHERE key = 'comunicacao' AND NOT (value ? 'bipe_max_s');

UPDATE onoobi.schema_info SET value = '11' WHERE key = 'schema_version';
