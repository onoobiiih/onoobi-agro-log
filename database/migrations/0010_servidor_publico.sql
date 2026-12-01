-- ONOOBI AGRO LOG — v0.2.2: servidor público (cadastro aberto com caminhão inicial)
-- Motorista que se cadastra sozinho recebe um caminhão virtual CEDIDO (valor de compra 0 ONC,
-- então não pode ser revendido para gerar saldo). Para desligar: "caminhao_inicial": null
-- em Administração → Parâmetros → cadastro.
UPDATE onoobi.settings
   SET value = value || '{"caminhao_inicial": {"config": "carreta_ls_6e", "carreta": "graneleira", "modelo": "Cavalo 6x2 + carreta LS graneleira (cedido)"}}'::jsonb,
       updated_at = now()
 WHERE key = 'cadastro' AND NOT (value ? 'caminhao_inicial');

UPDATE onoobi.schema_info SET value = '10' WHERE key = 'schema_version';
