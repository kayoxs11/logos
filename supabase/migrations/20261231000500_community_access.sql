-- LOGOS 2.2 — entrada em comunidades e custo da página

-- ------------------------------------------------------------------- entrada
-- Um bloqueio, em qualquer sentido, entre a pessoa e quem administra impede a
-- entrada. Entre membros comuns, um apenas não aparece para o outro.
create function private.can_join(p_community uuid, p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select not exists (select 1 from public.community_members m
    where m.community_id = p_community and m.role in ('owner', 'admin') and private.is_blocked(m.user_id, p_user))
$$;

-- A regra vive na tabela: vale para código, busca, convite e o que vier depois.
create function private.guard_membership() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'community_invitations' then
    if not private.can_join(new.community_id, new.invitee_id) then perform private.fail('user_not_found'); end if;
  elsif not private.is_member(new.community_id, new.user_id) and not private.can_join(new.community_id, new.user_id) then
    perform private.fail('community_not_found');
  end if;
  return new;
end $$;
create trigger guard_membership before insert on public.community_members
  for each row execute function private.guard_membership();
create trigger guard_membership before insert on public.community_invitations
  for each row execute function private.guard_membership();

-- As funções respondem como se o código, a comunidade ou o convite não existisse:
-- a resposta não revela que houve um bloqueio.
create or replace function public.join_community_by_code(p_code text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.uid(); v_id uuid;
begin
  select id into v_id from public.communities
   where invite_code = upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  if v_id is null or not (private.is_member(v_id, v_uid) or private.can_join(v_id, v_uid)) then perform private.fail('invalid_invite_code'); end if;
  perform private.add_member(v_id, v_uid);
  return v_id;
end $$;

create or replace function public.join_public_community(p_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.uid();
begin
  if not exists (select 1 from public.communities where id = p_id and visibility = 'public')
     or not (private.is_member(p_id, v_uid) or private.can_join(p_id, v_uid)) then
    perform private.fail('community_not_found');
  end if;
  perform private.add_member(p_id, v_uid);
  return p_id;
end $$;

create or replace function public.respond_community_invitation(p_id uuid, p_accept boolean) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.uid(); v_community uuid;
begin
  update public.community_invitations
     set status = case when p_accept then 'accepted' else 'declined' end, responded_at = now()
   where id = p_id and invitee_id = v_uid and status = 'pending'
     and (not p_accept or private.can_join(community_id, v_uid)) returning community_id into v_community;
  if v_community is null then perform private.fail('invitation_not_found'); end if;
  if p_accept then perform private.add_member(v_community, v_uid); end if;
  return v_community;
end $$;

create or replace function public.get_communities() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := private.uid();
begin
  return jsonb_build_object(
    'mine', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name,
        'description', c.description, 'image_path', c.image_path, 'visibility', c.visibility, 'role', m.role,
        'members', (select count(*) from public.community_members x where x.community_id = c.id)) order by c.name)
      from public.community_members m join public.communities c on c.id = m.community_id
      where m.user_id = v_uid), '[]'),
    'invitations', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'name', c.name,
        'description', c.description, 'inviter', p.full_name) order by i.created_at desc)
      from public.community_invitations i
      join public.communities c on c.id = i.community_id join public.profiles p on p.id = i.inviter_id
      where i.invitee_id = v_uid and i.status = 'pending' and private.can_join(c.id, v_uid)), '[]'));
end $$;

create or replace function public.discover_communities(p_query text default '') returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := private.uid(); v_q text := lower(btrim(regexp_replace(coalesce(p_query, ''), '^\s*@', '')));
begin
  return coalesce((select jsonb_agg(to_jsonb(q) order by q.members desc, q.name) from (
    select c.id, c.name, c.slug, c.description, c.image_path,
      (select count(*) from public.community_members x where x.community_id = c.id) as members
    from public.communities c
    where c.visibility = 'public' and not private.is_member(c.id, v_uid) and private.can_join(c.id, v_uid)
      and (strpos(lower(c.name), v_q) > 0 or strpos(c.slug, v_q) > 0)
    order by members desc, c.name limit 20) q), '[]');
end $$;

-- -------------------------------------------------------------------- totais
-- O total "desde o início" percorria todo o histórico dos membros. Agora cada
-- pessoa tem um total próprio, atualizado na mesma transação da leitura.
create index reading_sessions_counted_idx on public.reading_sessions (user_id, reading_date)
  include (minutes, pages) where deleted_at is null and counted;

