-- LOGOS 2.2 — sessões revogadas e operações sensíveis

-- Um token de acesso continua assinado por até 1 hora depois de a sessão ser
-- encerrada. Aqui ele só vale enquanto a sessão existir em auth.sessions: sair,
-- trocar a senha ou excluir a conta tem efeito imediato.
create or replace function private.account_active() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles p join auth.sessions s on s.user_id = p.id
     where p.id = auth.uid() and s.id = (auth.jwt() ->> 'session_id')::uuid
       and (s.not_after is null or s.not_after > now()))
$$;
create or replace function private.uid() returns uuid
language plpgsql stable set search_path = '' as $$
begin
  if not private.account_active() then perform private.fail('not_authenticated'); end if;
  return auth.uid();
end $$;

-- a mesma regra para a leitura direta das tabelas (e para o Realtime)
do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('create policy "sessao_ativa" on public.%I as restrictive for select to authenticated
      using ((select private.account_active()))', t);
  end loop;
end $$;
drop policy "logos_images_select" on storage.objects;
create policy "logos_images_select" on storage.objects for select to authenticated
  using (bucket_id = 'images' and (storage.foldername(name))[1] = (select auth.uid())::text
    and (select private.account_active()));
drop policy "logos_images_delete" on storage.objects;
create policy "logos_images_delete" on storage.objects for delete to authenticated
  using (bucket_id = 'images' and (storage.foldername(name))[1] = (select auth.uid())::text
    and (select private.account_active()));

-- Segunda barreira contra sessão roubada. A primeira é a opção "Require current
-- password" do Supabase Auth. Se ela estiver desligada, ou a senha for trocada por
-- outro caminho, quem trocou não consegue excluir nem exportar a conta em seguida.
create table private.password_changes (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  changed_at timestamptz not null default now()
);
alter table private.password_changes enable row level security;

create function private.note_password_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into private.password_changes (user_id) select id from public.profiles where id = new.id
  on conflict (user_id) do update set changed_at = now();
  if found then
    perform private.notify(new.id, 'security', 'Sua senha foi alterada',
      'Se não foi você, saia, use "Esqueci minha senha" e crie outra.', '#/perfil');
  end if;
  return null;
end $$;
create trigger logos_password_changed after update of encrypted_password on auth.users for each row
  when (old.encrypted_password is distinct from new.encrypted_password and coalesce(old.encrypted_password, '') <> '')
  execute function private.note_password_change();

create or replace function private.recent_password() returns boolean
language sql stable set search_path = '' as $$
  select exists (
    select 1 from jsonb_array_elements(case when jsonb_typeof(auth.jwt() -> 'amr') = 'array'
        then auth.jwt() -> 'amr' else '[]' end) a
     where a ->> 'method' = 'password' and to_timestamp((a ->> 'timestamp')::float8) > now() - interval '2 minutes')
$$;
create function private.require_recent_password(p_uid uuid) returns void
language plpgsql stable set search_path = '' as $$
begin
  if not private.recent_password() then perform private.fail('reauth_required'); end if;
  if exists (select 1 from private.password_changes
      where user_id = p_uid and changed_at > now() - interval '24 hours') then
    perform private.fail('password_just_changed');
  end if;
end $$;

create or replace function public.delete_account(p_username text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.uid();
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(v_uid::text));
  if lower(btrim(regexp_replace(coalesce(p_username, ''), '^\s*@', '')))
     is distinct from (select username from public.profiles where id = v_uid) then
    perform private.fail('username_mismatch');
  end if;
  perform private.require_recent_password(v_uid);
  -- o Storage só apaga arquivos pela própria API; o aplicativo faz isso antes de chegar aqui
  if exists (select 1 from storage.objects where bucket_id = 'images' and starts_with(name, v_uid::text || '/')) then
    perform private.fail('images_remaining');
  end if;
  delete from auth.users where id = v_uid;  -- leva junto sessões, identidades e perfil
end $$;

revoke execute on function private.note_password_change(), private.require_recent_password(uuid) from public, anon, authenticated;
