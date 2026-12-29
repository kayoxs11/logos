-- LOGOS 2.1 — bloqueio respeitado no servidor e ranking com custo limitado

-- Quem originou um aviso que cita seu nome. Permite apagar esses avisos quando
-- a pessoa é bloqueada ou exclui a conta.
alter table public.notifications add column actor_id uuid references public.profiles (id) on delete cascade;
create index notifications_actor_idx on public.notifications (actor_id) where actor_id is not null;
update public.notifications n set actor_id = p.id from public.profiles p
 where p.id <> n.user_id and n.body in (
   p.full_name || ' quer acompanhar a leitura com você.', p.full_name || ' aceitou seu convite de amizade.',
   p.full_name || ' convidou você para a comunidade.', p.full_name || ' entrou na comunidade.');

create or replace function private.notify(p_user uuid, p_type text, p_title text, p_body text, p_link text,
  p_entity_type text default null, p_entity_id text default null, p_dedupe text default null) returns void
language sql set search_path = '' as $$
  insert into public.notifications (user_id, type, title, body, link, entity_type, entity_id, dedupe_key, actor_id)
  values (p_user, p_type, p_title, p_body, p_link, p_entity_type, p_entity_id, p_dedupe,
    case when p_type in ('friend_request', 'friend_accepted', 'community_invite') then auth.uid() end)
  on conflict (user_id, dedupe_key) where dedupe_key is not null do nothing
$$;

-- ----------------------------------------------------------------- bloqueio
create function private.blocked_ids(p_user uuid) returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(q.id), '{}') from (
    select blocked_id as id from public.user_blocks where blocker_id = p_user
    union select blocker_id from public.user_blocks where blocked_id = p_user) q
$$;
-- para as políticas: sempre relativa a quem está consultando
create function private.is_hidden(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$ select private.is_blocked(auth.uid(), p_user) $$;

drop policy "membros" on public.community_members;
create policy "membros" on public.community_members for select to authenticated
  using (private.is_member(community_id, (select auth.uid()))
    and (not private.is_hidden(user_id) or private.is_admin(community_id, (select auth.uid()))));
drop policy "membros" on public.challenge_participants;
create policy "membros" on public.challenge_participants for select to authenticated
  using (not private.is_hidden(user_id) and exists (select 1 from public.community_challenges c
    where c.id = challenge_id and private.is_member(c.community_id, (select auth.uid()))));

create or replace function public.block_user(p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.uid();
begin
  if p_user = v_uid then perform private.fail('self_block'); end if;
  if not exists (select 1 from public.profiles where id = p_user) then perform private.fail('user_not_found'); end if;
  insert into public.user_blocks (blocker_id, blocked_id) values (v_uid, p_user) on conflict do nothing;
  delete from public.friendships where v_uid in (requester_id, addressee_id) and p_user in (requester_id, addressee_id);
  delete from public.notifications where (user_id = v_uid and actor_id = p_user) or (user_id = p_user and actor_id = v_uid);
  delete from public.community_invitations where status = 'pending'
    and ((inviter_id = p_user and invitee_id = v_uid) or (inviter_id = v_uid and invitee_id = p_user));
end $$;

-- A 2.0 deixou de avisar o dono sobre quem entra: a função só olhava 'admin'.
create or replace function private.add_member(p_community uuid, p_user uuid) returns void
language plpgsql set search_path = '' as $$
begin
  insert into public.community_members (community_id, user_id) values (p_community, p_user)
  on conflict do nothing;
  if not found then return; end if;
  update public.community_invitations set status = 'accepted', responded_at = now()
   where community_id = p_community and invitee_id = p_user;
  insert into public.notifications (user_id, type, title, body, link, entity_type, entity_id, actor_id)
  select m.user_id, 'community', 'Nova pessoa em ' || c.name, pr.full_name || ' entrou na comunidade.',
         '#/comunidades/' || c.id, 'community', c.id::text, p_user
    from public.community_members m
    join public.communities c on c.id = m.community_id
    join public.profiles pr on pr.id = p_user
   where m.community_id = p_community and m.role in ('owner', 'admin') and m.user_id <> p_user
     and not private.is_blocked(m.user_id, p_user);
end $$;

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
        'week_minutes', coalesce(sum(s.minutes) filter (where s.reading_date between v_week and v_week + 6), 0),
        'week_pages', coalesce(sum(s.pages) filter (where s.reading_date between v_week and v_week + 6), 0),
        'week_readers', count(distinct s.user_id) filter (where s.reading_date between v_week and v_week + 6),
        'total_minutes', coalesce(sum(s.minutes), 0), 'total_pages', coalesce(sum(s.pages), 0))
      from public.reading_sessions s
      join public.community_members m on m.user_id = s.user_id and m.community_id = p_id
      join public.profiles p on p.id = s.user_id and p.share_with_communities
      where s.deleted_at is null and s.counted),
    'activity', coalesce((select jsonb_agg(to_jsonb(q)) from (
        select p.id as user_id, p.full_name, p.username, p.avatar_path, s.reading_date as day,
               sum(s.pages)::int as pages, sum(s.minutes)::int as minutes
          from public.reading_sessions s
          join public.community_members m on m.user_id = s.user_id and m.community_id = p_id
          join public.profiles p on p.id = s.user_id and p.share_with_communities
         where s.deleted_at is null and s.counted and s.reading_date between v_today - 13 and v_today + 1
           and p.id <> all (v_blocked)
         group by p.id, s.reading_date order by s.reading_date desc, p.full_name limit 15) q), '[]'),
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
       where u.earned_on >= v_today - 30 and p.id <> all (private.blocked_ids(v_uid))
       order by u.earned_on desc, p.full_name, a.sort_order limit 8) q), '[]'));
