-- LOGOS 2.0 — evolução do esquema. Só acrescenta: nenhum dado da 1.0 é apagado.

alter table public.bible_editions
  add column publisher text check (char_length(publisher) <= 80);

alter table public.profiles
  add column searchable boolean not null default true,
  add column goal_reminders boolean not null default true,
  add column consistency_days smallint not null default 5 check (consistency_days between 1 and 7);
create index profiles_username_prefix_idx on public.profiles (username text_pattern_ops);

-- meta por tempo, por páginas ou pelas duas (target = minutos, target_pages = páginas)
alter table public.reading_goals drop constraint reading_goals_metric_check;
alter table public.reading_goals
  add column target_pages int check (target_pages between 1 and 100000),
  add constraint reading_goals_metric_check check (metric in ('minutes', 'pages', 'both')),
  add constraint reading_goals_both_check check ((metric = 'both') = (target_pages is not null));

-- referência de idempotência: a mesma mudança de XP não pode ser lançada duas vezes
alter table public.user_xp_transactions add column idempotency_key text;
update public.user_xp_transactions t set idempotency_key = q.k from (
  select id, kind || ':' || source_key || ':' || reference_date || ':'
    || row_number() over (partition by user_id, kind, source_key, reference_date order by id) as k
  from public.user_xp_transactions) q where q.id = t.id;
alter table public.user_xp_transactions alter column idempotency_key set not null;
create unique index user_xp_transactions_idempotency_key
  on public.user_xp_transactions (user_id, idempotency_key);

-- comunidades: identificador único e papel de dono
create function private.slugify(p_text text) returns text
language sql immutable set search_path = '' as $$
  select btrim(left(regexp_replace(translate(lower(p_text),
    'áàâãäéèêëíìîïóòôõöúùûüçñ', 'aaaaaeeeeiiiiooooouuuucn'), '[^a-z0-9]+', '-', 'g'), 30), '-')
$$;
create function private.new_slug(p_name text) returns text
language plpgsql volatile set search_path = '' as $$
declare v_base text := private.slugify(p_name); v_slug text;
begin
  if char_length(v_base) < 3 then v_base := btrim('grupo-' || v_base, '-'); end if;
  v_slug := v_base;
  while exists (select 1 from public.communities where slug = v_slug) loop
    v_slug := v_base || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 5);
  end loop;
  return v_slug;
end $$;

alter table public.communities add column slug text;
do $$
declare r record;
begin
  for r in select id, name from public.communities order by created_at loop
    update public.communities set slug = private.new_slug(r.name) where id = r.id;
  end loop;
end $$;
alter table public.communities alter column slug set not null,
  add constraint communities_slug_check check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) between 3 and 40),
  add constraint communities_slug_key unique (slug);

alter table public.community_members drop constraint community_members_role_check;
alter table public.community_members
  add constraint community_members_role_check check (role in ('owner', 'admin', 'member'));
-- quem criou vira dono; se já saiu, a pessoa administradora mais antiga
update public.community_members m set role = 'owner' from (
  select distinct on (cm.community_id) cm.community_id, cm.user_id
    from public.community_members cm join public.communities c on c.id = cm.community_id
   where cm.role = 'admin'
   order by cm.community_id, (cm.user_id = c.created_by) desc nulls last, cm.joined_at) f
 where m.community_id = f.community_id and m.user_id = f.user_id;
create unique index community_members_one_owner on public.community_members (community_id) where role = 'owner';

-- desafios: sequência em grupo e conclusão coletiva
alter table public.community_challenges drop constraint community_challenges_kind_check;
alter table public.community_challenges
  add column completed_on date,
  add constraint community_challenges_kind_check
    check (kind in ('reading_days', 'collective_pages', 'collective_minutes', 'group_streak')),
  add constraint community_challenges_streak_check
    check (kind <> 'group_streak' or target <= ends_on - starts_on + 1);

-- notificações: entidade relacionada e chave contra repetição
alter table public.notifications
  add column entity_type text, add column entity_id text, add column dedupe_key text;
create unique index notifications_dedupe_key on public.notifications (user_id, dedupe_key) where dedupe_key is not null;

create table public.user_blocks (
  blocker_id uuid not null references public.profiles (id) on delete cascade,
  blocked_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);
create index user_blocks_blocked_idx on public.user_blocks (blocked_id);

create table public.reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references public.profiles (id) on delete cascade,
  target_type text not null check (target_type in ('user', 'community')),
  -- sem chave estrangeira: a denúncia sobrevive à exclusão do alvo
  target_id uuid not null,
  reason text not null check (reason in ('conteudo', 'assedio', 'perfil_falso', 'spam', 'outro')),
  details text not null default '' check (char_length(details) <= 1000),
  status text not null default 'open' check (status in ('open', 'reviewed', 'dismissed')),
  created_at timestamptz not null default now()
);
create index reports_reporter_idx on public.reports (reporter_id, created_at);
create unique index reports_one_open on public.reports (reporter_id, target_type, target_id) where status = 'open';

-- auditoria administrativa: sem acesso pela API, consultada só no painel do Supabase
create table public.audit_logs (
  id bigint generated always as identity primary key,
  actor_id uuid references public.profiles (id) on delete set null,
  action text not null,
  entity_type text not null,
  entity_id text not null,
  details jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index audit_logs_entity_idx on public.audit_logs (entity_type, entity_id, id);
create index audit_logs_actor_idx on public.audit_logs (actor_id);
