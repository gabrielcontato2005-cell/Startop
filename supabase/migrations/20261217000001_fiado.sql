-- Fiado: o cliente paga depois (até 7 dias) e por isso não leva o desconto de volume.
-- Só a equipe marca, na hora de confirmar o pedido (ou no novo pedido / edição).
alter table public.pedidos add column if not exists fiado boolean not null default false;
