-- Rota emergencial: em caso extremo (cliente zerado, sem rota na região), entrega abaixo do mínimo com taxa mais alta.
-- Começa DESLIGADA: o dono confere os valores em WhatsApp → ⚙️ Robô e liga.
alter table public.whatsapp_config
  add column emergencial_ligada boolean not null default false,
  add column emergencial_faixas jsonb not null default
    '[{"ate_km":20,"valor_centavos":6000},{"ate_km":50,"valor_centavos":10000},{"ate_km":90,"valor_centavos":15000},{"ate_km":99999,"valor_centavos":20000}]'::jsonb;

-- Follow-up até o cliente responder ou pedir para sair (regra do dono): limite sobe de 30 para 365 mensagens.
alter table public.whatsapp_config drop constraint if exists whatsapp_config_followup_max_check;
alter table public.whatsapp_config add constraint whatsapp_config_followup_max_check check (followup_max between 0 and 365);
update public.whatsapp_config set followup_max = 365 where id;
