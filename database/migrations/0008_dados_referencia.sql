-- =============================================================================
-- ONOOBI AGRO LOG — 0008 Dados de referência
--
-- Catálogo inicial editável pelo administrador. ATENÇÃO:
--   * preços estão em ONC (moeda virtual) e não são cotações reais;
--   * parâmetros agronômicos são aproximações para a simulação — revisar com
--     ZARC/MAPA, CONAB e Embrapa antes de usar como referência;
--   * PBTC das configurações veiculares são valores de referência — conferir a
--     resolução CONTRAN vigente;
--   * marcas de máquinas são FICTÍCIAS. Marcas reais podem ser cadastradas pelo
--     administrador, sem uso de logotipos ou imagens sem autorização.
-- =============================================================================
SET search_path = onoobi, public;

-- ---------------------------------------------------------------------------
-- Cidades (coordenadas aproximadas do centro urbano)
-- ---------------------------------------------------------------------------
INSERT INTO onoobi.cities (name, uf, region, lat, lon) VALUES
  ('Sorriso','MT','Centro-Oeste',-12.5425,-55.7211),
  ('Lucas do Rio Verde','MT','Centro-Oeste',-13.0500,-55.9042),
  ('Sinop','MT','Centro-Oeste',-11.8604,-55.5091),
  ('Rondonópolis','MT','Centro-Oeste',-16.4673,-54.6372),
  ('Primavera do Leste','MT','Centro-Oeste',-15.5600,-54.2967),
  ('Cuiabá','MT','Centro-Oeste',-15.6014,-56.0979),
  ('Rio Verde','GO','Centro-Oeste',-17.7923,-50.9192),
  ('Jataí','GO','Centro-Oeste',-17.8814,-51.7144),
  ('Dourados','MS','Centro-Oeste',-22.2211,-54.8056),
  ('Cascavel','PR','Sul',-24.9555,-53.4552),
  ('Ponta Grossa','PR','Sul',-25.0945,-50.1633),
  ('Paranaguá','PR','Sul',-25.5163,-48.5225),
  ('Chapecó','SC','Sul',-27.1004,-52.6152),
  ('Passo Fundo','RS','Sul',-28.2620,-52.4064),
  ('Rio Grande','RS','Sul',-32.0350,-52.0986),
  ('Uberlândia','MG','Sudeste',-18.9186,-48.2772),
  ('Santos','SP','Sudeste',-23.9608,-46.3336),
  ('Ribeirão Preto','SP','Sudeste',-21.1775,-47.8103),
  ('Luís Eduardo Magalhães','BA','Nordeste',-12.0961,-45.7866),
  ('Balsas','MA','Nordeste',-7.5325,-46.0356),
  ('São Luís','MA','Nordeste',-2.5307,-44.3068),
  ('Barcarena','PA','Norte',-1.5058,-48.6258),
  ('Itaituba','PA','Norte',-4.2761,-55.9836);

-- ---------------------------------------------------------------------------
-- Configurações veiculares (PBTC de referência — conferir resolução CONTRAN vigente)
-- ---------------------------------------------------------------------------
INSERT INTO onoobi.vehicle_configs (code, name, axles, max_gross_kg, typical_tare_kg, note) VALUES
  ('truck_3e',      'Caminhão truck (3 eixos)',                              3, 23000, 9000,  'Referência'),
  ('bitruck_4e',    'Bitruck (4 eixos)',                                     4, 29000, 11000, 'Referência'),
  ('carreta_5e',    'Cavalo 4x2 + semirreboque de 3 eixos (5 eixos)',        5, 41500, 15000, 'Referência'),
  ('carreta_ls_6e', 'Carreta LS: cavalo 6x2 + semirreboque de 3 eixos',      6, 48500, 16500, 'Referência'),
  ('bitrem_7e',     'Bitrem (7 eixos)',                                      7, 57000, 19500, 'Referência'),
  ('rodotrem_9e',   'Rodotrem (9 eixos)',                                    9, 74000, 25000, 'Referência; exige AET'),
  ('bitrenzao_9e',  'Bitrem de 9 eixos (bitrenzão)',                         9, 74000, 24500, 'Referência; exige AET');