create table private.reading_totals (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  minutes bigint not null default 0,
  pages bigint not null default 0
);
alter table private.reading_totals enable row level security;

create function private.track_totals() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_minutes int := 0; v_pages int := 0;
begin
  if tg_op <> 'DELETE' and new.counted and new.deleted_at is null then
    v_minutes := new.minutes; v_pages := new.page_end - new.page_start + 1;
  end if;
  if tg_op <> 'INSERT' and old.counted and old.deleted_at is null then
    v_minutes := v_minutes - old.minutes; v_pages := v_pages - (old.page_end - old.page_start + 1);
  end if;
  if v_minutes = 0 and v_pages = 0 then return null; end if;
  if tg_op = 'DELETE' then  -- a pessoa pode estar sendo excluída junto
    update private.reading_totals set minutes = minutes + v_minutes, pages = pages + v_pages where user_id = old.user_id;
  else
    insert into private.reading_totals as t (user_id, minutes, pages) values (new.user_id, v_minutes, v_pages)
    on conflict (user_id) do update set minutes = t.minutes + excluded.minutes, pages = t.pages + excluded.pages;
  end if;
  return null;
end $$;

-- Refaz tudo do zero: usada aqui e, se um dia for preciso, pelo SQL Editor.
create function private.rebuild_reading_totals() returns void
language plpgsql set search_path = '' as $$
begin
  lock table public.reading_sessions in share row exclusive mode;
  delete from private.reading_totals;
  insert into private.reading_totals (user_id, minutes, pages)
  select user_id, sum(minutes), sum(pages) from public.reading_sessions where deleted_at is null and counted group by user_id;
end $$;
select private.rebuild_reading_totals();
create trigger track_totals after insert or delete or update of minutes, page_start, page_end, counted, deleted_at
  on public.reading_sessions for each row execute function private.track_totals();

