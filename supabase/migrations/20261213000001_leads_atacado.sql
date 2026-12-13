-- Leads do formulário público do atacado StarTop (/atacado): lojistas que querem comprar caixas de açaí e sorvete.
-- Separado da tabela leads (Ápice) para cada painel ter seus números. Mesmo padrão: RLS ligado, só o servidor lê e grava.

create table public.leads_atacado (
  id uuid primary key default gen_random_uuid(),
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  nome text not null,
  whatsapp text not null,
  instagram text,
  cidade text,
  respostas jsonb not null default '{}'::jsonb,
  pontuacao int not null check (pontuacao between 0 and 100),
  temperatura text not null check (temperatura in ('quente', 'morno', 'frio')),
  rota text not null check (rota in ('whatsapp', 'contato', 'catalogo')),
  motivo text,
  status text not null default 'novo' check (status in ('novo', 'em_contato', 'degustacao', 'fechado', 'perdido')),
  canal text not null default 'direto',
  utm_source text,
  utm_medium text,
  utm_campaign text,
  utm_content text,
  utm_term text,
  fbclid text,
  ref text,
  pagina text,
  referencia text,
  evento_id text unique,
  ip_hash text,
  user_agent text,
  segundos_para_responder int,
  clicou_whatsapp_em timestamptz
);

create index leads_atacado_criado_em_idx on public.leads_atacado (criado_em desc);
create index leads_atacado_ip_hash_idx on public.leads_atacado (ip_hash, criado_em desc);

create trigger leads_atacado_tocar before update on public.leads_atacado
  for each row execute function public.tocar_atualizado_em();

alter table public.leads_atacado enable row level security;
revoke all on public.leads_atacado from anon, authenticated;
grant all on public.leads_atacado to service_role;

-- Funil: até qual pergunta cada visita chegou (sem dado pessoal), para ver onde as pessoas desistem.
create table public.leads_atacado_funil (
  evento_id text primary key,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  etapa text not null,
  ordem int not null,
  canal text not null default 'direto',
  concluiu boolean not null default false
);

create index leads_atacado_funil_criado_em_idx on public.leads_atacado_funil (criado_em desc);

create trigger leads_atacado_funil_tocar before update on public.leads_atacado_funil
  for each row execute function public.tocar_atualizado_em();

alter table public.leads_atacado_funil enable row level security;
revoke all on public.leads_atacado_funil from anon, authenticated;
grant all on public.leads_atacado_funil to service_role;