-- ---------------------------------------------------------------------------
-- Produtos (preço de referência em ONC por unidade)
-- ---------------------------------------------------------------------------
INSERT INTO onoobi.products (code, name, category, unit, density_kg_per_unit, trailer_type, ref_price, current_price, moisture_std_pct, impurity_std_pct, perishable, attributes) VALUES
  -- Grãos e produção agrícola
  ('soja','Soja em grão','grao','kg',1,'graneleira',2.20,2.20,14,1,false,'{"saca_kg":60}'),
  ('milho','Milho em grão','grao','kg',1,'graneleira',1.10,1.10,14,1,false,'{"saca_kg":60}'),
  ('sorgo','Sorgo em grão','grao','kg',1,'graneleira',0.95,0.95,14,1,false,'{"saca_kg":60}'),
  ('trigo','Trigo em grão','grao','kg',1,'graneleira',1.40,1.40,13,1,false,'{"saca_kg":60}'),
  ('arroz','Arroz em casca','grao','kg',1,'graneleira',1.60,1.60,13,1,false,'{"saca_kg":50}'),
  ('feijao','Feijão','grao','kg',1,'sider',4.50,4.50,14,1,false,'{"saca_kg":60}'),
  ('algodao_caroco','Algodão em caroço','grao','kg',1,'sider',3.50,3.50,10,2,false,'{}'),
  ('cafe','Café beneficiado','grao','kg',1,'sider',30.00,30.00,12,1,false,'{"saca_kg":60}'),
  ('cana','Cana-de-açúcar','grao','kg',1,'basculante',0.15,0.15,NULL,NULL,true,'{}'),
  ('girassol','Girassol em grão','grao','kg',1,'graneleira',1.80,1.80,11,1,false,'{}'),
  ('cevada','Cevada em grão','grao','kg',1,'graneleira',1.30,1.30,13,1,false,'{}'),
  ('aveia','Aveia em grão','grao','kg',1,'graneleira',0.90,0.90,13,1,false,'{}'),
  ('milheto','Milheto em grão','grao','kg',1,'graneleira',0.80,0.80,13,1,false,'{}'),
  ('canola','Canola em grão','grao','kg',1,'graneleira',2.40,2.40,9,1,false,'{}'),
  ('amendoim','Amendoim em casca','grao','kg',1,'graneleira',3.00,3.00,10,1,false,'{}'),
  ('braquiaria_semente','Semente de braquiária','semente','kg',1,'bau',15.00,15.00,NULL,NULL,false,'{"semente_para":["braquiaria"]}'),
  -- Sementes
  ('semente_soja_conv','Semente de soja convencional','semente','kg',1,'bau',6.00,6.00,NULL,NULL,false,'{"semente_para":["soja"],"fator_produtividade":0.95}'),
  ('semente_soja_cert','Semente de soja certificada','semente','kg',1,'bau',9.00,9.00,NULL,NULL,false,'{"semente_para":["soja"],"fator_produtividade":1.0}'),
  ('semente_soja_prem','Semente de soja premium (tratada)','semente','kg',1,'bau',14.00,14.00,NULL,NULL,false,'{"semente_para":["soja"],"fator_produtividade":1.05}'),
  ('semente_milho_hibrido','Semente de milho híbrido','semente','kg',1,'bau',45.00,45.00,NULL,NULL,false,'{"semente_para":["milho_1","milho_2"],"fator_produtividade":1.0}'),
  ('semente_cereais_inverno','Semente certificada de cereais de inverno','semente','kg',1,'bau',4.50,4.50,NULL,NULL,false,'{"semente_para":["trigo","cevada","aveia"],"fator_produtividade":1.0}'),
  ('semente_generica','Semente certificada (outras culturas)','semente','kg',1,'bau',12.00,12.00,NULL,NULL,false,'{"semente_para":["sorgo","algodao","arroz","feijao","girassol","milheto","canola","amendoim","cafe","cana"],"fator_produtividade":1.0}'),
  -- Corretivos e fertilizantes
  ('calcario','Calcário dolomítico','corretivo','kg',1,'basculante',0.12,0.12,NULL,NULL,false,'{}'),
  ('gesso_agricola','Gesso agrícola','corretivo','kg',1,'basculante',0.15,0.15,NULL,NULL,false,'{}'),
  ('npk_04_14_08','Fertilizante NPK 04-14-08','fertilizante','kg',1,'graneleira',2.90,2.90,NULL,NULL,false,'{"n":4,"p2o5":14,"k2o":8}'),
  ('ureia','Ureia (45% N)','fertilizante','kg',1,'graneleira',2.80,2.80,NULL,NULL,false,'{"n":45}'),
  ('kcl','Cloreto de potássio (60% K2O)','fertilizante','kg',1,'graneleira',2.60,2.60,NULL,NULL,false,'{"k2o":60}'),
  ('map','MAP (11-52-00)','fertilizante','kg',1,'graneleira',3.60,3.60,NULL,NULL,false,'{"n":11,"p2o5":52}'),
  ('dap','DAP (18-46-00)','fertilizante','kg',1,'graneleira',3.50,3.50,NULL,NULL,false,'{"n":18,"p2o5":46}'),
  ('superfosfato_simples','Superfosfato simples (18% P2O5)','fertilizante','kg',1,'graneleira',1.80,1.80,NULL,NULL,false,'{"p2o5":18}'),
  ('micronutrientes','Mistura de micronutrientes','fertilizante','kg',1,'bau',25.00,25.00,NULL,NULL,false,'{}'),
  ('biofertilizante','Biofertilizante','biologico','L',1.05,'tanque',18.00,18.00,NULL,NULL,false,'{}'),
  ('inoculante','Inoculante para soja','inoculante','L',1,'bau',40.00,40.00,NULL,NULL,true,'{}'),
  -- Defensivos (nomes genéricos — sem marcas comerciais)
  ('herbicida_dessecante','Herbicida dessecante (genérico)','defensivo','L',1.1,'bau',28.00,28.00,NULL,NULL,false,'{}'),
  ('herbicida_seletivo','Herbicida seletivo pós-emergente (genérico)','defensivo','L',1.1,'bau',60.00,60.00,NULL,NULL,false,'{}'),
  ('fungicida','Fungicida (genérico)','defensivo','L',1.05,'bau',120.00,120.00,NULL,NULL,false,'{}'),
  ('inseticida','Inseticida (genérico)','defensivo','L',1.05,'bau',150.00,150.00,NULL,NULL,false,'{}'),
  -- Combustíveis, lubrificantes e peças
  ('diesel_s10','Óleo diesel S10','combustivel','L',0.84,'tanque',6.20,6.20,NULL,NULL,false,'{}'),
  ('lubrificante','Óleo lubrificante','lubrificante','L',0.9,'bau',25.00,25.00,NULL,NULL,false,'{}'),
  ('pecas_agricolas','Kit de peças agrícolas','peca','un',25,'bau',850.00,850.00,NULL,NULL,false,'{}'),
  -- Produtos industriais e subprodutos
  ('farelo_soja','Farelo de soja','industrializado','kg',1,'graneleira',2.10,2.10,12.5,NULL,false,'{}'),
  ('oleo_soja','Óleo de soja bruto','industrializado','kg',1,'tanque',6.50,6.50,NULL,NULL,false,'{}'),
  ('casca_soja','Casca de soja','subproduto','kg',1,'graneleira',0.60,0.60,NULL,NULL,false,'{}'),
  ('farelo_milho','Farelo de milho','industrializado','kg',1,'graneleira',1.30,1.30,NULL,NULL,false,'{}'),
  ('milho_processado','Milho flocado','industrializado','kg',1,'graneleira',1.50,1.50,NULL,NULL,false,'{}'),
  ('racao_bovina','Ração bovina','racao','kg',1,'graneleira',1.90,1.90,NULL,NULL,true,'{}'),
  ('racao_suina','Ração suína','racao','kg',1,'graneleira',2.40,2.40,NULL,NULL,true,'{}'),
  ('racao_aves','Ração para aves','racao','kg',1,'graneleira',2.30,2.30,NULL,NULL,true,'{}'),
  ('suplemento_mineral','Suplemento mineral','racao','kg',1,'bau',4.50,4.50,NULL,NULL,false,'{}'),
  ('nucleo_nutricional','Núcleo nutricional','racao','kg',1,'bau',6.00,6.00,NULL,NULL,false,'{}'),
  ('fertilizante_mistura','Mistura de fertilizantes (blend)','fertilizante','kg',1,'graneleira',2.80,2.80,NULL,NULL,false,'{}'),
  ('fertilizante_organico','Fertilizante orgânico','fertilizante','kg',1,'basculante',0.90,0.90,NULL,NULL,false,'{}'),
  ('maquina_transporte','Máquina agrícola (transporte)','maquina','un',1,'prancha',0,0,NULL,NULL,false,'{"interno":true}');

