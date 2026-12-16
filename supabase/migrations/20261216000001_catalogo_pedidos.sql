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

-- Foto e vídeo de cada sabor no catálogo (valem para todos os tamanhos do sabor).
-- Os arquivos ficam no Storage do Supabase, bucket público "catalogo"; aqui fica só o endereço.
alter table public.sabores
  add column if not exists foto_url text,
  add column if not exists video_url text;

do $$
begin
  if exists (select 1 from information_schema.tables where table_schema = 'storage' and table_name = 'buckets') then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('catalogo', 'catalogo', true, 52428800, array['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/quicktime', 'video/webm'])
    on conflict (id) do nothing;
  end if;
end $$;
