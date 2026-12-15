create table prospeccao.atividades_agentes (
  id bigint generated always as identity primary key,
  agente text not null,
  origem_id bigint not null,
  tipo text not null,
  clinica text,
  detalhe text,
  criado_em timestamptz not null default now(),
  unique (agente, origem_id)
);
create index atividades_agentes_recentes on prospeccao.atividades_agentes (criado_em desc);
alter table prospeccao.atividades_agentes enable row level security;
revoke all on prospeccao.atividades_agentes from anon, authenticated;
comment on table prospeccao.atividades_agentes is 'O que cada agente de IA fez. Sem conteúdo de conversa. Acesso só pelo servidor.';
