-- De onde veio a venda, marcado na hora do pedido. "trafego" alimenta a Sala de tráfego com venda real
-- (clientes novos que chegaram pelos anúncios). Pedidos antigos ficam sem marca (null).
alter table public.pedidos
  add column if not exists origem_venda text
  check (origem_venda in ('trafego', 'indicacao', 'recorrente', 'avulsa'));

create index if not exists pedidos_origem_venda_idx on public.pedidos (origem_venda, data_agendada)
  where origem_venda is not null;
