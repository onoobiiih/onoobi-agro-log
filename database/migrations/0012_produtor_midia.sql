-- ONOOBI AGRO LOG — v0.4: cargo Produtor Rural (fazenda, silos, terras, documentos da fazenda)
-- e anúncios com imagem e com vídeo enviado do celular.

-- ---------------------------------------------------------------------------
-- Produtor Rural: novo painel e cargo padrão
-- ---------------------------------------------------------------------------
ALTER TABLE onoobi.cargos DROP CONSTRAINT IF EXISTS cargos_painel_check;
ALTER TABLE onoobi.cargos ADD CONSTRAINT cargos_painel_check
  CHECK (painel IN ('motorista','produtor','patio','despacho','moderacao','gerencia','administracao'));
INSERT INTO onoobi.cargos (code, name, nivel, painel, cor, insignia, descricao, builtin) VALUES
 ('produtor_rural', 'Produtor Rural', 3, 'produtor', '#6d8f1f', '🌾',
  'Tem fazenda: talhões e lavouras, silos, estoque, compra de terras, máquinas, vendas e os documentos da fazenda.', true)
ON CONFLICT (code) DO NOTHING;
-- Quem já é dono/gestor só de fazendas (sem outras organizações) vira Produtor Rural
UPDATE onoobi.users u SET cargo = 'produtor_rural'
 WHERE u.cargo = 'motorista'
   AND EXISTS (SELECT 1 FROM onoobi.memberships m JOIN onoobi.organizations o ON o.id = m.org_id
                WHERE m.user_id = u.id AND o.type = 'fazenda' AND m.role IN ('proprietario','gestor'))
   AND NOT EXISTS (SELECT 1 FROM onoobi.memberships m JOIN onoobi.organizations o ON o.id = m.org_id
                    WHERE m.user_id = u.id AND o.type <> 'fazenda');

-- Fazenda criada pelo próprio produtor (para limitar quantas cada pessoa cria e saber o que é "inicial")
ALTER TABLE onoobi.organizations ADD COLUMN created_by_user uuid REFERENCES onoobi.users(id);
ALTER TABLE onoobi.properties ADD COLUMN cedida boolean NOT NULL DEFAULT false;

-- Documentos novos da fazenda
-- (a lista de tipos fica no código: matricula = certidão de matrícula do imóvel; projeto_silo = licença de construção do silo)

INSERT INTO onoobi.settings (key, value, description) VALUES
('produtor', '{"permitir_criar_fazenda": true, "fazendas_por_pessoa": 1, "capital_inicial_onc": 2000000,
               "propriedade_inicial_ha": 50, "silo_inicial_t": 1000, "silo_preco_onc_por_t": 150, "silo_max_t": 50000,
               "terras_a_venda_minimo": 8, "terra_preco_ha_min_onc": 9000, "terra_preco_ha_max_onc": 24000}',
 'Produtor Rural: criar a própria fazenda (capital, área e silo iniciais), construir silos e terras à venda geradas pelo sistema. Valores virtuais, sem relação com preços reais.'),
('anuncios', '{"video_max_mb": 80, "imagem_max_mb": 8}',
 'Anúncios: tamanho máximo dos vídeos e imagens enviados do celular (ficam guardados no banco de dados)')
ON CONFLICT (key) DO NOTHING;

-- ---------------------------------------------------------------------------
-- Arquivos enviados (imagens e vídeos dos anúncios), guardados em pedaços de 1 MB
-- ---------------------------------------------------------------------------
CREATE TABLE onoobi.media (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind        text NOT NULL CHECK (kind IN ('imagem','video')),
  mime        text NOT NULL CHECK (mime ~ '^(image|video)/[a-z0-9.+-]+$'),
  size_bytes  bigint NOT NULL CHECK (size_bytes > 0),
  chunks      integer NOT NULL CHECK (chunks BETWEEN 1 AND 2000),
  name        text CHECK (length(name) <= 200),
  complete    boolean NOT NULL DEFAULT false,
  created_by  uuid REFERENCES onoobi.users(id),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE onoobi.media_chunks (
  media_id uuid NOT NULL REFERENCES onoobi.media(id) ON DELETE CASCADE,
  idx      integer NOT NULL CHECK (idx >= 0),
  data     bytea NOT NULL CHECK (octet_length(data) BETWEEN 1 AND 1048576),
  PRIMARY KEY (media_id, idx)
);
-- vídeos e JPEG já vêm comprimidos: guardar sem recomprimir deixa ler trechos (Range) rápido
ALTER TABLE onoobi.media_chunks ALTER COLUMN data SET STORAGE EXTERNAL;

ALTER TABLE onoobi.announcements DROP CONSTRAINT IF EXISTS announcements_kind_check;
ALTER TABLE onoobi.announcements ADD CONSTRAINT announcements_kind_check CHECK (kind IN ('youtube','video','imagem'));
ALTER TABLE onoobi.announcements ADD COLUMN media_id uuid REFERENCES onoobi.media(id) ON DELETE SET NULL;

UPDATE onoobi.schema_info SET value = '12' WHERE key = 'schema_version';
