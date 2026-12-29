-- LOGOS 2.0 — funções chamadas pelo aplicativo

-- ------------------------------------------------------------ conta e edições
create or replace function public.get_me() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := private.uid(); v_cfg jsonb := private.cfg();
begin
  return (select jsonb_build_object(
    'id', p.id, 'username', p.username, 'full_name', p.full_name, 'avatar_path', p.avatar_path,
    'timezone', p.timezone, 'reading_days', p.reading_days, 'personal_target', p.personal_target,
    'consistency_days', p.consistency_days, 'goal_reminders', p.goal_reminders, 'searchable', p.searchable,
    'share_with_friends', p.share_with_friends, 'share_with_communities', p.share_with_communities,
    'share_achievements', p.share_achievements, 'today', private.today_for(v_uid),
    'progress', private.level_json(v_uid),
    'unread', (select count(*) from public.notifications where user_id = v_uid and read_at is null),
    'editions', coalesce((select jsonb_agg(jsonb_build_object(
        'id', e.id, 'name', e.name, 'translation_code', e.translation_code, 'translation', t.name,
        'publisher', e.publisher, 'catholic_canon', t.catholic_canon, 'first_page', e.first_page,
        'last_page', e.last_page, 'is_default', e.is_default) order by e.is_default desc, e.created_at)
      from public.bible_editions e join public.bible_translations t on t.code = e.translation_code
      where e.user_id = v_uid and e.archived_at is null), '[]'),
    'goals', (select jsonb_object_agg(q.period, jsonb_build_object('metric', g.metric, 'target', g.target,
        'target_pages', g.target_pages))
      from (values ('daily'), ('weekly'), ('monthly')) q(period)
      cross join lateral (select (private.goal_on(v_uid, q.period, private.today_for(v_uid))).*) g
      where g.target is not null),
    'rules', jsonb_build_object('timely_days', v_cfg -> 'timely_days',
      'max_backdate_days', v_cfg -> 'max_backdate_days', 'max_pages', v_cfg -> 'max_pages_per_session',
      'free_edits', v_cfg -> 'free_edits', 'edit_window_days', v_cfg -> 'edit_window_days'))
  from public.profiles p where p.id = v_uid);
end $$;

