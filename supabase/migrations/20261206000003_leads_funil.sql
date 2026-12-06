-- Funil do formulário da Ápice: até qual pergunta cada visita chegou, para ver onde as pessoas desistem.
-- Uma linha por visita (o mesmo evento_id do lead), sem dado pessoal: só a etapa, a ordem e o canal.

create table public.leads_funil (
  evento_id text primary key,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  etapa text not null,
  ordem int not null,
  canal text not null default 'direto',
  concluiu boolean not null default false
);

create index leads_funil_criado_em_idx on public.leads_funil (criado_em desc);

create trigger leads_funil_tocar before update on public.leads_funil
  for each row execute function public.tocar_atualizado_em();

alter table public.leads_funil enable row level security;
revoke all on public.leads_funil from anon, authenticated;
grant all on public.leads_funil to service_role;
