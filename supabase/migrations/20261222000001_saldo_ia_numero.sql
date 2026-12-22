-- Número da Meta trocável sem redeploy e controle do saldo gasto com a IA do vendedor.
alter table whatsapp_config
  add column if not exists phone_number_id text,
  add column if not exists ia_saldo_usd numeric(10,4) not null default 5,
  add column if not exists ia_gasto_usd numeric(12,6) not null default 0,
  add column if not exists ia_aviso_pouco boolean not null default false,
  add column if not exists ia_aviso_acabou boolean not null default false;