INSERT INTO onoobi.product_price_history (product_id, price, source)
SELECT id, current_price, 'inicial' FROM onoobi.products;

-- ---------------------------------------------------------------------------
-- Culturas (aproximações — janelas de plantio indicativas, revisar com o ZARC)
-- ---------------------------------------------------------------------------
INSERT INTO onoobi.crops (code, name, product_id, seed_product_id, seed_rate_kg_ha, cycle_days, gdd_maturity, t_base_c, t_opt_c, t_max_c,
                          water_need_mm, drought_tolerance, yield_ref_t_ha, n_kg_per_t, p2o5_kg_per_t, k2o_kg_per_t, harvest_moisture_pct,
                          season, planting_windows, climate_risks, required_ops)
SELECT c.code, c.name, (SELECT id FROM onoobi.products WHERE code = c.prod), (SELECT id FROM onoobi.products WHERE code = c.seed),
       c.seed_rate, c.cycle, c.gdd, c.tb, c.topt, c.tmax, c.water, c.drought, c.yield, c.n, c.p, c.k, c.hm, c.season,
       c.windows::jsonb, c.risks::text[], c.ops::text[]
  FROM (VALUES
  ('soja','Soja','soja','semente_soja_cert',60,120,1400,10,30,40,550,0.40,3.60,0,15,20,18,'verao',
   '[{"uf":"MT","inicio":"09-16","fim":"12-31"},{"uf":"GO","inicio":"10-01","fim":"12-31"},{"uf":"MS","inicio":"09-16","fim":"12-31"},{"uf":"PR","inicio":"09-21","fim":"12-31"},{"uf":"RS","inicio":"10-01","fim":"12-31"},{"uf":"BA","inicio":"10-15","fim":"12-31"},{"uf":"MA","inicio":"11-01","fim":"01-31"}]',
   '{veranico,excesso_chuva_colheita,ferrugem}','{semeadura,colheita}'),
  ('milho_1','Milho primeira safra','milho','semente_milho_hibrido',20,140,1650,10,30,40,600,0.35,9.00,20,9,6,22,'verao',
   '[{"uf":"PR","inicio":"08-21","fim":"10-31"},{"uf":"RS","inicio":"08-01","fim":"11-30"},{"uf":"SC","inicio":"08-21","fim":"10-31"},{"uf":"MG","inicio":"10-01","fim":"11-30"},{"uf":"GO","inicio":"10-01","fim":"11-30"}]',
   '{veranico,geada_tardia}','{semeadura,adubacao_cobertura,colheita}'),
  ('milho_2','Milho segunda safra (safrinha)','milho','semente_milho_hibrido',18,130,1500,10,30,40,450,0.45,6.00,18,9,6,20,'safrinha',
   '[{"uf":"MT","inicio":"01-01","fim":"03-10"},{"uf":"GO","inicio":"01-01","fim":"03-01"},{"uf":"MS","inicio":"01-15","fim":"03-15"},{"uf":"PR","inicio":"01-15","fim":"03-10"}]',
   '{seca_final_ciclo,geada}','{semeadura,adubacao_cobertura,colheita}'),
  ('sorgo','Sorgo','sorgo','semente_generica',8,115,1350,10,30,40,400,0.70,4.00,15,8,5,18,'safrinha',
   '[{"uf":"MT","inicio":"01-15","fim":"03-31"},{"uf":"GO","inicio":"01-15","fim":"03-31"},{"uf":"MG","inicio":"01-15","fim":"03-15"}]',
   '{seca}','{semeadura,colheita}'),
  ('trigo','Trigo','trigo','semente_cereais_inverno',140,120,1400,0,20,30,450,0.40,3.20,25,10,6,18,'inverno',
   '[{"uf":"PR","inicio":"04-21","fim":"07-10"},{"uf":"RS","inicio":"05-11","fim":"07-31"},{"uf":"SC","inicio":"05-11","fim":"07-31"}]',
   '{geada_espigamento,chuva_colheita,brusone}','{semeadura,adubacao_cobertura,colheita}'),
  ('algodao','Algodão','algodao_caroco','semente_generica',12,180,2200,12,30,40,700,0.50,4.50,12,6,10,12,'verao',
   '[{"uf":"MT","inicio":"12-01","fim":"02-15"},{"uf":"BA","inicio":"11-15","fim":"12-31"},{"uf":"GO","inicio":"11-15","fim":"01-15"}]',
   '{bicudo,chuva_abertura_capulhos}','{semeadura,inseticida,colheita}'),
  ('arroz','Arroz','arroz','semente_generica',100,120,1600,11,28,38,900,0.20,7.00,15,7,5,22,'verao',
   '[{"uf":"RS","inicio":"09-21","fim":"12-10"},{"uf":"SC","inicio":"09-01","fim":"11-30"},{"uf":"MA","inicio":"11-15","fim":"01-31"}]',
   '{frio_floracao,falta_agua}','{semeadura,colheita}'),
  ('feijao','Feijão','feijao','semente_generica',70,90,1000,10,24,32,350,0.30,1.80,30,10,15,18,'verao',
   '[{"uf":"PR","inicio":"08-11","fim":"10-31"},{"uf":"GO","inicio":"10-15","fim":"12-15"},{"uf":"MG","inicio":"10-01","fim":"11-30"}]',
   '{calor_floracao,chuva_colheita}','{semeadura,colheita}'),
  ('cafe','Café (perene)','cafe','semente_generica',0.5,365,4000,10,22,32,1200,0.40,1.80,40,10,40,30,'perene',
   '[{"uf":"MG","inicio":"10-01","fim":"01-31"},{"uf":"SP","inicio":"10-01","fim":"01-31"},{"uf":"BA","inicio":"10-15","fim":"01-31"}]',
   '{geada,seca_florada}','{colheita}'),
  ('cana','Cana-de-açúcar (soca)','cana','semente_generica',10,365,4500,12,32,40,1300,0.50,80.00,1,0.5,1.5,70,'perene',
   '[{"uf":"SP","inicio":"01-15","fim":"03-31"},{"uf":"GO","inicio":"01-15","fim":"03-31"},{"uf":"MG","inicio":"01-15","fim":"03-31"}]',
   '{seca,geada}','{colheita}'),
  ('girassol','Girassol','girassol','semente_generica',5,100,1300,6,25,35,400,0.60,1.80,30,15,20,14,'safrinha',
   '[{"uf":"MT","inicio":"01-15","fim":"02-28"},{"uf":"GO","inicio":"01-15","fim":"02-28"}]',
   '{chuva_floracao}','{semeadura,colheita}'),
  ('cevada','Cevada','cevada','semente_cereais_inverno',120,120,1350,0,18,28,400,0.40,3.50,22,10,8,18,'inverno',
   '[{"uf":"PR","inicio":"05-21","fim":"07-10"},{"uf":"RS","inicio":"06-01","fim":"07-20"}]',
   '{geada,chuva_colheita}','{semeadura,colheita}'),
  ('aveia','Aveia','aveia','semente_cereais_inverno',80,110,1200,0,18,28,350,0.50,2.20,20,8,6,18,'inverno',
   '[{"uf":"PR","inicio":"03-21","fim":"06-30"},{"uf":"RS","inicio":"04-01","fim":"06-30"}]',
   '{geada}','{semeadura,colheita}'),
  ('milheto','Milheto (cobertura)','milheto','semente_generica',20,90,1100,10,30,40,300,0.80,1.50,10,5,5,16,'cobertura',
   '[{"uf":"MT","inicio":"02-01","fim":"04-15"},{"uf":"GO","inicio":"02-01","fim":"04-15"}]',
   '{}','{semeadura,colheita}'),
  ('canola','Canola','canola','semente_generica',4,130,1500,5,20,30,450,0.40,1.70,40,20,20,14,'inverno',
   '[{"uf":"PR","inicio":"04-01","fim":"05-31"},{"uf":"RS","inicio":"04-15","fim":"06-15"}]',
   '{geada_floracao}','{semeadura,colheita}'),
  ('amendoim','Amendoim','amendoim','semente_generica',120,120,1600,10,28,38,500,0.50,4.00,0,10,15,20,'verao',
   '[{"uf":"SP","inicio":"10-01","fim":"11-30"}]',
   '{chuva_arranquio}','{semeadura,colheita}'),
  ('braquiaria','Braquiária (cobertura/semente)','braquiaria_semente','semente_generica',8,150,1700,15,30,40,500,0.80,0.40,0,0,0,14,'cobertura',
   '[{"uf":"MT","inicio":"01-15","fim":"03-31"},{"uf":"GO","inicio":"01-15","fim":"03-31"},{"uf":"MS","inicio":"01-15","fim":"03-31"}]',
   '{}','{semeadura}')
  ) AS c(code,name,prod,seed,seed_rate,cycle,gdd,tb,topt,tmax,water,drought,yield,n,p,k,hm,season,windows,risks,ops);

