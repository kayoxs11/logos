-- LOGOS 2.3.2 — quem pode abrir ou fechar uma comunidade
--
-- Só o responsável muda a visibilidade, por uma função própria que exige
-- confirmação. Nenhuma linha existente é alterada por esta migration.

-- ------------------------------------------------------------- regra na tabela
-- Vale para qualquer função, atual ou futura. Sem usuário (SQL Editor), a mudança
-- é permitida e também fica registrada, sem autoria.
create function private.guard_visibility() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null and not exists (select 1 from public.community_members
      where community_id = new.id and user_id = auth.uid() and role = 'owner') then
    perform private.fail('not_owner');
  end if;
  -- quem (actor_id), quando (created_at) e a configuração anterior
  perform private.audit('community.visibility_changed', 'community', new.id::text,
    jsonb_build_object('from', old.visibility, 'to', new.visibility));
  return new;
end $$;
create trigger guard_visibility before update of visibility on public.communities for each row
  when (old.visibility is distinct from new.visibility) execute function private.guard_visibility();

-- ------------------------------------------------------------------- mudança
create function public.set_community_visibility(p_id uuid, p_visibility text, p_confirm boolean default false) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.require_owner(p_id); v_name text; v_current text;
begin
  if coalesce(p_visibility, '') not in ('private', 'public') then perform private.fail('invalid_visibility'); end if;
  select name, visibility into v_name, v_current from public.communities where id = p_id for no key update;
  perform private.require_owner(p_id);  -- a responsabilidade pode ter mudado durante a espera
  if v_current = p_visibility then return; end if;
  if p_confirm is not true then perform private.fail('visibility_not_confirmed'); end if;
  update public.communities set visibility = p_visibility where id = p_id;
  -- quem entra vê o nome dos demais, então todos ficam sabendo
  insert into public.notifications (user_id, type, title, body, link, entity_type, entity_id)
  select m.user_id, 'community', 'Mudança em ' || v_name, case p_visibility
      when 'public' then 'A comunidade agora é aberta: qualquer leitor do LOGOS pode encontrá-la e entrar. Quem entra vê o nome de quem participa.'
      else 'A comunidade agora é fechada: só entra quem tiver convite ou código.' end,
    '#/comunidades/' || p_id, 'community', p_id::text
    from public.community_members m where m.community_id = p_id and m.user_id <> v_uid;
end $$;

-- -------------------------------------------------------------------- edição
-- A edição comum confere a visibilidade, mas nunca a altera.
create or replace function private.apply_community(p_id uuid, p jsonb, p_uid uuid) returns void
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
    image_path = case when p ? 'image_path' then private.own_file(p ->> 'image_path', p_uid) else image_path end,
    weekly_goal_minutes = case when p ? 'weekly_goal_minutes'
      then (p ->> 'weekly_goal_minutes')::int else weekly_goal_minutes end
  where id = p_id;
end $$;

create or replace function public.update_community(p_id uuid, p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.require_admin(p_id);
begin
  perform private.apply_community(p_id, p, v_uid);
  -- a interface anterior reenvia a visibilidade em toda edição: igual à atual, passa
  if p ? 'visibility' and p ->> 'visibility' <> (select visibility from public.communities where id = p_id) then
    perform private.require_owner(p_id);
    perform private.fail('visibility_not_confirmed');
  end if;
  perform private.apply_slug(p_id, p);
  perform private.audit('community.updated', 'community', p_id::text, p - 'image_path');
end $$;

-- Ao criar, só existe quem criou: a escolha vale direto, sem expor ninguém.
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
  insert into public.communities (name, slug, invite_code, created_by, timezone, visibility)
  select btrim(p ->> 'name'), private.new_slug(p ->> 'name'), private.new_invite_code(), v_uid, timezone,
         case p ->> 'visibility' when 'public' then 'public' else 'private' end
    from public.profiles where id = v_uid returning id into v_id;
  insert into public.community_members (community_id, user_id, role) values (v_id, v_uid, 'owner');
  perform private.apply_community(v_id, p, v_uid);
  perform private.apply_slug(v_id, p);
  perform private.audit('community.created', 'community', v_id::text);
  return v_id;
end $$;

revoke execute on function private.guard_visibility() from public, anon, authenticated;
revoke execute on function public.set_community_visibility(uuid, text, boolean) from public, anon;
grant execute on function public.set_community_visibility(uuid, text, boolean) to authenticated;
