-- LOGOS 1.0 — estrutura de dados
-- Convenções:
--   * schema public  : tabelas (com RLS) e funções RPC chamadas pelo aplicativo
--   * schema private : regras de negócio e configuração, nunca expostas pela API
--   * datas de leitura são `date` no fuso do leitor; instantes são `timestamptz`
--   * XP, minutos e páginas são sempre inteiros

create schema if not exists private;
revoke all on schema private from public;

-- ---------------------------------------------------------------- referência
create table public.bible_translations (
  code text primary key,
  name text not null,
  catholic_canon boolean not null default false,
  sort_order int not null
);

create table public.bible_books (
  id smallint primary key,
  name text not null unique,
  testament text not null check (testament in ('AT', 'NT')),
  chapters smallint not null check (chapters > 0),
  chapters_catholic smallint not null check (chapters_catholic > 0),
  max_chapter smallint not null,
  deuterocanonical boolean not null default false,
  sort_order smallint not null unique
);

-- -------------------------------------------------------------------- perfis
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text not null check (username ~ '^[a-z0-9_.]{3,24}$'),
  full_name text not null check (char_length(btrim(full_name)) between 2 and 80),
  avatar_path text check (char_length(avatar_path) <= 300),
  timezone text not null default 'America/Sao_Paulo',
  reading_days smallint[] not null default '{0,1,2,3,4,5,6}'
    check (reading_days <@ '{0,1,2,3,4,5,6}'::smallint[]),
  personal_target text check (char_length(personal_target) <= 200),
  share_with_friends boolean not null default true,
  share_with_communities boolean not null default true,
  share_achievements boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index profiles_username_key on public.profiles (username);

create table public.bible_editions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  translation_code text not null references public.bible_translations (code),
  name text not null check (char_length(btrim(name)) between 1 and 80),
  first_page int not null default 1 check (first_page between 1 and 10000),
  last_page int check (last_page between 1 and 10000),
  is_default boolean not null default false,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  check (last_page is null or last_page > first_page),
  unique (id, user_id)
);
create index bible_editions_user_idx on public.bible_editions (user_id);
create index bible_editions_translation_idx on public.bible_editions (translation_code);
create unique index bible_editions_one_default on public.bible_editions (user_id)
  where is_default and archived_at is null;

-- ------------------------------------------------------------------- leitura
create table public.reading_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  edition_id uuid not null,
  book_id smallint not null references public.bible_books (id),
  chapter_start smallint,
  chapter_end smallint,
  page_start int not null check (page_start between 1 and 10000),
  page_end int not null check (page_end <= 10000),
  pages int generated always as (page_end - page_start + 1) stored,
  minutes int not null check (minutes between 1 and 720),
  reading_date date not null,
  notes text check (char_length(notes) <= 2000),
  client_request_id uuid not null,
  reread_confirmed boolean not null default false,
  -- resultado da avaliação, escrito apenas pelo servidor
  status text not null default 'review'
    check (status in ('validated', 'partial', 'review', 'history')),
  plausibility smallint not null default 0 check (plausibility between 0 and 100),
  multiplier numeric(3, 2) not null default 0 check (multiplier between 0 and 1),
  xp_eligible int not null default 0 check (xp_eligible >= 0),
  xp_awarded int not null default 0 check (xp_awarded >= 0),
  explanation text not null default '',
  counted boolean not null default false,
  xp_ceiling int,
  edit_count int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  foreign key (edition_id, user_id) references public.bible_editions (id, user_id),
  check (page_end >= page_start),
  check ((chapter_start is null) = (chapter_end is null)),
  check (chapter_start is null or (chapter_start >= 1 and chapter_end >= chapter_start)),
  unique (user_id, client_request_id)
);
create index reading_sessions_user_date_idx
  on public.reading_sessions (user_id, reading_date) where deleted_at is null;
create index reading_sessions_edition_idx on public.reading_sessions (edition_id, user_id);
create index reading_sessions_book_idx on public.reading_sessions (book_id);
-- barreira final contra duplicatas exatas, mesmo com requisições concorrentes
create unique index reading_sessions_no_duplicates
  on public.reading_sessions (user_id, edition_id, reading_date, page_start, page_end)
  where deleted_at is null;

