-- LOGOS 2.1 — exclusão de conta
--
-- A limpeza fica em um trigger de public.profiles: vale também quando a conta é
-- removida pelo painel do Supabase ou pela API administrativa.

-- Quem denuncia pode sair sem que a denúncia sobre outra pessoa se perca: ela fica
-- sem autoria e sem o texto livre.
alter table public.reports alter column reporter_id drop not null;
alter table public.reports drop constraint reports_reporter_id_fkey;
alter table public.reports add constraint reports_reporter_id_fkey
  foreign key (reporter_id) references public.profiles (id) on delete set null;

-- Um token emitido antes da exclusão continua assinado até expirar (1 hora).
-- Sem perfil, ele não vale mais nada.
create or replace function private.uid() returns uuid
language plpgsql stable set search_path = '' as $$
declare v uuid := auth.uid();
begin
  if v is null or not exists (select 1 from public.profiles where id = v) then
    perform private.fail('not_authenticated');
  end if;
  return v;
end $$;
create function private.account_active() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = auth.uid())
$$;
drop policy "logos_images_insert" on storage.objects;
create policy "logos_images_insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'images' and (storage.foldername(name))[1] = (select auth.uid())::text
    and (select private.account_active()));

-- quem assume uma comunidade: a administração mais antiga ou, sem ela, o membro mais antigo
create function private.next_owner(p_community uuid, p_leaving uuid) returns uuid
language sql stable set search_path = '' as $$
  select user_id from public.community_members where community_id = p_community and user_id <> p_leaving
   order by role = 'admin' desc, joined_at, user_id limit 1
$$;

create function private.erase_person() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_c record; v_next uuid;
begin
  -- trava todas as comunidades da pessoa, em ordem: duas exclusões simultâneas
  -- não podem passar a comunidade a quem também está saindo
  for v_c in
    select c.id, c.name, m.role from public.communities c
      join public.community_members m on m.community_id = c.id and m.user_id = old.id
     order by c.id for update of c
  loop
    continue when v_c.role <> 'owner';
    v_next := private.next_owner(v_c.id, old.id);
    if v_next is null then
      delete from public.reports where target_type = 'community' and target_id = v_c.id;
      delete from public.audit_logs where entity_type = 'community' and entity_id = v_c.id::text;
      delete from public.communities where id = v_c.id;
    else
      delete from public.community_members where community_id = v_c.id and user_id = old.id;
      update public.community_members set role = 'owner' where community_id = v_c.id and user_id = v_next;
      if not found then raise exception 'member_changed' using errcode = '40001'; end if;
      perform private.notify(v_next, 'community', 'Mudança em ' || v_c.name, 'Você agora é responsável pela comunidade.',
        '#/comunidades/' || v_c.id, 'community', v_c.id::text);
    end if;
  end loop;
  -- a imagem de uma comunidade fica na pasta de quem a enviou e sai junto
  update public.communities set image_path = null where starts_with(image_path, old.id::text || '/');

  delete from public.reports where target_type = 'user' and target_id = old.id;
  update public.reports set details = '' where reporter_id = old.id;

  delete from public.audit_logs where entity_type = 'reading_session'
    and entity_id in (select id::text from public.reading_sessions where user_id = old.id);
  update public.audit_logs set details = '{}' where actor_id = old.id;
  update public.audit_logs set details = details - 'user' where details ->> 'user' = old.id::text;
  -- prova de que uma exclusão ocorreu, sem dizer de quem
  insert into public.audit_logs (action, entity_type, entity_id) values ('account.deleted', 'account', '-');
  return old;  -- o restante sai em cascata
end $$;
create trigger erase_person before delete on public.profiles
  for each row execute function private.erase_person();

-- a senha foi digitada nos últimos minutos? (registro assinado pelo Supabase Auth no token)
create function private.recent_password() returns boolean
language sql stable set search_path = '' as $$
  select exists (
    select 1 from jsonb_array_elements(case when jsonb_typeof(auth.jwt() -> 'amr') = 'array'
        then auth.jwt() -> 'amr' else '[]' end) a
     where a ->> 'method' = 'password' and to_timestamp((a ->> 'timestamp')::float8) > now() - interval '5 minutes')
$$;

-- o que acontece com as comunidades de quem pretende sair
create function public.get_account_deletion() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := private.uid();
begin
  return jsonb_build_object('communities', coalesce((
    select jsonb_agg(jsonb_build_object('name', c.name, 'successor', p.full_name) order by c.name)
      from public.community_members m join public.communities c on c.id = m.community_id
      left join public.profiles p on p.id = private.next_owner(c.id, v_uid)
     where m.user_id = v_uid and m.role = 'owner'), '[]'));
end $$;

-- Não recebe identificador: só exclui a conta de quem chama.
create function public.delete_account(p_username text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.uid();
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(v_uid::text));
  if lower(btrim(regexp_replace(coalesce(p_username, ''), '^\s*@', '')))
     is distinct from (select username from public.profiles where id = v_uid) then
    perform private.fail('username_mismatch');
  end if;
  if not private.recent_password() then perform private.fail('reauth_required'); end if;
  -- o Storage só apaga arquivos pela própria API; o aplicativo faz isso antes de chegar aqui
  if exists (select 1 from storage.objects where bucket_id = 'images' and starts_with(name, v_uid::text || '/')) then
    perform private.fail('images_remaining');
  end if;
  delete from auth.users where id = v_uid;  -- leva junto sessões, identidades e perfil
end $$;

revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_member(uuid, uuid), private.is_admin(uuid, uuid),
  private.can_see_profile(uuid, uuid), private.is_hidden(uuid), private.account_active() to authenticated;
revoke execute on function public.get_account_deletion(), public.delete_account(text) from public, anon;
grant execute on function public.get_account_deletion(), public.delete_account(text) to authenticated;
