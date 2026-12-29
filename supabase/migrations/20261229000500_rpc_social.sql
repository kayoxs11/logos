-- LOGOS 1.0 — comunidades, desafios e amizades
-- Nenhuma função deste arquivo devolve anotações, e-mails ou o conteúdo
-- das sessões de outra pessoa: apenas totais que ela aceitou compartilhar.

create function private.is_member(p_community uuid, p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.community_members where community_id = p_community and user_id = p_user)
$$;
create function private.is_admin(p_community uuid, p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.community_members
    where community_id = p_community and user_id = p_user and role = 'admin')
$$;
create function private.are_friends(p_a uuid, p_b uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.friendships where status = 'accepted'
    and least(requester_id, addressee_id) = least(p_a, p_b)
    and greatest(requester_id, addressee_id) = greatest(p_a, p_b))
$$;
-- quem pode ver a identidade (nome, foto) de quem
create function private.can_see_profile(p_viewer uuid, p_owner uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_viewer = p_owner
    or exists (select 1 from public.friendships f
        where f.status <> 'declined' and p_viewer in (f.requester_id, f.addressee_id)
          and p_owner in (f.requester_id, f.addressee_id))
    or exists (select 1 from public.community_members a join public.community_members b using (community_id)
        where a.user_id = p_viewer and b.user_id = p_owner)
$$;
create function private.require_member(p_community uuid) returns uuid
language plpgsql stable set search_path = '' as $$
declare v_uid uuid := private.uid();
begin
  if not private.is_member(p_community, v_uid) then perform private.fail('community_not_found'); end if;
  return v_uid;
end $$;
create function private.require_admin(p_community uuid) returns uuid
language plpgsql stable set search_path = '' as $$
declare v_uid uuid := private.require_member(p_community);
begin
  if not private.is_admin(p_community, v_uid) then perform private.fail('not_admin'); end if;
  return v_uid;
end $$;

create function private.community_today(p_community uuid) returns date
language sql stable set search_path = '' as $$
  select (now() at time zone timezone)::date from public.communities where id = p_community
$$;

create function private.new_invite_code() returns text
language plpgsql volatile set search_path = '' as $$
declare v_abc constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; v_code text; v_bytes bytea;
begin
  loop
    -- gen_random_uuid usa fonte criptográfica; os 8 primeiros bytes evitam os bits de versão em parte
    v_bytes := decode(replace(gen_random_uuid()::text, '-', ''), 'hex');
    select string_agg(substr(v_abc, get_byte(v_bytes, i) % 32 + 1, 1), '') into v_code
      from unnest(array[0, 1, 2, 3, 4, 5, 10, 11]) i;
    exit when not exists (select 1 from public.communities where invite_code = v_code);
  end loop;
  return v_code;
end $$;

-- --------------------------------------------------------------- comunidades
create function private.apply_community(p_id uuid, p jsonb, p_uid uuid) returns void
language plpgsql set search_path = '' as $$
begin
  if p ? 'name' and char_length(btrim(coalesce(p ->> 'name', ''))) not between 3 and 60 then
    perform private.fail('invalid_community_name');
  end if;
  if char_length(p ->> 'description') > 500 then perform private.fail('description_too_long'); end if;
  if p ? 'visibility' and coalesce(p ->> 'visibility', '') not in ('private', 'public') then
    perform private.fail('invalid_visibility');
  end if;
  if (p ->> 'weekly_goal_minutes')::int not between 1 and 1000000 then perform private.fail('invalid_goal'); end if;
  update public.communities set
    name = coalesce(btrim(p ->> 'name'), name),
    description = coalesce(btrim(p ->> 'description'), description),
    visibility = coalesce(p ->> 'visibility', visibility),
    image_path = case when p ? 'image_path' then private.own_file(p ->> 'image_path', p_uid) else image_path end,
    weekly_goal_minutes = case when p ? 'weekly_goal_minutes'
      then (p ->> 'weekly_goal_minutes')::int else weekly_goal_minutes end
  where id = p_id;
end $$;

create function public.create_community(p jsonb) returns uuid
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
  insert into public.communities (name, invite_code, created_by, timezone)
  select btrim(p ->> 'name'), private.new_invite_code(), v_uid, timezone from public.profiles where id = v_uid
  returning id into v_id;
  insert into public.community_members (community_id, user_id, role) values (v_id, v_uid, 'admin');
  perform private.apply_community(v_id, p, v_uid);
  return v_id;
end $$;

create function public.update_community(p_id uuid, p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.apply_community(p_id, p, private.require_admin(p_id));
end $$;

create function public.delete_community(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_admin(p_id);
  delete from public.communities where id = p_id;
end $$;

create function public.regenerate_invite_code(p_id uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare v_code text := private.new_invite_code();
begin
  perform private.require_admin(p_id);
  update public.communities set invite_code = v_code where id = p_id;
  return v_code;
end $$;

create function private.add_member(p_community uuid, p_user uuid) returns void
language plpgsql set search_path = '' as $$
begin
  insert into public.community_members (community_id, user_id) values (p_community, p_user)
  on conflict do nothing;
  if not found then return; end if;
  update public.community_invitations set status = 'accepted', responded_at = now()
   where community_id = p_community and invitee_id = p_user;
  insert into public.notifications (user_id, type, title, body, link)
  select m.user_id, 'community', 'Nova pessoa em ' || c.name,
         pr.full_name || ' entrou na comunidade.', '#/comunidades/' || c.id
    from public.community_members m
    join public.communities c on c.id = m.community_id
    join public.profiles pr on pr.id = p_user
   where m.community_id = p_community and m.role = 'admin' and m.user_id <> p_user;
end $$;

create function public.join_community_by_code(p_code text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.uid(); v_id uuid;
begin
  select id into v_id from public.communities
   where invite_code = upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  if v_id is null then perform private.fail('invalid_invite_code'); end if;
  perform private.add_member(v_id, v_uid);
  return v_id;
end $$;

create function public.join_public_community(p_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.uid();
begin
  if not exists (select 1 from public.communities where id = p_id and visibility = 'public') then
    perform private.fail('community_not_found');
  end if;
  perform private.add_member(p_id, v_uid);
  return p_id;
end $$;

create function private.drop_member(p_community uuid, p_user uuid) returns void
language plpgsql set search_path = '' as $$
begin
  delete from public.community_members where community_id = p_community and user_id = p_user;
  delete from public.challenge_participants cp using public.community_challenges c
   where c.id = cp.challenge_id and c.community_id = p_community
     and cp.user_id = p_user and cp.completed_on is null;
  delete from public.community_invitations where community_id = p_community and invitee_id = p_user;
end $$;

create function public.leave_community(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.require_member(p_id);
begin
  perform 1 from public.communities where id = p_id for update;
  if private.is_admin(p_id, v_uid)
     and (select count(*) from public.community_members where community_id = p_id and role = 'admin') = 1 then
    if (select count(*) from public.community_members where community_id = p_id) > 1 then
      perform private.fail('last_admin');
    end if;
    delete from public.communities where id = p_id;  -- última pessoa: encerra a comunidade
    return;
  end if;
  perform private.drop_member(p_id, v_uid);
end $$;

create function public.remove_member(p_id uuid, p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.require_admin(p_id);
begin
  if p_user = v_uid then perform private.fail('use_leave'); end if;
  if private.is_admin(p_id, p_user) then perform private.fail('member_is_admin'); end if;
  if not private.is_member(p_id, p_user) then perform private.fail('member_not_found'); end if;
  perform private.drop_member(p_id, p_user);
end $$;

create function public.set_member_role(p_id uuid, p_user uuid, p_role text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.require_admin(p_id);
begin
  if p_role not in ('admin', 'member') then perform private.fail('invalid_role'); end if;
  perform 1 from public.communities where id = p_id for update;
  if p_role = 'member' and private.is_admin(p_id, p_user)
     and (select count(*) from public.community_members where community_id = p_id and role = 'admin') = 1 then
    perform private.fail('last_admin');
  end if;
  update public.community_members set role = p_role where community_id = p_id and user_id = p_user;
  if not found then perform private.fail('member_not_found'); end if;
end $$;

create function public.invite_to_community(p_id uuid, p_username text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.require_member(p_id); v_target uuid; v_name text; v_from text;
begin
  select id into v_target from public.profiles
   where username = lower(btrim(regexp_replace(coalesce(p_username, ''), '^\s*@', '')));
  if v_target is null then perform private.fail('user_not_found'); end if;
  if private.is_member(p_id, v_target) then perform private.fail('already_member'); end if;
  if exists (select 1 from public.community_invitations
      where community_id = p_id and invitee_id = v_target and status in ('pending', 'declined')) then
    perform private.fail('already_invited');
  end if;
  if (select count(*) from public.community_invitations
      where inviter_id = v_uid and created_at > now() - interval '1 day') >= 50 then
    perform private.fail('too_many_invites');
  end if;
  insert into public.community_invitations (community_id, inviter_id, invitee_id) values (p_id, v_uid, v_target);
  select name into v_name from public.communities where id = p_id;
  select full_name into v_from from public.profiles where id = v_uid;
  perform private.notify(v_target, 'community_invite', 'Convite para ' || v_name,
    v_from || ' convidou você para a comunidade.', '#/comunidades');
end $$;

create function public.respond_community_invitation(p_id uuid, p_accept boolean) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.uid(); v_community uuid;
begin
  update public.community_invitations
     set status = case when p_accept then 'accepted' else 'declined' end, responded_at = now()
   where id = p_id and invitee_id = v_uid and status = 'pending' returning community_id into v_community;
  if v_community is null then perform private.fail('invitation_not_found'); end if;
  if p_accept then perform private.add_member(v_community, v_uid); end if;
  return v_community;
end $$;

create function public.get_communities() returns jsonb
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
      where i.invitee_id = v_uid and i.status = 'pending'), '[]'));
end $$;

create function public.discover_communities(p_query text default '') returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := private.uid();
begin
  return coalesce((select jsonb_agg(to_jsonb(q) order by q.members desc, q.name) from (
    select c.id, c.name, c.description, c.image_path,
      (select count(*) from public.community_members x where x.community_id = c.id) as members
    from public.communities c
    where c.visibility = 'public' and not private.is_member(c.id, v_uid)
      and strpos(lower(c.name), lower(btrim(coalesce(p_query, '')))) > 0
    order by members desc, c.name limit 20) q), '[]');
end $$;

-- ----------------------------------------------------------------- rankings
create function private.period_range(p_period text, p_today date, out p_from date, out p_to date)
language plpgsql immutable set search_path = '' as $$
begin
  case p_period
    when 'week' then p_from := private.week_start(p_today); p_to := p_from + 6;
    when 'month' then p_from := date_trunc('month', p_today)::date;
      p_to := (date_trunc('month', p_today) + interval '1 month - 1 day')::date;
    when 'all' then p_from := '-infinity'; p_to := 'infinity';
    else perform private.fail('invalid_period');
  end case;
end $$;

create function private.ranking(p_users uuid[], p_viewer uuid, p_from date, p_to date) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('position', r.position, 'user_id', r.id,
      'full_name', r.full_name, 'username', r.username, 'avatar_path', r.avatar_path, 'xp', r.xp,
      'level', (private.level_json(r.id) ->> 'level')::int,
      'streak', (select current_streak from private.streaks(r.id, private.today_for(r.id))),
      'is_me', r.id = p_viewer) order by r.position, r.full_name), '[]')
  from (
    select p.id, p.full_name, p.username, p.avatar_path, x.xp, rank() over (order by x.xp desc) as position
    from public.profiles p
    cross join lateral (select coalesce(sum(amount), 0)::int as xp from public.user_xp_transactions t
      where t.user_id = p.id and t.reference_date between p_from and p_to) x
    where p.id = any (p_users)) r
$$;

create function public.get_community_ranking(p_id uuid, p_period text default 'week') returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := private.require_member(p_id); v_r record; v_users uuid[];
begin
  select * into v_r from private.period_range(p_period, private.community_today(p_id));
  select array_agg(p.id) into v_users from public.community_members m join public.profiles p on p.id = m.user_id
   where m.community_id = p_id and p.share_with_communities;
  return jsonb_build_object('items', private.ranking(coalesce(v_users, '{}'), v_uid, v_r.p_from, v_r.p_to),
    'hidden', (select count(*) from public.community_members m join public.profiles p on p.id = m.user_id
      where m.community_id = p_id and not p.share_with_communities));
end $$;

create function public.get_community(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_member(p_id); v_today date := private.community_today(p_id);
  v_week date := private.week_start(v_today);
begin
  return (select jsonb_build_object(
    'id', c.id, 'name', c.name, 'description', c.description, 'image_path', c.image_path,
    'visibility', c.visibility, 'invite_code', c.invite_code, 'weekly_goal_minutes', c.weekly_goal_minutes,
    'today', v_today, 'is_admin', private.is_admin(p_id, v_uid),
    'members', (select jsonb_agg(jsonb_build_object('user_id', p.id, 'full_name', p.full_name,
        'username', p.username, 'avatar_path', p.avatar_path, 'role', m.role, 'joined_at', m.joined_at,
        'is_me', p.id = v_uid) order by m.role, p.full_name)
      from public.community_members m join public.profiles p on p.id = m.user_id where m.community_id = p_id),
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
         group by p.id, s.reading_date order by s.reading_date desc, p.full_name limit 15) q), '[]'),
    'challenges', coalesce((select jsonb_agg(private.challenge_json(ch, v_uid, v_today)
        order by ch.ends_on < v_today, ch.starts_on desc)
      from (select * from public.community_challenges where community_id = p_id
        order by ends_on desc limit 20) ch), '[]'))
  from public.communities c where c.id = p_id);
end $$;

-- ----------------------------------------------------------------- desafios
create function private.challenge_json(p_c public.community_challenges, p_uid uuid, p_today date) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('id', p_c.id, 'title', p_c.title, 'description', p_c.description, 'kind', p_c.kind,
    'target', p_c.target, 'starts_on', p_c.starts_on, 'ends_on', p_c.ends_on,
    'state', case when p_today < p_c.starts_on then 'upcoming' when p_today > p_c.ends_on then 'ended' else 'active' end,
    'participants', (select count(*) from public.challenge_participants where challenge_id = p_c.id),
    'completed', (select count(*) from public.challenge_participants
       where challenge_id = p_c.id and completed_on is not null),
    'joined', exists (select 1 from public.challenge_participants where challenge_id = p_c.id and user_id = p_uid),
    'value', case p_c.kind
      when 'reading_days' then (
        select count(*) from public.challenge_participants cp
         cross join lateral private.active_days(p_uid) a
         where cp.challenge_id = p_c.id and cp.user_id = p_uid
           and a.day between greatest(p_c.starts_on, cp.joined_on) and p_c.ends_on)
      else (
        select coalesce(sum(case p_c.kind when 'collective_pages' then s.pages else s.minutes end), 0)
          from public.challenge_participants cp join public.reading_sessions s on s.user_id = cp.user_id
         where cp.challenge_id = p_c.id and s.deleted_at is null and s.counted
           and s.reading_date between greatest(p_c.starts_on, cp.joined_on) and p_c.ends_on) end)
$$;

create function public.create_challenge(p_community uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_admin(p_community); v_id uuid; v_today date := private.community_today(p_community);
  v_from date := (p ->> 'starts_on')::date; v_to date := (p ->> 'ends_on')::date;
  v_target int := (p ->> 'target')::int; v_kind text := p ->> 'kind';
begin
  if char_length(btrim(coalesce(p ->> 'title', ''))) not between 3 and 80 then perform private.fail('invalid_title'); end if;
  if char_length(p ->> 'description') > 500 then perform private.fail('description_too_long'); end if;
  if coalesce(v_kind, '') not in ('reading_days', 'collective_pages', 'collective_minutes') then
    perform private.fail('invalid_challenge');
  end if;
  -- não começa no passado: ninguém cria um desafio já vencido
  if v_from is null or v_to is null or v_from < v_today or v_to < v_from or v_to - v_from > 366 then
    perform private.fail('invalid_period');
  end if;
  if coalesce(v_target, 0) not between 1 and 10000000
     or (v_kind = 'reading_days' and v_target > v_to - v_from + 1) then
    perform private.fail('invalid_challenge_target');
  end if;
  insert into public.community_challenges (community_id, title, description, kind, target, starts_on, ends_on, created_by)
  values (p_community, btrim(p ->> 'title'), btrim(coalesce(p ->> 'description', '')), v_kind, v_target, v_from, v_to, v_uid)
  returning id into v_id;
  insert into public.challenge_participants (challenge_id, user_id, joined_on) values (v_id, v_uid, v_today);
  insert into public.notifications (user_id, type, title, body, link)
  select user_id, 'challenge', 'Novo desafio: ' || btrim(p ->> 'title'), 'Participe com sua comunidade.',
         '#/comunidades/' || p_community
    from public.community_members where community_id = p_community and user_id <> v_uid;
  return v_id;
end $$;

create function public.join_challenge(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_c public.community_challenges; v_uid uuid := private.uid(); v_today date;
begin
  select * into v_c from public.community_challenges where id = p_id;
  if v_c.id is null or not private.is_member(v_c.community_id, v_uid) then perform private.fail('challenge_not_found'); end if;
  v_today := private.community_today(v_c.community_id);
  if v_today > v_c.ends_on then perform private.fail('challenge_ended'); end if;
  insert into public.challenge_participants (challenge_id, user_id, joined_on) values (p_id, v_uid, v_today)
  on conflict do nothing;
end $$;

create function public.delete_challenge(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_community uuid;
begin
  select community_id into v_community from public.community_challenges where id = p_id;
  if v_community is null then perform private.fail('challenge_not_found'); end if;
  perform private.require_admin(v_community);
  delete from public.community_challenges where id = p_id;
end $$;

-- ------------------------------------------------------------------- amigos
create function public.send_friend_request(p_username text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.uid(); v_target uuid; v_f public.friendships; v_name text;
begin
  select id into v_target from public.profiles
   where username = lower(btrim(regexp_replace(coalesce(p_username, ''), '^\s*@', '')));
  if v_target is null then perform private.fail('user_not_found'); end if;
  if v_target = v_uid then perform private.fail('self_friend'); end if;
  if (select count(*) from public.friendships
      where requester_id = v_uid and created_at > now() - interval '1 day') >= 50 then
    perform private.fail('too_many_invites');
  end if;
  select * into v_f from public.friendships
   where least(requester_id, addressee_id) = least(v_uid, v_target)
     and greatest(requester_id, addressee_id) = greatest(v_uid, v_target) for update;
  if v_f.status = 'accepted' then perform private.fail('already_friends'); end if;
  -- quem recusou pode mudar de ideia; quem foi recusado não pode insistir
  if v_f.status = 'pending' and v_f.requester_id = v_uid
     or v_f.status = 'declined' and v_f.requester_id = v_uid then
    perform private.fail('already_requested');
  end if;
  if v_f.status = 'pending' then perform private.fail('request_waiting'); end if;
  if v_f.id is not null then delete from public.friendships where id = v_f.id; end if;
  insert into public.friendships (requester_id, addressee_id) values (v_uid, v_target);
  select full_name into v_name from public.profiles where id = v_uid;
  perform private.notify(v_target, 'friend_request', 'Convite de amizade',
    v_name || ' quer acompanhar a leitura com você.', '#/amigos');
end $$;

create function public.respond_friend_request(p_id uuid, p_accept boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.uid(); v_f public.friendships; v_name text;
begin
  update public.friendships set status = case when p_accept then 'accepted' else 'declined' end, responded_at = now()
   where id = p_id and addressee_id = v_uid and status = 'pending' returning * into v_f;
  if v_f.id is null then perform private.fail('invitation_not_found'); end if;
  if p_accept then
    select full_name into v_name from public.profiles where id = v_uid;
    perform private.notify(v_f.requester_id, 'friend_accepted', 'Convite aceito',
      v_name || ' aceitou seu convite de amizade.', '#/amigos');
  end if;
end $$;

create function public.remove_friend(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.uid();
begin
  delete from public.friendships where id = p_id and v_uid in (requester_id, addressee_id)
     and (status = 'accepted' or (status = 'pending' and requester_id = v_uid));
  if not found then perform private.fail('invitation_not_found'); end if;
end $$;

create function public.get_friends() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := private.uid();
begin
  return (select jsonb_build_object(
    'friends', coalesce(jsonb_agg(q.item order by q.full_name) filter (where q.status = 'accepted'), '[]'),
    'received', coalesce(jsonb_agg(q.item) filter (where q.status = 'pending' and q.addressee_id = v_uid), '[]'),
    -- um convite recusado continua aparecendo como enviado para quem convidou
    'sent', coalesce(jsonb_agg(q.item) filter (where q.status <> 'accepted' and q.requester_id = v_uid), '[]'))
  from (
    select f.status, f.requester_id, f.addressee_id, p.full_name, jsonb_build_object('id', f.id, 'user_id', p.id,
        'full_name', p.full_name, 'username', p.username, 'avatar_path', p.avatar_path) as item
      from public.friendships f
      join public.profiles p on p.id = case when f.requester_id = v_uid then f.addressee_id else f.requester_id end
     where v_uid in (f.requester_id, f.addressee_id)) q);
end $$;

create function public.get_friend_ranking(p_period text default 'week') returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := private.uid(); v_r record; v_users uuid[];
begin
  select * into v_r from private.period_range(p_period, private.today_for(v_uid));
  select array_agg(p.id) into v_users from public.profiles p
   where p.id = v_uid or (p.share_with_friends and private.are_friends(v_uid, p.id));
  return jsonb_build_object('items', private.ranking(v_users, v_uid, v_r.p_from, v_r.p_to), 'hidden', (
    select count(*) from public.profiles p where not p.share_with_friends and private.are_friends(v_uid, p.id)));
end $$;

-- Cartão de outra pessoa: respeita as escolhas de privacidade dela.
create function public.get_member_card(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := private.uid(); v_p public.profiles; v_shared boolean;
begin
  if not private.can_see_profile(v_uid, p_user) then perform private.fail('user_not_found'); end if;
  select * into v_p from public.profiles where id = p_user;
  v_shared := v_uid = p_user
    or (v_p.share_with_friends and private.are_friends(v_uid, p_user))
    or (v_p.share_with_communities and exists (
      select 1 from public.community_members a join public.community_members b using (community_id)
       where a.user_id = v_uid and b.user_id = p_user));
  return jsonb_build_object('full_name', v_p.full_name, 'username', v_p.username, 'avatar_path', v_p.avatar_path,
    'shared', v_shared)
    || case when v_shared then jsonb_build_object('progress', private.level_json(p_user),
      'streak', (select to_jsonb(k) from private.streaks(p_user, private.today_for(p_user)) k),
      'active_days', (select count(*) from private.active_days(p_user))) else '{}' end
    || case when v_shared and v_p.share_achievements then jsonb_build_object('achievements', coalesce((
      select jsonb_agg(jsonb_build_object('name', a.name, 'earned_on', u.earned_on) order by a.sort_order)
        from public.user_achievements u join public.achievements a on a.code = u.achievement_code
       where u.user_id = p_user), '[]')) else '{}' end;
end $$;