-- Auditoria: cada avaliação guarda as entradas e o resultado completos.
create table public.session_evaluations (
  id bigint generated always as identity primary key,
  session_id uuid not null references public.reading_sessions (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  reason text not null check (reason in ('created', 'edited', 'deleted', 'recalculated')),
  config_version int not null,
  inputs jsonb not null,
  result jsonb not null,
  created_at timestamptz not null default now()
);
create index session_evaluations_session_idx on public.session_evaluations (session_id, id);
create index session_evaluations_user_idx on public.session_evaluations (user_id);

-- Metas com vigência: mudar a meta não reescreve o passado.
create table public.reading_goals (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  period text not null check (period in ('daily', 'weekly', 'monthly')),
  metric text not null check (metric in ('minutes', 'pages')),
  target int not null check (target between 1 and 100000),
  effective_from date not null,
  created_at timestamptz not null default now(),
  unique (user_id, period, effective_from)
);

-- ---------------------------------------------------------------- gamificação
create table public.user_xp_transactions (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null check (kind in ('session', 'daily_goal', 'book', 'achievement', 'challenge')),
  source_key text not null,
  amount int not null check (amount <> 0),
  reference_date date not null,
  reason text not null,
  created_at timestamptz not null default now()
);
create index user_xp_transactions_user_date_idx
  on public.user_xp_transactions (user_id, reference_date) include (amount);
create index user_xp_transactions_source_idx
  on public.user_xp_transactions (user_id, kind, source_key);

create table public.achievements (
  code text primary key,
  name text not null,
  description text not null,
  metric text not null,
  threshold int not null check (threshold > 0),
  xp int not null check (xp >= 0),
  category text not null,
  sort_order int not null
);

create table public.user_achievements (
  user_id uuid not null references public.profiles (id) on delete cascade,
  achievement_code text not null references public.achievements (code),
  earned_on date not null,
  created_at timestamptz not null default now(),
  primary key (user_id, achievement_code)
);
create index user_achievements_code_idx on public.user_achievements (achievement_code);

-- --------------------------------------------------------------- comunidades
create table public.communities (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 3 and 60),
  description text not null default '' check (char_length(description) <= 500),
  image_path text check (char_length(image_path) <= 300),
  invite_code text not null unique check (invite_code ~ '^[A-Z2-9]{8}$'),
  visibility text not null default 'private' check (visibility in ('private', 'public')),
  weekly_goal_minutes int check (weekly_goal_minutes between 1 and 1000000),
  timezone text not null default 'America/Sao_Paulo',
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create index communities_created_by_idx on public.communities (created_by);

create table public.community_members (
  community_id uuid not null references public.communities (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  role text not null default 'member' check (role in ('admin', 'member')),
  joined_at timestamptz not null default now(),
  primary key (community_id, user_id)
);
create index community_members_user_idx on public.community_members (user_id);

create table public.community_invitations (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities (id) on delete cascade,
  inviter_id uuid not null references public.profiles (id) on delete cascade,
  invitee_id uuid not null references public.profiles (id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined')),
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  unique (community_id, invitee_id)
);
create index community_invitations_invitee_idx on public.community_invitations (invitee_id);
create index community_invitations_inviter_idx on public.community_invitations (inviter_id);

create table public.community_challenges (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities (id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 3 and 80),
  description text not null default '' check (char_length(description) <= 500),
  -- reading_days: dias de leitura de cada pessoa; os demais somam o grupo
  kind text not null check (kind in ('reading_days', 'collective_pages', 'collective_minutes')),
  target int not null check (target between 1 and 10000000),
  starts_on date not null,
  ends_on date not null,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  check (ends_on >= starts_on and ends_on - starts_on <= 366),
  check (kind <> 'reading_days' or target <= ends_on - starts_on + 1)
);
create index community_challenges_community_idx on public.community_challenges (community_id);
create index community_challenges_created_by_idx on public.community_challenges (created_by);

create table public.challenge_participants (
  challenge_id uuid not null references public.community_challenges (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  joined_on date not null,
  completed_on date,
  primary key (challenge_id, user_id)
);
create index challenge_participants_user_idx on public.challenge_participants (user_id);

-- ------------------------------------------------------- amigos e notificações
create table public.friendships (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references public.profiles (id) on delete cascade,
  addressee_id uuid not null references public.profiles (id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined')),
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  check (requester_id <> addressee_id)
);
create unique index friendships_pair_key
  on public.friendships (least(requester_id, addressee_id), greatest(requester_id, addressee_id));
create index friendships_requester_idx on public.friendships (requester_id);
create index friendships_addressee_idx on public.friendships (addressee_id);

create table public.notifications (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  type text not null,
  title text not null,
  body text not null default '',
  link text,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index notifications_user_idx on public.notifications (user_id, id desc);

-- ------------------------------------------------- configuração da pontuação
create table private.scoring_config (
  version int primary key,
  params jsonb not null,
  active boolean not null default false,
  note text,
  created_at timestamptz not null default now()
);
create unique index scoring_config_one_active on private.scoring_config (active) where active;
