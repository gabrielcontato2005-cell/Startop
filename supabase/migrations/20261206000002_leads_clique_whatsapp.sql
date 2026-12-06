-- Sinal de interesse real: hora em que o lead tocou em "Falar no WhatsApp" (ou foi levado até lá) na tela final.
alter table public.leads add column clicou_whatsapp_em timestamptz;
