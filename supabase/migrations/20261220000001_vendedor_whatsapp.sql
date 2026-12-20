-- Vendedor 24h no WhatsApp: robô de IA ligado à API oficial da Meta (Cloud API).
-- Cada número que conversa vira um contato; cada mensagem (do cliente, do robô ou da equipe) fica guardada.
-- Mesmo padrão das outras tabelas: RLS ligado, só o servidor lê e grava.

create table public.whatsapp_contatos (
  id uuid primary key default gen_random_uuid(),
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  -- só dígitos, com DDI: 5521999998888
  whatsapp text not null unique,
  -- número como a Meta manda (no Brasil às vezes sem o 9): é para ele que as respostas vão
  wa_id text,
  nome text,
  nome_perfil text,
  loja text,
  cidade text,
  etapa text not null default 'novo'
    check (etapa in ('novo', 'conversando', 'interessado', 'negociando', 'fechou', 'perdido', 'nao_incomodar')),
  origem text not null default 'whatsapp' check (origem in ('whatsapp', 'formulario', 'anuncio')),
  -- anúncio de clique para o WhatsApp que trouxe a pessoa (referral da Meta)
  anuncio jsonb,
  lead_atacado_id uuid references public.leads_atacado (id) on delete set null,
  cliente_id uuid references public.clientes (id) on delete set null,
  robo_ativo boolean not null default true,
  -- a equipe respondeu à mão: o robô fica quieto até esse horário
  robo_pausado_ate timestamptz,
  ultima_entrada_em timestamptz,
  ultima_saida_em timestamptz,
  followups_enviados int not null default 0,
  ultimo_followup_em timestamptz,
  -- trava para duas mensagens seguidas não gerarem duas respostas
  processando_desde timestamptz,
  observacoes text,
  nao_lidas int not null default 0
);

create index whatsapp_contatos_ultima_idx on public.whatsapp_contatos (greatest(ultima_entrada_em, ultima_saida_em) desc nulls last);
create index whatsapp_contatos_etapa_idx on public.whatsapp_contatos (etapa);

create trigger whatsapp_contatos_tocar before update on public.whatsapp_contatos
  for each row execute function public.tocar_atualizado_em();

create table public.whatsapp_mensagens (
  id uuid primary key default gen_random_uuid(),
  criado_em timestamptz not null default now(),
  contato_id uuid not null references public.whatsapp_contatos (id) on delete cascade,
  direcao text not null check (direcao in ('entrada', 'saida')),
  autor text not null check (autor in ('cliente', 'robo', 'equipe', 'followup')),
  tipo text not null default 'text',
  texto text,
  -- id da mensagem na Meta (wamid): evita gravar duas vezes a mesma entrega do webhook
  wa_id text unique,
  midia_id text,
  status text,
  erro text,
  -- entrada já respondida pelo robô (ou pela equipe)
  respondida boolean not null default false
);

create index whatsapp_mensagens_contato_idx on public.whatsapp_mensagens (contato_id, criado_em);
create index whatsapp_mensagens_pendentes_idx on public.whatsapp_mensagens (contato_id) where direcao = 'entrada' and not respondida;

-- Configuração do robô (uma linha). Começa DESLIGADO: o dono liga na tela do WhatsApp quando tudo estiver testado.
create table public.whatsapp_config (
  id boolean primary key default true check (id),
  robo_ligado boolean not null default false,
  followup_ligado boolean not null default false,
  -- quantos follow-ups no máximo para quem parou de responder (1 por dia)
  followup_max int not null default 7 check (followup_max between 0 and 30),
  -- modelos aprovados no Gerenciador do WhatsApp, separados por vírgula, usados em rodízio
  followup_modelos text not null default 'retomar_conversa_1,retomar_conversa_2,retomar_conversa_3',
  -- primeiro contato com quem preencheu o formulário /atacado e não chamou no WhatsApp
  modelo_formulario text not null default 'boas_vindas_formulario',
  modelo_idioma text not null default 'pt_BR',
  -- equipe respondeu à mão: robô pausa esse tanto de horas naquela conversa
  pausa_equipe_horas int not null default 12 check (pausa_equipe_horas between 0 and 720),
  modelo_ia text not null default 'claude-opus-5-5',
  -- regras e informações extras que o dono quer que o vendedor siga
  instrucoes text not null default '',
  atualizado_em timestamptz not null default now()
);
insert into public.whatsapp_config (id) values (true);

alter table public.whatsapp_contatos enable row level security;
alter table public.whatsapp_mensagens enable row level security;
alter table public.whatsapp_config enable row level security;
revoke all on public.whatsapp_contatos, public.whatsapp_mensagens, public.whatsapp_config from anon, authenticated;
grant all on public.whatsapp_contatos, public.whatsapp_mensagens, public.whatsapp_config to service_role;

-- Degustação: o robô anota o dia e o período que o lojista quer; a equipe confirma na tela e o cliente recebe a confirmação.
create table public.degustacoes (
  id uuid primary key default gen_random_uuid(),
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  contato_id uuid references public.whatsapp_contatos (id) on delete set null,
  nome text,
  loja text,
  whatsapp text not null,
  endereco text,
  cidade text,
  data date not null,
  periodo text not null check (periodo in ('manha', 'tarde')),
  observacoes text,
  -- ponto no mapa, achado na primeira vez que a rota do dia abre
  lat numeric(9, 6),
  lng numeric(9, 6),
  status text not null default 'pedida' check (status in ('pedida', 'confirmada', 'feita', 'cancelada'))
);
create index degustacoes_data_idx on public.degustacoes (data, status);
create trigger degustacoes_tocar before update on public.degustacoes
  for each row execute function public.tocar_atualizado_em();
alter table public.degustacoes enable row level security;
revoke all on public.degustacoes from anon, authenticated;
grant all on public.degustacoes to service_role;

alter table public.whatsapp_config
  add column degustacao_ligada boolean not null default true,
  -- dias, horários e regiões em que a equipe faz degustação (o robô segue isso ao oferecer)
  add column degustacao_regras text not null default 'Segunda a sábado, de manhã (9h às 12h) ou à tarde (14h às 17h), na loja do cliente na Costa Verde. Só para quem tem ou vai abrir um negócio (açaiteria, sorveteria, lanchonete, mercado).';

-- Rota do dia: o ponto no mapa do cliente (clientes.lat/lng) é achado uma vez e guardado.
-- Se o endereço mudar, apaga o ponto para achar de novo.
create or replace function public.limpar_ponto_cliente() returns trigger language plpgsql as $$
begin
  if (new.logradouro, new.numero, new.bairro, new.cidade, new.cep) is distinct from (old.logradouro, old.numero, old.bairro, old.cidade, old.cep)
     and (new.lat, new.lng) is not distinct from (old.lat, old.lng) then
    new.lat := null;
    new.lng := null;
  end if;
  return new;
end $$;
create trigger clientes_limpar_ponto before update on public.clientes
  for each row execute function public.limpar_ponto_cliente();