end $$;

-- ------------------------------------------------------------------ ranking
-- A soma do período usa um índice de cobertura e é barata. Nível e sequência
-- percorrem todo o histórico: são calculados só para as linhas devolvidas (as
-- 100 primeiras e a de quem consulta). Sem cache, o resultado é sempre exato.
-- A posição considera todos; quem está bloqueado é omitido sem alterar as demais.
create or replace function private.ranking(p_users uuid[], p_viewer uuid, p_from date, p_to date) returns jsonb
language sql stable set search_path = '' as $$
  with scored as (
    select p.id, p.full_name, p.username, p.avatar_path, x.xp, rank() over (order by x.xp desc) as position
    from public.profiles p
    cross join lateral (select coalesce(sum(amount), 0)::int as xp from public.user_xp_transactions t
      where t.user_id = p.id and t.reference_date between p_from and p_to) x
    where p.id = any (p_users)
  ), shown as (
    select s.*, row_number() over (order by s.position, s.full_name, s.id) as line from scored s
     where s.id <> all ((select private.blocked_ids(p_viewer))::uuid[])
  )
  select coalesce(jsonb_agg(jsonb_build_object('position', r.position, 'user_id', r.id,
      'full_name', r.full_name, 'username', r.username, 'avatar_path', r.avatar_path, 'xp', r.xp,
      'level', (private.level_json(r.id) ->> 'level')::int,
      'streak', (select current_streak from private.streaks(r.id, private.today_for(r.id))),
      'is_me', r.id = p_viewer) order by r.line), '[]')
  from shown r where r.line <= 100 or r.id = p_viewer
$$;

create or replace function public.get_community_ranking(p_id uuid, p_period text default 'week') returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := private.require_member(p_id); v_r record; v_users uuid[]; v_all int; v_visible int;
begin
  select * into v_r from private.period_range(p_period, private.community_today(p_id));
  select array_agg(p.id) filter (where p.share_with_communities), count(*),
         count(*) filter (where p.share_with_communities and p.id <> all (private.blocked_ids(v_uid)))
    into v_users, v_all, v_visible
    from public.community_members m join public.profiles p on p.id = m.user_id where m.community_id = p_id;
  return jsonb_build_object('items', private.ranking(coalesce(v_users, '{}'), v_uid, v_r.p_from, v_r.p_to),
    'total', v_visible, 'hidden', v_all - v_visible);
end $$;

revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_member(uuid, uuid), private.is_admin(uuid, uuid),
  private.can_see_profile(uuid, uuid), private.is_hidden(uuid) to authenticated;
