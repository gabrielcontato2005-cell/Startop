-- Catálogo de pedidos para o cliente (/pedir): o cliente escolhe os sabores, pede e acompanha a entrega
-- por um link próprio. O pedido entra no sistema como "novo" e a equipe confirma (preço, taxa e estoque).
alter table public.pedidos
  add column if not exists canal text not null default 'sistema' check (canal in ('sistema', 'catalogo')),
  -- código do link de acompanhamento (/pedir/p/<codigo>); só os pedidos do catálogo têm
  add column if not exists codigo_acompanhamento text unique,
  add column if not exists utm_source text,
  add column if not exists utm_campaign text,
  add column if not exists utm_content text,
  add column if not exists fbclid text,
  -- anti-robô do catálogo (hash do IP, nunca o IP)
  add column if not exists ip_hash text;

create index if not exists pedidos_canal_idx on public.pedidos (canal, data_agendada) where canal <> 'sistema';
create index if not exists pedidos_ip_hash_idx on public.pedidos (ip_hash, criado_em) where ip_hash is not null;

alter table public.clientes
  add column if not exists veio_do_catalogo boolean not null default false;
