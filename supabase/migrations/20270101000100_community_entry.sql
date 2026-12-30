-- LOGOS 2.3.2 — remoção, banimento e convites cancelados
--
-- Sair por conta própria não deixa restrição. Ser removido exige um novo convite
-- ou a liberação da administração. Ser banido exige que o responsável revogue.

-- ---------------------------------------------------------------- restrições
-- Fica fora do alcance do cliente: nem a própria pessoa nem os membros leem.
create table private.community_restrictions (
  community_id uuid not null references public.communities (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null check (kind in ('removed', 'banned')),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (community_id, user_id)
);
create index community_restrictions_user_idx on private.community_restrictions (user_id);
create index community_restrictions_created_by_idx on private.community_restrictions (created_by);
alter table private.community_restrictions enable row level security;  -- sem política e sem GRANT: só o servidor
revoke all on private.community_restrictions from public, anon, authenticated;

-- Quem foi removido antes desta versão e não voltou entra na mesma regra. A
-- auditoria diz quem foi; o aviso de entrada posterior diz quem já tinha voltado.
insert into private.community_restrictions (community_id, user_id, kind, created_by, created_at)
select distinct on (c.id, p.id) c.id, p.id, 'removed', a.actor_id, a.created_at
  from public.audit_logs a
  join public.communities c on c.id::text = a.entity_id
  join public.profiles p on p.id::text = a.details ->> 'user'
 where a.entity_type = 'community' and a.action = 'community.member_removed'
   and not exists (select 1 from public.community_members m where m.community_id = c.id and m.user_id = p.id)
   and not exists (select 1 from public.notifications n where n.entity_type = 'community' and n.entity_id = c.id::text
     and n.actor_id = p.id and n.created_at > a.created_at)
 order by c.id, p.id, a.id desc;

-- -------------------------------------------------------------------- regras
-- A restrição em vigor. Um convite só vale como autorização se for posterior à
-- remoção, e nunca supera um banimento.
create function private.entry_restriction(p_community uuid, p_user uuid) returns text
language sql stable security definer set search_path = '' as $$
  select r.kind from private.community_restrictions r
   where r.community_id = p_community and r.user_id = p_user
     and (r.kind = 'banned' or not exists (select 1 from public.community_invitations i
       where i.community_id = p_community and i.invitee_id = p_user
         and i.status <> 'declined' and i.created_at > r.created_at))
$$;

create function private.blocked_by_admins(p_community uuid, p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.community_members m
    where m.community_id = p_community and m.role in ('owner', 'admin') and private.is_blocked(m.user_id, p_user))
$$;

create or replace function private.can_join(p_community uuid, p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.entry_restriction(p_community, p_user) is null and not private.blocked_by_admins(p_community, p_user)
$$;

-- A regra vive na tabela: vale para código, busca, convite e o que vier depois.
-- A trava na comunidade faz a entrada esperar uma remoção em andamento, e o contrário.
create or replace function private.guard_membership() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_restriction text;
begin
  perform 1 from public.communities where id = new.community_id for key share;
  if tg_table_name = 'community_invitations' then
    if private.blocked_by_admins(new.community_id, new.invitee_id) then perform private.fail('user_not_found'); end if;
    v_restriction := private.entry_restriction(new.community_id, new.invitee_id);
    if v_restriction = 'banned' then perform private.fail('user_banned'); end if;
  elsif not private.is_member(new.community_id, new.user_id) then
    if private.entry_restriction(new.community_id, new.user_id) is not null then perform private.fail('entry_restricted'); end if;
    if private.blocked_by_admins(new.community_id, new.user_id) then perform private.fail('community_not_found'); end if;
  end if;
  return new;
end $$;

-- ------------------------------------------------------------------- entrada
-- Entrar com autorização encerra a restrição.
create or replace function private.add_member(p_community uuid, p_user uuid) returns void
language plpgsql set search_path = '' as $$
begin
  insert into public.community_members (community_id, user_id) values (p_community, p_user)
  on conflict do nothing;
  if not found then return; end if;
  delete from private.community_restrictions where community_id = p_community and user_id = p_user;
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

-- A restrição é conferida antes do bloqueio, para que a resposta não revele um
-- bloqueio. Quem está fora de uma comunidade privada não confirma que ela existe.
create or replace function public.join_community_by_code(p_code text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.uid(); v_id uuid;
begin
  select id into v_id from public.communities
   where invite_code = upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  if v_id is null then perform private.fail('invalid_invite_code'); end if;
  if private.is_member(v_id, v_uid) then return v_id; end if;
  if private.entry_restriction(v_id, v_uid) is not null then perform private.fail('entry_restricted'); end if;
  if private.blocked_by_admins(v_id, v_uid) then perform private.fail('invalid_invite_code'); end if;
  perform private.add_member(v_id, v_uid);
  return v_id;
end $$;

create or replace function public.join_public_community(p_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.uid();
begin
  -- a trava impede entrar enquanto a comunidade está sendo fechada
  perform 1 from public.communities where id = p_id and visibility = 'public' for share;
  if not found then perform private.fail('community_not_found'); end if;
  if private.is_member(p_id, v_uid) then return p_id; end if;
  if private.entry_restriction(p_id, v_uid) is not null then perform private.fail('entry_restricted'); end if;
  if private.blocked_by_admins(p_id, v_uid) then perform private.fail('community_not_found'); end if;
  perform private.add_member(p_id, v_uid);
  return p_id;
end $$;

create or replace function public.respond_community_invitation(p_id uuid, p_accept boolean) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.uid(); v_community uuid;
begin
  -- mesma ordem de travas da remoção: primeiro a comunidade, depois o convite
  perform 1 from public.communities where id = (select community_id from public.community_invitations
    where id = p_id and invitee_id = v_uid) for key share;
  update public.community_invitations
     set status = case when p_accept then 'accepted' else 'declined' end, responded_at = now()
   where id = p_id and invitee_id = v_uid and status = 'pending'
     and (not p_accept or private.can_join(community_id, v_uid)) returning community_id into v_community;
  if v_community is null then perform private.fail('invitation_not_found'); end if;
  if p_accept then perform private.add_member(v_community, v_uid); end if;
  return v_community;
end $$;

-- ------------------------------------------------------- remoção e banimento
create function private.expel(p_id uuid, p_user uuid, p_kind text) returns void
language plpgsql set search_path = '' as $$
declare v_uid uuid := private.require_admin(p_id); v_role text; v_kind text;
begin
  if p_user = v_uid then perform private.fail('use_leave'); end if;
  perform 1 from public.communities where id = p_id for update;
  perform private.require_admin(p_id);  -- o papel pode ter mudado durante a espera
  select role into v_role from public.community_members where community_id = p_id and user_id = p_user;
  select kind into v_kind from private.community_restrictions where community_id = p_id and user_id = p_user;
  if v_role is null then
    if p_kind = 'banned' and v_kind = 'banned' then return; end if;
    -- quem já foi removido ainda pode ser banido; quem saiu por conta própria, não
    if p_kind = 'removed' or v_kind is null then perform private.fail('member_not_found'); end if;
  end if;
  if v_role = 'owner' then perform private.fail('member_is_admin'); end if;
  if v_role = 'admin' then perform private.require_owner(p_id); end if;
  perform private.drop_member(p_id, p_user);  -- apaga também os convites que a pessoa tinha
  insert into private.community_restrictions (community_id, user_id, kind, created_by) values (p_id, p_user, p_kind, v_uid)
  on conflict (community_id, user_id) do update
    set kind = excluded.kind, created_by = excluded.created_by, created_at = excluded.created_at;
  perform private.audit(case p_kind when 'banned' then 'community.member_banned' else 'community.member_removed' end,
    'community', p_id::text, jsonb_build_object('user', p_user));
  perform private.notify(p_user, 'community', 'Mudança em ' || name, case p_kind
      when 'banned' then 'Você não faz mais parte desta comunidade e não pode voltar. Só a pessoa responsável pode rever isso.'
      else 'Você não faz mais parte desta comunidade. Para voltar, é preciso um novo convite ou a liberação da administração.' end,
    '#/comunidades', 'community', p_id::text) from public.communities where id = p_id;
end $$;

create or replace function public.remove_member(p_id uuid, p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.expel(p_id, p_user, 'removed');
end $$;

create function public.ban_member(p_id uuid, p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.expel(p_id, p_user, 'banned');
end $$;

-- Libera a volta de quem foi removido (administração) ou revoga um banimento (só o
-- responsável). A pessoa não entra sozinha: passa a valer a regra da comunidade.
create function public.lift_restriction(p_id uuid, p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_kind text;
begin
  perform private.require_admin(p_id);
  perform 1 from public.communities where id = p_id for update;
  perform private.require_admin(p_id);
  select kind into v_kind from private.community_restrictions where community_id = p_id and user_id = p_user;
  if v_kind is null then perform private.fail('restriction_not_found'); end if;
  if v_kind = 'banned' then perform private.require_owner(p_id); end if;
  delete from private.community_restrictions where community_id = p_id and user_id = p_user;
  perform private.audit(case v_kind when 'banned' then 'community.ban_revoked' else 'community.reentry_allowed' end,
    'community', p_id::text, jsonb_build_object('user', p_user));
  perform private.notify(p_user, 'community', 'Mudança em ' || name, 'Você já pode voltar a participar desta comunidade, se quiser.',
    '#/comunidades', 'community', p_id::text) from public.communities where id = p_id;
end $$;

-- ------------------------------------------------------------------ convites
create or replace function private.invite_core(p_id uuid, p_username text) returns void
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
  -- convites cancelados contam: cancelar e reenviar não contorna o limite
  if (select count(*) from public.community_invitations
      where inviter_id = v_uid and created_at > now() - interval '1 day')
   + (select count(*) from public.audit_logs where actor_id = v_uid and action = 'community.invitation_revoked'
      and created_at > now() - interval '1 day') >= 50 then
    perform private.fail('too_many_invites');
  end if;
  insert into public.community_invitations (community_id, inviter_id, invitee_id) values (p_id, v_uid, v_target);
  select name into v_name from public.communities where id = p_id;
  select full_name into v_from from public.profiles where id = v_uid;
  perform private.notify(v_target, 'community_invite', 'Convite para ' || v_name,
    v_from || ' convidou você para a comunidade.', '#/comunidades');
end $$;

-- Cancela um convite ainda sem resposta. Não é punição: a pessoa pode ser convidada
-- de novo. Se ela tinha sido removida, a restrição volta a valer.
create function public.revoke_community_invitation(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.uid(); v_i public.community_invitations;
begin
  select * into v_i from public.community_invitations where id = p_id;
  if v_i.id is null or not private.is_admin(v_i.community_id, v_uid) then perform private.fail('invitation_not_found'); end if;
  delete from public.community_invitations where id = p_id and status = 'pending';
  if not found then perform private.fail('invitation_not_found'); end if;
  perform private.audit('community.invitation_revoked', 'community', v_i.community_id::text, jsonb_build_object('user', v_i.invitee_id));
end $$;

create or replace function public.regenerate_invite_code(p_id uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare v_code text := private.new_invite_code();
begin
  perform private.require_admin(p_id);
  update public.communities set invite_code = v_code where id = p_id;
  perform private.audit('community.invite_code_renewed', 'community', p_id::text);  -- sem o código
  return v_code;
end $$;

-- ------------------------------------------------------------------ consulta
-- Só para quem administra: nome, usuário e situação, sem foto nem progresso.
create function public.get_community_access(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := private.require_admin(p_id); v_owner boolean;
begin
  v_owner := exists (select 1 from public.community_members where community_id = p_id and user_id = v_uid and role = 'owner');
  return jsonb_build_object(
    'restrictions', coalesce((select jsonb_agg(jsonb_build_object('user_id', p.id, 'full_name', p.full_name, 'username', p.username,
        'kind', r.kind, 'created_at', r.created_at, 'can_lift', v_owner or r.kind = 'removed') order by r.created_at desc, p.id)
      from private.community_restrictions r join public.profiles p on p.id = r.user_id where r.community_id = p_id), '[]'),
    'invitations', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'full_name', p.full_name, 'username', p.username,
        'created_at', i.created_at) order by i.created_at desc, i.id)
      from public.community_invitations i join public.profiles p on p.id = i.invitee_id
      where i.community_id = p_id and i.status = 'pending'), '[]'));
end $$;

-- A cópia dos dados inclui as restrições da própria pessoa, sem dizer quem as criou.
create or replace function public.export_account() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.uid(); v jsonb := private.export_core(); v_d jsonb := public.get_dashboard();
begin
  return v || jsonb_build_object('formato', 2,
    'estatisticas', jsonb_build_object('nivel', v_d -> 'progress', 'sequencia', v_d -> 'streak', 'totais', v_d -> 'totals', 'recordes', v_d -> 'records'),
    'consentimentos', private.consent_history(v_uid),
    'solicitacoes', private.request_list(v_uid),
    'restricoes_em_comunidades', (select jsonb_agg(jsonb_build_object('comunidade', c.name,
        'situacao', case r.kind when 'banned' then 'banimento' else 'remoção' end, 'desde', r.created_at) order by r.created_at)
      from private.community_restrictions r join public.communities c on c.id = r.community_id where r.user_id = v_uid),
    -- cópia que o serviço de login guarda do formulário de cadastro
    'formulario_de_cadastro', (select raw_user_meta_data from auth.users where id = v_uid));
end $$;

-- Sem prazo automático: a restrição vale até ser revogada, ou até a conta ou a comunidade acabar.
insert into private.retention_policy values
  ('restricoes_de_comunidades', null, 'revisão jurídica: vale até ser revogada pela administração');

-- --------------------------------------------------------------- privilégios
revoke execute on function private.entry_restriction(uuid, uuid), private.blocked_by_admins(uuid, uuid),
  private.expel(uuid, uuid, text) from public, anon, authenticated;
revoke execute on function public.ban_member(uuid, uuid), public.lift_restriction(uuid, uuid),
  public.revoke_community_invitation(uuid), public.get_community_access(uuid) from public, anon;
grant execute on function public.ban_member(uuid, uuid), public.lift_restriction(uuid, uuid),
  public.revoke_community_invitation(uuid), public.get_community_access(uuid) to authenticated;