-- ---------------------------------------------------------------------------
-- Tipos de operação agrícola
-- ---------------------------------------------------------------------------
INSERT INTO onoobi.operation_types (code, name, needs_machine, implement_categories, power_categories, input_category,
       default_product_code, default_dose, uses_crop_seed, from_states, to_state, requires_planting, max_rain_mm_h, max_wind_kmh,
       labor_h_per_ha, effects, sort_order) VALUES
  ('analise_solo','Análise de solo',false,'{}','{}',NULL,NULL,NULL,false,
     '{vegetacao,preparado,arado,gradeado,corrigido,semeado,germinando,desenvolvimento,maduro,palhada}',NULL,false,99,NULL,0.02,'{"analise":true}',10),
  ('descompactacao','Descompactação (escarificação)',true,'{subsolador}','{trator}',NULL,NULL,NULL,false,
     '{vegetacao,palhada,preparado,corrigido}','preparado',false,1,NULL,0.15,'{"compaction":-25,"carga_motor":0.9}',20),
  ('subsolagem','Subsolagem',true,'{subsolador}','{trator}',NULL,NULL,NULL,false,
     '{vegetacao,palhada,preparado,arado,gradeado,corrigido}','preparado',false,1,NULL,0.18,'{"compaction":-40,"carga_motor":1.0}',25),
  ('aracao','Aração',true,'{arado}','{trator}',NULL,NULL,NULL,false,
     '{vegetacao,palhada,preparado,corrigido}','arado',false,1,NULL,0.2,'{"weeds":-60,"compaction":-15,"organic_matter_pct":-0.1,"carga_motor":0.95}',30),
  ('gradagem','Gradagem',true,'{grade}','{trator}',NULL,NULL,NULL,false,
     '{vegetacao,palhada,arado,corrigido,preparado}','gradeado',false,1,NULL,0.12,'{"weeds":-40,"carga_motor":0.8}',35),
  ('preparo_solo','Preparo do solo (nivelamento)',true,'{grade}','{trator}',NULL,NULL,NULL,false,
     '{vegetacao,palhada,arado,gradeado,corrigido}','preparado',false,1,NULL,0.1,'{"weeds":-30,"carga_motor":0.7}',36),
  ('calagem','Calagem',true,'{distribuidor_calcario}','{trator}','corretivo','calcario',2000,false,
     '{vegetacao,palhada,preparado,arado,gradeado,corrigido}','corrigido',false,1,NULL,0.08,'{"ph_por_t":0.3,"carga_motor":0.6}',40),
  ('gessagem','Gessagem',true,'{distribuidor_calcario}','{trator}','corretivo','gesso_agricola',1000,false,
     '{vegetacao,palhada,preparado,arado,gradeado,corrigido}','corrigido',false,1,NULL,0.08,'{"compaction":-5,"carga_motor":0.6}',45),
  ('adubacao','Adubação de base',true,'{distribuidor_fertilizante}','{trator}','fertilizante','npk_04_14_08',300,false,
     '{vegetacao,palhada,preparado,arado,gradeado,corrigido}',NULL,false,1,NULL,0.06,'{"fertility_por_100kg":2.5,"carga_motor":0.5}',50),
  ('dessecacao','Dessecação',true,'{pulverizador_arrasto}','{trator,pulverizador_autopropelido,drone}','defensivo','herbicida_dessecante',2.5,false,
     '{vegetacao,palhada}','preparado',false,0.5,15,0.04,'{"weeds":-85,"carga_motor":0.45}',55),
  ('semeadura','Semeadura (convencional)',true,'{plantadeira,semeadora}','{trator}','semente',NULL,NULL,true,
     '{preparado,gradeado,corrigido}','semeado',false,1,NULL,0.08,'{"carga_motor":0.75}',60),
  ('plantio_direto','Plantio direto',true,'{plantadeira,semeadora}','{trator}','semente',NULL,NULL,true,
     '{palhada,preparado,corrigido}','semeado',false,1,NULL,0.08,'{"carga_motor":0.8,"organic_matter_pct":0.05}',61),
  ('herbicida','Aplicação de herbicida',true,'{pulverizador_arrasto}','{trator,pulverizador_autopropelido,drone}','defensivo','herbicida_seletivo',1.5,false,
     '{germinando,desenvolvimento}',NULL,true,0.5,15,0.04,'{"weeds":-80,"carga_motor":0.45}',70),
  ('fungicida','Aplicação de fungicida',true,'{pulverizador_arrasto}','{trator,pulverizador_autopropelido,drone}','defensivo','fungicida',0.5,false,
     '{desenvolvimento,maduro}',NULL,true,0.5,15,0.04,'{"diseases":-70,"carga_motor":0.45}',71),
  ('inseticida','Aplicação de inseticida',true,'{pulverizador_arrasto}','{trator,pulverizador_autopropelido,drone}','defensivo','inseticida',0.3,false,
     '{germinando,desenvolvimento}',NULL,true,0.5,15,0.04,'{"pests":-75,"carga_motor":0.45}',72),
  ('adubacao_cobertura','Adubação de cobertura',true,'{distribuidor_fertilizante}','{trator}','fertilizante','ureia',150,false,
     '{germinando,desenvolvimento}',NULL,true,1,NULL,0.05,'{"n_por_100kg_produto":45,"carga_motor":0.5}',75),
  ('irrigacao','Irrigação',true,'{}','{irrigacao}',NULL,NULL,NULL,false,
     '{semeado,germinando,desenvolvimento}',NULL,false,99,NULL,0.01,'{"soil_moisture_pct":35}',80),
  ('monitoramento_pragas','Monitoramento de pragas',false,'{}','{}',NULL,NULL,NULL,false,
     '{semeado,germinando,desenvolvimento,maduro}',NULL,true,99,NULL,0.03,'{"monitorado":true}',85),
  ('colheita','Colheita',true,'{plataforma}','{colheitadeira}',NULL,NULL,NULL,false,
     '{maduro}','palhada',true,0.5,NULL,0.15,'{"carga_motor":0.9}',90),
  ('manejo_palhada','Manejo da palhada',true,'{grade}','{trator}',NULL,NULL,NULL,false,
     '{palhada}','palhada',false,1,NULL,0.06,'{"organic_matter_pct":0.1,"weeds":-20,"carga_motor":0.6}',95);

