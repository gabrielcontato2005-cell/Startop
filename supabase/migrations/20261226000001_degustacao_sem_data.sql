-- Degustação: o robô só anota o interesse; quem marca o dia é a equipe, depois de falar com o cliente (regra do dono, 25/12/2026).
alter table public.degustacoes alter column data drop not null;
alter table public.degustacoes alter column periodo drop not null;
