-- Leads do formulário público da Ápice (/aplicar): respostas, nota, temperatura e de onde o lead veio.
-- Como as outras tabelas: RLS ligado e sem política. Só o servidor do app grava (formulário) e lê (painel do dono).

create table public.leads (
  id uuid primary key default gen_random_uuid(),
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  nome text not null,
  whatsapp text not null,
  loja text,
  cidade text,
  respostas jsonb not null default '{}'::jsonb,
  pontuacao int not null check (pontuacao between 0 and 100),
  temperatura text not null check (temperatura in ('quente', 'morno', 'frio')),
  rota text not null check (rota in ('whatsapp', 'contato', 'conteudo', 'aprender')),
  motivo text,
  status text not null default 'novo' check (status in ('novo', 'em_contato', 'reuniao', 'fechado', 'perdido')),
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
  segundos_para_responder int
);

create index leads_criado_em_idx on public.leads (criado_em desc);
create index leads_temperatura_idx on public.leads (temperatura, criado_em desc);
create index leads_ip_hash_idx on public.leads (ip_hash, criado_em desc);

create trigger leads_tocar before update on public.leads
  for each row execute function public.tocar_atualizado_em();

alter table public.leads enable row level security;
revoke all on public.leads from anon, authenticated;
grant all on public.leads to service_role;