create or replace function public.update_profile(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.uid(); v_username text := lower(btrim(p ->> 'username'));
begin
  if v_username is not null then
    if v_username !~ '^[a-z0-9_.]{3,24}$' then perform private.fail('invalid_username'); end if;
    if exists (select 1 from public.profiles where username = v_username and id <> v_uid) then
      perform private.fail('username_taken');
    end if;
  end if;
  if p ? 'full_name' and char_length(btrim(coalesce(p ->> 'full_name', ''))) not between 2 and 80 then
    perform private.fail('invalid_name');
  end if;
  update public.profiles set
    username = coalesce(v_username, username),
    full_name = coalesce(btrim(p ->> 'full_name'), full_name),
    avatar_path = case when p ? 'avatar_path' then private.own_file(p ->> 'avatar_path', v_uid) else avatar_path end,
    timezone = case when p ? 'timezone' then private.valid_timezone(p ->> 'timezone') else timezone end,
    share_with_friends = coalesce((p ->> 'share_with_friends')::boolean, share_with_friends),
    share_with_communities = coalesce((p ->> 'share_with_communities')::boolean, share_with_communities),
    share_achievements = coalesce((p ->> 'share_achievements')::boolean, share_achievements),
    searchable = coalesce((p ->> 'searchable')::boolean, searchable),
    goal_reminders = coalesce((p ->> 'goal_reminders')::boolean, goal_reminders),
    updated_at = now()
  where id = v_uid;
  return public.get_me();
end $$;

-- a editora é opcional; o restante da validação continua na função da 1.0
alter function public.save_edition(jsonb) rename to save_edition_core;
alter function public.save_edition_core(jsonb) set schema private;
create function public.save_edition(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.uid(); v_publisher text := nullif(btrim(p ->> 'publisher'), '');
begin
  if char_length(v_publisher) > 80 then perform private.fail('invalid_publisher'); end if;
  perform private.save_edition_core(p);
  if p ? 'publisher' then
    update public.bible_editions set publisher = v_publisher
     where user_id = v_uid and id = coalesce((p ->> 'id')::uuid,
       (select id from public.bible_editions where user_id = v_uid order by created_at desc limit 1));
  end if;
  return public.get_me();
end $$;

create or replace function public.save_goals(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.uid(); v_today date := private.today_for(v_uid); v_period text; v_g jsonb;
  v_days smallint[]; v_metric text; v_pages int;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(v_uid::text));
  foreach v_period in array array['daily', 'weekly', 'monthly'] loop
    v_g := p -> v_period;
    continue when v_g is null;
    v_metric := coalesce(v_g ->> 'metric', '');
    v_pages := case when v_metric = 'both' then coalesce((v_g ->> 'target_pages')::int, 0) end;
    if v_metric not in ('minutes', 'pages', 'both') or v_pages not between 1 and 100000
       or coalesce((v_g ->> 'target')::int, 0) not between 1 and 100000 then
      perform private.fail('invalid_goal');
    end if;
    insert into public.reading_goals (user_id, period, metric, target, target_pages, effective_from)
    values (v_uid, v_period, v_metric, (v_g ->> 'target')::int, v_pages, v_today)
    on conflict (user_id, period, effective_from) do update
      set metric = excluded.metric, target = excluded.target, target_pages = excluded.target_pages;
  end loop;
  if p ? 'reading_days' then
    select array_agg(distinct d::smallint order by d::smallint) into v_days
      from jsonb_array_elements_text(p -> 'reading_days') d;
    if v_days is null or not v_days <@ '{0,1,2,3,4,5,6}'::smallint[] then perform private.fail('invalid_goal'); end if;
    update public.profiles set reading_days = v_days where id = v_uid;
  end if;
  if p ? 'consistency_days' then
    if coalesce((p ->> 'consistency_days')::int, 0) not between 1 and 7 then perform private.fail('invalid_goal'); end if;
    update public.profiles set consistency_days = (p ->> 'consistency_days')::smallint where id = v_uid;
  end if;
  if p ? 'personal_target' then
    update public.profiles set personal_target = nullif(left(btrim(p ->> 'personal_target'), 200), '') where id = v_uid;
  end if;
  perform private.settle_rewards(v_uid, v_today, v_today);
  return public.get_me();
end $$;

-- ------------------------------------------------------------------- leituras
drop function public.list_readings(int, int, date);
create function public.list_readings(p_limit int default 20, p_offset int default 0, p_day date default null,
  p_from date default null, p_to date default null, p_book int default null, p_status text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := private.uid();
begin
  return (with hits as (
    select s from public.reading_sessions s
     where s.user_id = v_uid and s.deleted_at is null
       and (p_day is null or s.reading_date = p_day)
       and (p_from is null or s.reading_date >= p_from) and (p_to is null or s.reading_date <= p_to)
       and (p_book is null or s.book_id = p_book) and (p_status is null or s.status = p_status)
  ), page as (
    select s from hits order by (s).reading_date desc, (s).created_at desc
     limit least(greatest(p_limit, 1), 100) offset greatest(p_offset, 0))
  select jsonb_build_object(
    'total', (select count(*) from hits),
    'pages', (select coalesce(sum((s).pages), 0) from hits), 'minutes', (select coalesce(sum((s).minutes), 0) from hits),
    'items', coalesce((select jsonb_agg(private.session_json(s) order by (s).reading_date desc, (s).created_at desc) from page), '[]')));
end $$;

-- o leitor vê o resultado de cada avaliação; códigos e parâmetros ficam internos
create or replace function public.get_reading(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := private.uid(); v jsonb;
begin
  select private.session_json(s) || jsonb_build_object('audit', (
      select coalesce(jsonb_agg(jsonb_build_object('reason', a.reason, 'created_at', a.created_at,
        'result', jsonb_build_object('xp_awarded', a.result -> 'xp_awarded', 'status', a.result -> 'status')) order by a.id), '[]')
      from public.session_evaluations a where a.session_id = s.id))
    into v from public.reading_sessions s where id = p_id and user_id = v_uid and deleted_at is null;
  if v is null then perform private.fail('session_not_found'); end if;
  return v;
end $$;

alter function public.get_dashboard() rename to dashboard_core;
alter function public.dashboard_core() set schema private;
create function public.get_dashboard() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := private.uid(); v_today date := private.today_for(v_uid); v_week date := private.week_start(v_today);
begin
  return private.dashboard_core() || jsonb_build_object(
    'periods', (select jsonb_build_object(
        'week_minutes', coalesce(sum(minutes) filter (where reading_date between v_week and v_week + 6), 0),
        'week_pages', coalesce(sum(pages) filter (where reading_date between v_week and v_week + 6), 0),
        'month_minutes', coalesce(sum(minutes) filter (where reading_date >= date_trunc('month', v_today)::date), 0),
        'month_pages', coalesce(sum(pages) filter (where reading_date >= date_trunc('month', v_today)::date), 0))
      from public.reading_sessions where user_id = v_uid and deleted_at is null and reading_date <= v_today),
    'consistency', jsonb_build_object(
      'target', (select consistency_days from public.profiles where id = v_uid),
      'days', (select count(*) from private.active_days(v_uid) where day between v_week and v_week + 6)),
    'achievements', coalesce((select jsonb_agg(jsonb_build_object('name', q.name, 'description', q.description, 'earned_on', q.earned_on))
      from (select a.name, a.description, u.earned_on from public.user_achievements u
        join public.achievements a on a.code = u.achievement_code
        where u.user_id = v_uid order by u.created_at desc, a.sort_order desc limit 3) q), '[]'));
end $$;

-- -------------------------------------------------------------- notificações
drop function public.mark_notifications_read();
create function public.mark_notifications_read(p_id bigint default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.notifications set read_at = now()
   where user_id = private.uid() and read_at is null and (p_id is null or id = p_id);
end $$;

-- Avisos que dependem do relógio, gerados quando a pessoa abre o aplicativo.
-- As chaves de repetição garantem no máximo um de cada.
create function public.sync_notifications() returns int
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.uid(); v_p public.profiles; v_now timestamp; v_c record;
begin
  select * into v_p from public.profiles where id = v_uid;
  v_now := now() at time zone v_p.timezone;
  if v_p.goal_reminders and extract(hour from v_now) >= 18
     and extract(dow from v_now)::smallint = any (v_p.reading_days)
     and (private.goal_on(v_uid, 'daily', v_now::date)).target is not null
     and not exists (select 1 from private.goal_days(v_uid, v_now::date, v_now::date)) then
    perform private.notify(v_uid, 'goal_reminder', 'Sua leitura de hoje',
      'Ainda dá tempo de abrir a Bíblia e cumprir a meta do dia.', '#/registrar', 'goal', null, 'reminder:' || v_now::date);
  end if;
  for v_c in
    select c.id, c.title, c.community_id from public.community_challenges c
      join public.challenge_participants p on p.challenge_id = c.id and p.user_id = v_uid
     where p.joined_on < c.starts_on
       and private.community_today(c.community_id) between c.starts_on and c.ends_on
  loop
    perform private.notify(v_uid, 'challenge_started', 'Começou: ' || v_c.title, 'O desafio da sua comunidade está valendo.',
      '#/comunidades/' || v_c.community_id, 'challenge', v_c.id::text, 'challenge-start:' || v_c.id);
  end loop;
  return (select count(*) from public.notifications where user_id = v_uid and read_at is null);
end $$;

-- ------------------------------------------------- comunidades: papéis e dados
create or replace function private.is_admin(p_community uuid, p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.community_members
    where community_id = p_community and user_id = p_user and role in ('owner', 'admin'))
$$;
create function private.require_owner(p_community uuid) returns uuid
language plpgsql stable set search_path = '' as $$
declare v_uid uuid := private.require_member(p_community);
begin
  if not exists (select 1 from public.community_members
      where community_id = p_community and user_id = v_uid and role = 'owner') then
    perform private.fail('not_owner');
  end if;
  return v_uid;
end $$;

create or replace function public.create_community(p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.uid(); v_id uuid;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(v_uid::text));
  if (select count(*) from public.communities where created_by = v_uid) >= 10 then
    perform private.fail('too_many_communities');
  end if;
  if char_length(btrim(coalesce(p ->> 'name', ''))) not between 3 and 60 then
    perform private.fail('invalid_community_name');
  end if;
  insert into public.communities (name, slug, invite_code, created_by, timezone)
  select btrim(p ->> 'name'), private.new_slug(p ->> 'name'), private.new_invite_code(), v_uid, timezone
    from public.profiles where id = v_uid returning id into v_id;
  insert into public.community_members (community_id, user_id, role) values (v_id, v_uid, 'owner');
  perform private.apply_community(v_id, p, v_uid);
  perform private.apply_slug(v_id, p);
  perform private.audit('community.created', 'community', v_id::text);
  return v_id;
end $$;

create function private.apply_slug(p_id uuid, p jsonb) returns void
language plpgsql set search_path = '' as $$
declare v_slug text := nullif(lower(btrim(regexp_replace(coalesce(p ->> 'slug', ''), '^\s*@', ''))), '');
begin
  if v_slug is null then return; end if;
  if v_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or char_length(v_slug) not between 3 and 40 then perform private.fail('invalid_slug'); end if;
  if exists (select 1 from public.communities where slug = v_slug and id <> p_id) then perform private.fail('slug_taken'); end if;
  update public.communities set slug = v_slug where id = p_id;
end $$;

create or replace function public.update_community(p_id uuid, p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.apply_community(p_id, p, private.require_admin(p_id));
  perform private.apply_slug(p_id, p);
  perform private.audit('community.updated', 'community', p_id::text, p - 'image_path');
end $$;

create or replace function public.delete_community(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_owner(p_id);
  perform private.audit('community.deleted', 'community', p_id::text);
  delete from public.communities where id = p_id;
end $$;

create or replace function public.leave_community(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.require_member(p_id);
begin
  perform 1 from public.communities where id = p_id for update;
  if exists (select 1 from public.community_members where community_id = p_id and user_id = v_uid and role = 'owner') then
    if (select count(*) from public.community_members where community_id = p_id) > 1 then
      perform private.fail('owner_must_transfer');
    end if;
    perform private.audit('community.deleted', 'community', p_id::text);
    delete from public.communities where id = p_id;  -- última pessoa: encerra a comunidade
    return;
  end if;
  perform private.drop_member(p_id, v_uid);
end $$;

create or replace function public.remove_member(p_id uuid, p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.require_admin(p_id); v_role text;
begin
  if p_user = v_uid then perform private.fail('use_leave'); end if;
  select role into v_role from public.community_members where community_id = p_id and user_id = p_user;
  if v_role is null then perform private.fail('member_not_found'); end if;
  if v_role = 'owner' then perform private.fail('member_is_admin'); end if;
  if v_role = 'admin' then perform private.require_owner(p_id); end if;
  perform private.drop_member(p_id, p_user);
  perform private.audit('community.member_removed', 'community', p_id::text, jsonb_build_object('user', p_user));
  perform private.notify(p_user, 'community', 'Mudança em ' || name, 'Você não faz mais parte desta comunidade.',
    '#/comunidades', 'community', p_id::text) from public.communities where id = p_id;
end $$;

create or replace function public.set_member_role(p_id uuid, p_user uuid, p_role text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.require_owner(p_id);
begin
  if p_role not in ('admin', 'member') then perform private.fail('invalid_role'); end if;
  if p_user = v_uid then perform private.fail('owner_must_transfer'); end if;
  update public.community_members set role = p_role where community_id = p_id and user_id = p_user;
  if not found then perform private.fail('member_not_found'); end if;
  perform private.audit('community.role_changed', 'community', p_id::text, jsonb_build_object('user', p_user, 'role', p_role));
  perform private.notify(p_user, 'community', 'Mudança em ' || name,
    case p_role when 'admin' then 'Agora você ajuda a administrar a comunidade.' else 'Você não administra mais a comunidade.' end,
    '#/comunidades/' || p_id, 'community', p_id::text) from public.communities where id = p_id;
end $$;

create function public.transfer_ownership(p_id uuid, p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.require_owner(p_id);
begin
  perform 1 from public.communities where id = p_id for update;
  if p_user = v_uid or not private.is_member(p_id, p_user) then perform private.fail('member_not_found'); end if;
  update public.community_members set role = 'admin' where community_id = p_id and user_id = v_uid;
  update public.community_members set role = 'owner' where community_id = p_id and user_id = p_user;
  perform private.audit('community.ownership_transferred', 'community', p_id::text, jsonb_build_object('user', p_user));
  perform private.notify(p_user, 'community', 'Mudança em ' || name, 'Você agora é responsável pela comunidade.',
    '#/comunidades/' || p_id, 'community', p_id::text) from public.communities where id = p_id;
end $$;

-- na 2.0, só quem administra convida
alter function public.invite_to_community(uuid, text) rename to invite_core;
alter function public.invite_core(uuid, text) set schema private;
create function public.invite_to_community(p_id uuid, p_username text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_admin(p_id);
  perform private.invite_core(p_id, p_username);
end $$;

alter function public.get_community(uuid) rename to community_core;
alter function public.community_core(uuid) set schema private;
create function public.get_community(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := private.require_member(p_id); v_today date := private.community_today(p_id); v jsonb;
begin
  v := private.community_core(p_id);
  if not (v ->> 'is_admin')::boolean then v := v - 'invite_code'; end if;
  return v || jsonb_build_object(
    'slug', (select slug from public.communities where id = p_id),
    'role', (select role from public.community_members where community_id = p_id and user_id = v_uid),
    'month', (select jsonb_build_object('minutes', coalesce(sum(s.minutes), 0), 'pages', coalesce(sum(s.pages), 0),
        'readers', count(distinct s.user_id))
      from public.reading_sessions s
      join public.community_members m on m.user_id = s.user_id and m.community_id = p_id
      join public.profiles p on p.id = s.user_id and p.share_with_communities
      where s.deleted_at is null and s.counted and s.reading_date >= date_trunc('month', v_today)::date),
    'achievements', coalesce((select jsonb_agg(to_jsonb(q)) from (
      select p.id as user_id, p.full_name, p.username, p.avatar_path, a.name, u.earned_on
        from public.user_achievements u
        join public.community_members m on m.user_id = u.user_id and m.community_id = p_id
        join public.profiles p on p.id = u.user_id and p.share_with_communities and p.share_achievements
        join public.achievements a on a.code = u.achievement_code
       where u.earned_on >= v_today - 30
       order by u.earned_on desc, p.full_name, a.sort_order limit 8) q), '[]'));
end $$;

create or replace function public.discover_communities(p_query text default '') returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := private.uid(); v_q text := lower(btrim(regexp_replace(coalesce(p_query, ''), '^\s*@', '')));
begin
  return coalesce((select jsonb_agg(to_jsonb(q) order by q.members desc, q.name) from (
    select c.id, c.name, c.slug, c.description, c.image_path,
      (select count(*) from public.community_members x where x.community_id = c.id) as members
    from public.communities c
    where c.visibility = 'public' and not private.is_member(c.id, v_uid)
      and (strpos(lower(c.name), v_q) > 0 or strpos(c.slug, v_q) > 0)
    order by members desc, c.name limit 20) q), '[]');
end $$;

create or replace function public.create_challenge(p_community uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_admin(p_community); v_id uuid; v_today date := private.community_today(p_community);
  v_from date := (p ->> 'starts_on')::date; v_to date := (p ->> 'ends_on')::date;
  v_target int := (p ->> 'target')::int; v_kind text := coalesce(p ->> 'kind', '');
begin
  if char_length(btrim(coalesce(p ->> 'title', ''))) not between 3 and 80 then perform private.fail('invalid_title'); end if;
  if char_length(p ->> 'description') > 500 then perform private.fail('description_too_long'); end if;
  if v_kind not in ('reading_days', 'collective_pages', 'collective_minutes', 'group_streak') then
    perform private.fail('invalid_challenge');
  end if;
  if v_from is null or v_to is null or v_from < v_today or v_to < v_from or v_to - v_from > 366 then
    perform private.fail('invalid_period');
  end if;
  if coalesce(v_target, 0) not between 1 and 10000000
     or (v_kind in ('reading_days', 'group_streak') and v_target > v_to - v_from + 1) then
    perform private.fail('invalid_challenge_target');
  end if;
  insert into public.community_challenges (community_id, title, description, kind, target, starts_on, ends_on, created_by)
  values (p_community, btrim(p ->> 'title'), btrim(coalesce(p ->> 'description', '')), v_kind, v_target, v_from, v_to, v_uid)
  returning id into v_id;
  insert into public.challenge_participants (challenge_id, user_id, joined_on) values (v_id, v_uid, v_today);
  perform private.notify(user_id, 'challenge', 'Novo desafio: ' || btrim(p ->> 'title'), 'Participe com sua comunidade.',
      '#/comunidades/' || p_community, 'challenge', v_id::text)
    from public.community_members where community_id = p_community and user_id <> v_uid;
  return v_id;
end $$;

-- --------------------------------------------- pessoas: busca, bloqueio, denúncia
create function private.is_blocked(p_a uuid, p_b uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.user_blocks
    where (blocker_id = p_a and blocked_id = p_b) or (blocker_id = p_b and blocked_id = p_a))
$$;

-- Trigger para valer em qualquer caminho que crie um convite. A resposta é a
-- mesma de um nome inexistente: ninguém descobre por aqui que foi bloqueado.
create function private.reject_blocked() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v jsonb := to_jsonb(new);
begin
  if private.is_blocked(coalesce(v ->> 'requester_id', v ->> 'inviter_id')::uuid,
                        coalesce(v ->> 'addressee_id', v ->> 'invitee_id')::uuid) then
    perform private.fail('user_not_found');
  end if;
  return new;
end $$;
create trigger friendships_reject_blocked before insert on public.friendships
  for each row execute function private.reject_blocked();
create trigger invitations_reject_blocked before insert on public.community_invitations
  for each row execute function private.reject_blocked();

create or replace function private.can_see_profile(p_viewer uuid, p_owner uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_viewer = p_owner or (not private.is_blocked(p_viewer, p_owner) and (
    exists (select 1 from public.friendships f
        where f.status <> 'declined' and p_viewer in (f.requester_id, f.addressee_id)
          and p_owner in (f.requester_id, f.addressee_id))
    or exists (select 1 from public.community_members a join public.community_members b using (community_id)
        where a.user_id = p_viewer and b.user_id = p_owner)))
$$;

create function public.search_users(p_query text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := private.uid(); v_q text := lower(btrim(regexp_replace(coalesce(p_query, ''), '^\s*@', '')));
begin
  if char_length(v_q) < 3 then perform private.fail('query_too_short'); end if;
  return coalesce((select jsonb_agg(to_jsonb(q) order by q.username) from (
    select p.id as user_id, p.username, p.full_name, p.avatar_path,
      -- um convite recusado continua "enviado" para quem convidou
      (select case when f.status = 'accepted' then 'friend'
                   when f.requester_id = v_uid then 'sent'
                   when f.status = 'pending' then 'received' end
         from public.friendships f where v_uid in (f.requester_id, f.addressee_id)
          and p.id in (f.requester_id, f.addressee_id)) as relation
    from public.profiles p
    where starts_with(p.username, v_q) and p.id <> v_uid and p.searchable and not private.is_blocked(v_uid, p.id)
    order by p.username limit 10) q), '[]');
end $$;

create function public.block_user(p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.uid();
begin
  if p_user = v_uid then perform private.fail('self_block'); end if;
  if not exists (select 1 from public.profiles where id = p_user) then perform private.fail('user_not_found'); end if;
  insert into public.user_blocks (blocker_id, blocked_id) values (v_uid, p_user) on conflict do nothing;
  delete from public.friendships where v_uid in (requester_id, addressee_id) and p_user in (requester_id, addressee_id);
  delete from public.community_invitations where status = 'pending'
    and ((inviter_id = p_user and invitee_id = v_uid) or (inviter_id = v_uid and invitee_id = p_user));
end $$;
create function public.unblock_user(p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.user_blocks where blocker_id = private.uid() and blocked_id = p_user;
end $$;
create function public.get_blocked_users() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := private.uid();
begin
  return coalesce((select jsonb_agg(jsonb_build_object('user_id', p.id, 'full_name', p.full_name,
      'username', p.username, 'avatar_path', p.avatar_path) order by p.full_name)
    from public.user_blocks b join public.profiles p on p.id = b.blocked_id where b.blocker_id = v_uid), '[]');
end $$;

create function public.submit_report(p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.uid(); v_type text := p ->> 'target_type'; v_target uuid := (p ->> 'target_id')::uuid;
begin
  if coalesce(v_type, '') not in ('user', 'community') or v_target is null or v_target = v_uid
     or coalesce(p ->> 'reason', '') not in ('conteudo', 'assedio', 'perfil_falso', 'spam', 'outro')
     or char_length(p ->> 'details') > 1000 then
    perform private.fail('invalid_report');
  end if;
  if (v_type = 'user' and not exists (select 1 from public.profiles where id = v_target))
     or (v_type = 'community' and not exists (select 1 from public.communities where id = v_target)) then
    perform private.fail('invalid_report');
  end if;
  if (select count(*) from public.reports where reporter_id = v_uid and created_at > now() - interval '1 day') >= 10 then
    perform private.fail('too_many_reports');
  end if;
  insert into public.reports (reporter_id, target_type, target_id, reason, details)
  values (v_uid, v_type, v_target, p ->> 'reason', btrim(coalesce(p ->> 'details', '')))
  on conflict (reporter_id, target_type, target_id) where status = 'open'
    do update set reason = excluded.reason, details = excluded.details;
end $$;