-- semana, mês e atividade leem só o período, por pessoa e pelo índice
create or replace function private.community_core(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_member(p_id); v_today date := private.community_today(p_id);
  v_week date := private.week_start(v_today); v_admin boolean := private.is_admin(p_id, v_uid);
  v_blocked uuid[] := private.blocked_ids(v_uid);
begin
  return (select jsonb_build_object(
    'id', c.id, 'name', c.name, 'description', c.description, 'image_path', c.image_path,
    'visibility', c.visibility, 'invite_code', c.invite_code, 'weekly_goal_minutes', c.weekly_goal_minutes,
    'today', v_today, 'is_admin', v_admin,
    'member_count', (select count(*) from public.community_members where community_id = p_id),
    -- quem administra precisa ver todos para poder administrar: só nome e papel, sem foto nem progresso
    'members', (select jsonb_agg(jsonb_build_object('user_id', p.id, 'full_name', p.full_name,
        'username', p.username, 'avatar_path', case when p.id <> all (v_blocked) then p.avatar_path end, 'role', m.role,
        'joined_at', m.joined_at, 'is_me', p.id = v_uid,
        'blocked', exists (select 1 from public.user_blocks b where b.blocker_id = v_uid and b.blocked_id = p.id))
        order by array_position(array['owner', 'admin', 'member'], m.role), p.full_name)
      from public.community_members m join public.profiles p on p.id = m.user_id where m.community_id = p_id
        and (v_admin or p.id <> all (v_blocked))),
    -- os totais incluem apenas quem aceitou compartilhar com comunidades
    'stats', (select jsonb_build_object(
        'week_minutes', coalesce(sum(w.minutes), 0), 'week_pages', coalesce(sum(w.pages), 0),
        'week_readers', count(w.user_id),
        'total_minutes', coalesce(sum(t.minutes), 0), 'total_pages', coalesce(sum(t.pages), 0))
      from public.community_members m
      join public.profiles p on p.id = m.user_id and p.share_with_communities
      left join private.reading_totals t on t.user_id = p.id
      left join lateral (select s.user_id, sum(s.minutes) as minutes, sum(s.pages) as pages from public.reading_sessions s
        where s.user_id = p.id and s.deleted_at is null and s.counted and s.reading_date between v_week and v_week + 6
        group by s.user_id) w on true
      where m.community_id = p_id),
    'activity', coalesce((select jsonb_agg(to_jsonb(q)) from (
        select p.id as user_id, p.full_name, p.username, p.avatar_path, a.day, a.pages, a.minutes
          from public.community_members m
          join public.profiles p on p.id = m.user_id and p.share_with_communities and p.id <> all (v_blocked)
          cross join lateral (select s.reading_date as day, sum(s.pages)::int as pages, sum(s.minutes)::int as minutes
            from public.reading_sessions s where s.user_id = p.id and s.deleted_at is null and s.counted
             and s.reading_date between v_today - 13 and v_today + 1 group by s.reading_date) a
         where m.community_id = p_id order by a.day desc, p.full_name limit 15) q), '[]'),
    'challenges', coalesce((select jsonb_agg(private.challenge_json(ch, v_uid, v_today)
        order by ch.ends_on < v_today, ch.starts_on desc)
      from (select * from public.community_challenges where community_id = p_id
        order by ends_on desc limit 20) ch), '[]'))
  from public.communities c where c.id = p_id);
end $$;

create or replace function public.get_community(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := private.require_member(p_id); v_today date := private.community_today(p_id); v jsonb;
begin
  v := private.community_core(p_id);
  if not (v ->> 'is_admin')::boolean then v := v - 'invite_code'; end if;
  return v || jsonb_build_object(
    'slug', (select slug from public.communities where id = p_id),
    'role', (select role from public.community_members where community_id = p_id and user_id = v_uid),
    'month', (select jsonb_build_object('minutes', coalesce(sum(x.minutes), 0), 'pages', coalesce(sum(x.pages), 0),
        'readers', count(x.user_id))
      from public.community_members m
      join public.profiles p on p.id = m.user_id and p.share_with_communities
      cross join lateral (select s.user_id, sum(s.minutes) as minutes, sum(s.pages) as pages from public.reading_sessions s
        where s.user_id = p.id and s.deleted_at is null and s.counted and s.reading_date >= date_trunc('month', v_today)::date
        group by s.user_id) x
      where m.community_id = p_id),
    'achievements', coalesce((select jsonb_agg(to_jsonb(q)) from (
      select p.id as user_id, p.full_name, p.username, p.avatar_path, a.name, u.earned_on
        from public.user_achievements u
        join public.community_members m on m.user_id = u.user_id and m.community_id = p_id
        join public.profiles p on p.id = u.user_id and p.share_with_communities and p.share_achievements
        join public.achievements a on a.code = u.achievement_code
       where u.earned_on >= v_today - 30 and p.id <> all (private.blocked_ids(v_uid))
       order by u.earned_on desc, p.full_name, a.sort_order limit 8) q), '[]'));
end $$;

-- a sequência em grupo percorria todo o histórico de cada participante
create or replace function private.challenge_value(p_c public.community_challenges, p_uid uuid) returns int
language plpgsql stable set search_path = '' as $$
declare v int;
begin
  if p_c.kind = 'reading_days' then
    select count(*) into v from public.challenge_participants cp
      cross join lateral private.active_days(p_uid) a
     where cp.challenge_id = p_c.id and cp.user_id = p_uid
       and a.day between greatest(p_c.starts_on, cp.joined_on) and p_c.ends_on;
  elsif p_c.kind = 'group_streak' then
    -- maior sequência de dias em que ao menos metade dos participantes leu
    with read_days as (
      select d.day, count(*) as readers from (
        select s.reading_date as day from public.challenge_participants cp
          join public.reading_sessions s on s.user_id = cp.user_id and s.deleted_at is null and s.counted
           and s.reading_date between greatest(p_c.starts_on, cp.joined_on) and p_c.ends_on
         where cp.challenge_id = p_c.id group by s.user_id, s.reading_date
        having sum(s.minutes) >= (select (private.cfg() ->> 'min_active_minutes')::int)) d
       group by d.day
    ), good as (
      select day - (row_number() over (order by day))::int as island from read_days
       where readers * 2 >= (select count(*) from public.challenge_participants
         where challenge_id = p_c.id and joined_on <= read_days.day)
    )
    select coalesce(max(n), 0) into v from (select count(*) as n from good group by island) q;
  else
    select coalesce(sum(case p_c.kind when 'collective_pages' then s.pages else s.minutes end), 0) into v
      from public.challenge_participants cp join public.reading_sessions s on s.user_id = cp.user_id
     where cp.challenge_id = p_c.id and s.deleted_at is null and s.counted
       and s.reading_date between greatest(p_c.starts_on, cp.joined_on) and p_c.ends_on;
  end if;
  return v;
end $$;

revoke execute on function private.can_join(uuid, uuid), private.guard_membership(), private.track_totals(),
  private.rebuild_reading_totals() from public, anon, authenticated;