-- ---------------------------------------------------------------------------
-- Catálogo da concessionária (marcas FICTÍCIAS)
-- ---------------------------------------------------------------------------
INSERT INTO onoobi.machine_models (category, brand, model, self_propelled, power_hp, required_power_hp, work_width_m, work_speed_kmh,
       field_efficiency, fuel_lph, capacity, weight_kg, price_cents, lifespan_hours, maintenance_cents_per_hour, operations, rental_cents_per_hour) VALUES
  ('trator','Agromax','TX-110',false,110,NULL,NULL,NULL,0.75,10,180,4800,38000000,12000,2500,'{}',18000),
  ('trator','Terraforte','T-180',false,180,NULL,NULL,NULL,0.75,16,300,7200,72000000,12000,3800,'{}',29000),
  ('trator','Campeira','4x4 260',false,260,NULL,NULL,NULL,0.78,23,450,10500,110000000,14000,5200,'{}',42000),
  ('trator','Agromax','TX-400 Articulado',false,400,NULL,NULL,NULL,0.80,36,900,17500,230000000,15000,8500,'{}',85000),
  ('colheitadeira','Cerrado Tech','C-7 Axial',true,380,NULL,NULL,6.0,0.70,42,10500,16000,210000000,8000,9500,'{colheita}',95000),
  ('colheitadeira','Cerrado Tech','C-9 Axial',true,520,NULL,NULL,6.5,0.72,58,14000,19500,320000000,9000,13000,'{colheita}',140000),
  ('plataforma','Vale Implementos','Draper 30 pés',false,NULL,NULL,9.1,NULL,0.75,0,NULL,3800,38000000,8000,600,'{colheita}',NULL),
  ('plataforma','Vale Implementos','Draper 40 pés',false,NULL,NULL,12.2,NULL,0.75,0,NULL,4600,52000000,8000,800,'{colheita}',NULL),
  ('plataforma','Vale Implementos','Plataforma milho 12 linhas',false,NULL,NULL,5.4,NULL,0.75,0,NULL,4200,46000000,8000,700,'{colheita}',NULL),
  ('plantadeira','Vale Implementos','PL-12 (12 linhas)',false,NULL,120,6.0,6.0,0.65,0,3000,5200,32000000,6000,900,'{semeadura,plantio_direto}',14000),
  ('plantadeira','Vale Implementos','PL-24 (24 linhas)',false,NULL,220,12.0,7.0,0.68,0,6000,9800,78000000,7000,1800,'{semeadura,plantio_direto}',30000),
  ('plantadeira','Vale Implementos','PL-36 (36 linhas)',false,NULL,320,18.0,7.5,0.70,0,9000,14500,135000000,8000,2600,'{semeadura,plantio_direto}',52000),
  ('semeadora','Pampa','SD-25 (cereais)',false,NULL,100,4.25,7.0,0.70,0,2200,3600,18000000,6000,600,'{semeadura,plantio_direto}',9000),
  ('pulverizador_arrasto','Pampa','PA-2000 (24 m)',false,NULL,90,24.0,12.0,0.60,0,2000,2800,16000000,5000,500,'{dessecacao,herbicida,fungicida,inseticida}',8000),
  ('pulverizador_autopropelido','Cerrado Tech','Autopropelido 3500 (36 m)',true,230,NULL,36.0,18.0,0.62,22,3500,11000,155000000,8000,6000,'{dessecacao,herbicida,fungicida,inseticida}',60000),
  ('distribuidor_fertilizante','Vale Implementos','DF-12 (lanço 18 m)',false,NULL,75,18.0,12.0,0.65,0,12000,2400,9500000,5000,300,'{adubacao,adubacao_cobertura}',5000),
  ('distribuidor_calcario','Vale Implementos','DC-8 (10 m)',false,NULL,90,10.0,10.0,0.65,0,8000,3200,12000000,5000,400,'{calagem,gessagem}',6000),
  ('subsolador','Terraforte','SB-7 (7 hastes)',false,NULL,200,3.5,6.0,0.80,0,NULL,2900,14000000,6000,700,'{subsolagem,descompactacao}',8000),
  ('grade','Terraforte','GA-32 aradora',false,NULL,160,3.6,6.5,0.80,0,NULL,4100,15000000,6000,600,'{gradagem,preparo_solo,manejo_palhada}',7000),
  ('grade','Terraforte','GN-60 niveladora',false,NULL,120,6.0,8.0,0.80,0,NULL,3300,11000000,6000,450,'{gradagem,preparo_solo,manejo_palhada}',5500),
  ('arado','Terraforte','AR-4 discos',false,NULL,110,1.4,6.0,0.80,0,NULL,1300,6500000,6000,250,'{aracao}',3500),
  ('carreta_graneleira','Vale Implementos','CG-19 (19 t)',false,NULL,120,NULL,NULL,0.75,0,19000,6500,16000000,8000,300,'{}',6000),
  ('irrigacao','Cerrado Tech','Pivô central PV-100',true,NULL,NULL,500.0,0.25,0.90,0,NULL,30000,180000000,25000,1500,'{irrigacao}',NULL),
  ('drone','AeroAgro','D-40 pulverizador',true,NULL,NULL,9.0,20.0,0.50,0,40,90,18000000,2000,1200,'{dessecacao,herbicida,fungicida,inseticida,monitoramento_pragas}',9000),
  ('caminhao_agricola','Campeira','CA-24 graneleiro',true,330,NULL,NULL,NULL,0.75,25,24000,11000,65000000,15000,2500,'{}',NULL);

