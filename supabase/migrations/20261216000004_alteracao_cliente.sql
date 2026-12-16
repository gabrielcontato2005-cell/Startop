-- Cliente pode alterar o próprio pedido do catálogo enquanto ele está "novo" (antes da confirmação).
alter table public.pedidos add column if not exists alterado_pelo_cliente_em timestamptz;

-- Notificação no celular da equipe (push) quando chega ou muda pedido do catálogo.
create table if not exists public.push_inscricoes (
  id uuid primary key default gen_random_uuid(),
  usuario_id uuid not null references public.usuarios (id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  aparelho text,
  criado_em timestamptz not null default now()
);
alter table public.push_inscricoes enable row level security;

-- Par de chaves VAPID do envio de push (uma linha). Fica só no servidor: sem política de leitura.
create table if not exists public.push_chaves (
  id boolean primary key default true check (id),
  publica text not null,
  privada text not null
);
alter table public.push_chaves enable row level security;