-- ---------------------------------------------------------------------------
-- Parâmetros configuráveis
-- ---------------------------------------------------------------------------
INSERT INTO onoobi.settings (key, value, description) VALUES
('fretes', '{
  "custos": {
    "diesel_onc_l": 6.20,
    "consumo_km_l": {"truck_3e":3.2,"bitruck_4e":2.9,"carreta_5e":2.6,"carreta_ls_6e":2.4,"bitrem_7e":2.2,"rodotrem_9e":1.9,"bitrenzao_9e":1.9},
    "pedagio_onc_por_eixo_100km": 9.5,
    "pneus_onc_por_eixo_km": 0.035,
    "manutencao_onc_km": 0.45,
    "depreciacao_onc_km": 0.55,
    "seguro_pct_valor_carga": 0.12,
    "mao_de_obra_onc_hora": 28,
    "velocidade_media_kmh": 60,
    "horas_carga_descarga": 4,
    "fator_retorno_vazio": 0.6,
    "margem_pct": 18,
    "fator_rodoviario": 1.25,
    "axles_padrao": 6,
    "config_padrao": "carreta_ls_6e"
  },
  "multa_cancelamento_pct": 5,
  "multa_atraso_pct": 10,
  "fator_penalidade_avaria": 1
}', 'Custos e regras de fretes'),
('piso_antt', '{
  "ativo": false,
  "aviso": "Coeficientes de EXEMPLO. Antes de ativar, substitua pelos coeficientes da resolução ANTT vigente (piso mínimo de frete: CCD em R$/km e CC em R$ por tipo de carga e número de eixos).",
  "fator_onc_por_real": 1.0,
  "tabela": {
    "granel_solido": {"5": {"ccd": 0, "cc": 0}, "6": {"ccd": 0, "cc": 0}, "7": {"ccd": 0, "cc": 0}, "9": {"ccd": 0, "cc": 0}},
    "granel_liquido": {"5": {"ccd": 0, "cc": 0}, "6": {"ccd": 0, "cc": 0}, "7": {"ccd": 0, "cc": 0}, "9": {"ccd": 0, "cc": 0}},
    "carga_geral": {"5": {"ccd": 0, "cc": 0}, "6": {"ccd": 0, "cc": 0}, "7": {"ccd": 0, "cc": 0}, "9": {"ccd": 0, "cc": 0}}
  }
}', 'Piso mínimo de frete (ANTT) — desativado até o administrador cadastrar os coeficientes vigentes'),
('economia', '{
  "variacao_diaria_max_pct": 3,
  "sensibilidade_oferta_demanda": 0.5,
  "peso_mercado_real": 0.3,
  "fator_indice_onc_por_real": 1.0,
  "sazonalidade_fretes": {"1":1.05,"2":1.15,"3":1.2,"4":1.1,"5":1.0,"6":1.0,"7":1.05,"8":1.0,"9":0.95,"10":0.95,"11":0.95,"12":1.0},
  "npc": {"gerar_fretes": true, "toneladas_abertas_minimas": 300, "max_ordens_abertas": 6}
}', 'Economia dinâmica e agentes automatizados'),
('silos', '{
  "quebra_tecnica_secagem_pct": 0.3,
  "custo_secagem_onc_por_t_ponto": 1.2,
  "custo_limpeza_onc_por_t": 0.8,
  "limiar_amarelo_pct": 70,
  "limiar_laranja_pct": 85,
  "limiar_vermelho_pct": 95
}', 'Armazenagem e beneficiamento'),
('telemetria', '{
  "modo_correspondencia": "flexivel",
  "velocidade_max_plausivel_kmh": 150,
  "tolerancia_excesso_velocidade_pct": 10,
  "permitir_entrega_declarada": true,
  "intervalo_amostra_s": 10,
  "horas_direcao_alerta": 5.5,
  "minutos_parado_para_descanso": 5,
  "razao_distancia_minima": 0.0,
  "duracao_minima_viagem_s": 60,
  "aplicar_multas_do_jogo": false,
  "janela_timestamp_s": 300
}', 'Validação da telemetria do ETS2. razao_distancia_minima = 0 desativa a checagem até ser calibrada.'),
('banco', '{"limite_por_conta_onc": 500000, "juros_mensal_pct": 1.5, "prazo_max_meses": 60}', 'ONOOBI BANK'),
('simulacao', '{"intervalo_ciclo_s": 5, "usar_clima_real_quando_escala_1": true}', 'Processamento contínuo'),
('cadastro', '{"auto_cadastro_motorista": true, "saldo_inicial_motorista_onc": 5000}', 'Cadastro de novos usuários'),
('veiculos', '{"precos_onc": {"truck_3e": 420000, "bitruck_4e": 520000, "carreta_5e": 780000, "carreta_ls_6e": 920000, "bitrem_7e": 1150000, "rodotrem_9e": 1450000, "bitrenzao_9e": 1400000}, "revenda_pct": 70, "manutencao_onc_km": 0.45}', 'Preços virtuais de caminhões por configuração'),
('fazendas', '{"mao_de_obra_onc_hora": 32, "perda_colheita_pct": 2, "estoque_baixo_kg": 2000, "estoque_baixo_l": 100, "horas_revisao": 250, "custo_revisao_onc_hora_motor": 6}', 'Parâmetros de operação das fazendas');
