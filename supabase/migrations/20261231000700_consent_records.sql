-- LOGOS 2.3 — documentos legais, consentimentos e padrões de privacidade
--
-- Tudo em `private`: o cliente só chega aqui pelas funções abaixo, que identificam
-- a pessoa pela sessão. Não guardamos IP nem aparelho para provar um aceite.

-- ---------------------------------------------------------------- documentos
-- 'termos' e 'privacidade' são páginas; 'leitura' e 'marketing' são os textos das
-- caixas de seleção. Uma versão publicada nunca muda: uma alteração é outra versão.
create table private.legal_documents (
  id int generated always as identity primary key,
  kind text not null check (kind in ('termos', 'privacidade', 'leitura', 'marketing')),
  version text not null check (version ~ '^[0-9]+\.[0-9]+$'),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  -- a mudança é relevante a ponto de pedir novo aceite?
  requires_acceptance boolean not null default true,
  published_at timestamptz not null default now(),
  unique (kind, version)
);
-- Livro-razão: aceitar, autorizar e retirar são linhas novas, nunca edições.
create table private.consent_records (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null,
  document_id int not null references private.legal_documents (id),
  granted boolean not null,
  source text not null check (source in ('cadastro', 'aplicativo', 'descadastro')),
  created_at timestamptz not null default now()
);
create index consent_records_user_idx on private.consent_records (user_id, kind, id desc);
create index consent_records_document_idx on private.consent_records (document_id);
-- link de descadastro: um código aleatório por pessoa, criado só quando há envio
create table private.unsubscribe_tokens (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  token uuid not null unique default gen_random_uuid()
);
alter table private.legal_documents enable row level security;
alter table private.consent_records enable row level security;
alter table private.unsubscribe_tokens enable row level security;

create function private.keep_history() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- a única saída é a exclusão da própria conta, que leva tudo em cascata
  if tg_op = 'DELETE' and tg_table_name = 'consent_records'
     and not exists (select 1 from public.profiles where id = (to_jsonb(old) ->> 'user_id')::uuid) then
    return old;
  end if;
  raise exception 'immutable_record' using errcode = '42501';
end $$;
create trigger keep_history before update or delete on private.legal_documents for each row execute function private.keep_history();
create trigger keep_history before update or delete on private.consent_records for each row execute function private.keep_history();

create function private.current_document(p_kind text) returns private.legal_documents
language sql stable set search_path = '' as $$
  select * from private.legal_documents where kind = p_kind order by id desc limit 1
$$;
create function private.consent_active(p_user uuid, p_kind text) returns boolean
language sql stable set search_path = '' as $$
  select coalesce((select granted from private.consent_records where user_id = p_user and kind = p_kind order by id desc limit 1), false)
$$;
-- o que falta para usar o LOGOS: sem registro, retirado, ou anterior à última versão que pede novo aceite
create function private.pending_consents(p_user uuid) returns text[]
language sql stable set search_path = '' as $$
  select coalesce(array_agg(k.kind order by k.n), '{}')
    from (values ('termos', 1), ('privacidade', 2), ('leitura', 3)) k(kind, n)
   where not exists (
     select 1 from (select granted, document_id from private.consent_records
         where user_id = p_user and kind = k.kind order by id desc limit 1) r
      where r.granted and r.document_id >= coalesce((select max(id) from private.legal_documents d
        where d.kind = k.kind and d.requires_acceptance), 0))
$$;
create function private.record_consent(p_user uuid, p_kind text, p_granted boolean, p_source text) returns void
language plpgsql set search_path = '' as $$
declare v_doc int := (private.current_document(p_kind)).id;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(p_user::text));
  -- repetir a mesma escolha para a mesma versão não gera outra linha
  if exists (select 1 from (select granted, document_id from private.consent_records
       where user_id = p_user and kind = p_kind order by id desc limit 1) r
      where r.granted = p_granted and (r.document_id = v_doc or not p_granted)) then return; end if;
  if not p_granted and not exists (select 1 from private.consent_records where user_id = p_user and kind = p_kind) then return; end if;
  insert into private.consent_records (user_id, kind, document_id, granted, source) values (p_user, p_kind, v_doc, p_granted, p_source);
end $$;

-- Publica uma versão nova, pelo SQL Editor, e avisa todos dentro do aplicativo.
create function private.publish_document(p_kind text, p_version text, p_sha256 text, p_requires_acceptance boolean) returns void
language plpgsql set search_path = '' as $$
begin
  insert into private.legal_documents (kind, version, sha256, requires_acceptance) values (p_kind, p_version, p_sha256, p_requires_acceptance);
  if p_kind in ('termos', 'privacidade') then
    perform private.notify(id, 'legal',
      case p_kind when 'termos' then 'Os Termos de Uso mudaram' else 'A Política de Privacidade mudou' end,
      'Veja a versão ' || p_version || '.', '#/' || p_kind, 'legal', p_kind, 'legal:' || p_kind || ':' || p_version)
    from public.profiles;
  end if;
end $$;

insert into private.legal_documents (kind, version, sha256) values
  ('termos', '0.1', '88bbffef8af251a101b9d66253a55c951721628a46e125597a93c96a26bbd93c'),
  ('privacidade', '0.1', 'f82795825f5a37d8115a6f2e4da0ae051ec117796068b5bde5f841b72b2a4321'),
  ('leitura', '0.1', '49757bd4ab966e927e6f39ae7904b25a6b5d8138f97bb16c3a83e655cad589ea'),
  ('marketing', '0.1', 'ad77960fc3e9072a19d041531de46991185bd14c9186bc0dea09599ec841d184');

-- ------------------------------------------------------------------- cadastro
-- O nome do trigger o faz rodar depois de on_auth_user_created, que cria o perfil.
-- Só vale o aceite da versão em vigor; sem ele, a conta nasce com pendências.
create function private.signup_consents() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_kind text;
begin
  foreach v_kind in array array['termos', 'privacidade', 'leitura', 'marketing'] loop
    if new.raw_user_meta_data -> 'accepted' ->> v_kind = (private.current_document(v_kind)).version then
      perform private.record_consent(new.id, v_kind, true, 'cadastro');
    end if;
  end loop;
  return null;
end $$;
create trigger on_auth_user_created_consents after insert on auth.users
  for each row execute function private.signup_consents();

-- Sem os aceites, o servidor não aceita dado novo, venha a chamada de onde vier.
-- Ler, corrigir, exportar, apagar e excluir a conta continuam livres.
create function private.guard_consents() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null and private.pending_consents(auth.uid()) <> '{}' then
    perform private.fail('acceptance_required');
  end if;
  return new;
end $$;
do $$
declare t text;
begin
  foreach t in array array['reading_sessions', 'communities', 'community_members', 'community_invitations',
      'community_challenges', 'challenge_participants', 'friendships'] loop
    execute format('create trigger aa_guard_consents before insert on public.%I for each row execute function private.guard_consents()', t);
  end loop;
end $$;

-- ------------------------------------------------------- privacidade por padrão
-- Conta nova começa sem mostrar nada a ninguém; quem quiser, liga. Contas que já
-- existem ficam como a pessoa deixou.
alter table public.profiles
  alter column share_with_friends set default false,
  alter column share_with_communities set default false,
  alter column share_achievements set default false,
  alter column searchable set default false;

-- ------------------------------------------------------------------- funções
alter function public.get_me() rename to me_core;
alter function public.me_core() set schema private;
create function public.get_me() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := private.uid();
begin
  return private.me_core() || jsonb_build_object('pending', to_jsonb(private.pending_consents(v_uid)));
end $$;

-- p: { termos: '1.0', privacidade: '1.0', leitura: '1.0' } — as versões que a pessoa viu
create function public.accept_documents(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.uid(); v_kind text; v_version text;
begin
  for v_kind, v_version in select key, value from jsonb_each_text(coalesce(p, '{}')) loop
    if v_kind not in ('termos', 'privacidade', 'leitura') or v_version is distinct from (private.current_document(v_kind)).version then
      perform private.fail('documents_changed');
    end if;
    perform private.record_consent(v_uid, v_kind, true, 'aplicativo');
  end loop;
  return public.get_me();
end $$;

create function public.set_consent(p_kind text, p_granted boolean, p_version text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.uid();
begin
  if coalesce(p_kind, '') not in ('leitura', 'marketing') or p_granted is null then perform private.fail('invalid_consent'); end if;
  if p_granted and p_version is distinct from (private.current_document(p_kind)).version then perform private.fail('documents_changed'); end if;
  perform private.record_consent(v_uid, p_kind, p_granted, 'aplicativo');
  if p_kind = 'leitura' and not p_granted then
    -- sem autorização, nada mais é mostrado nem somado com o de outras pessoas
    update public.profiles set share_with_friends = false, share_with_communities = false, share_achievements = false where id = v_uid;
    delete from public.challenge_participants where user_id = v_uid;
  end if;
end $$;

-- Sem login: quem recebe o e-mail só precisa do link. A resposta é a mesma para um
-- código inexistente, para não revelar nada.
create function public.unsubscribe(p_token text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_user uuid;
begin
  select user_id into v_user from private.unsubscribe_tokens where token::text = lower(btrim(p_token));
  if v_user is not null then perform private.record_consent(v_user, 'marketing', false, 'descadastro'); end if;
end $$;

-- A única lista de envio permitida: só quem autorizou e não retirou, com e-mail
-- confirmado. Sem acesso pela API; o link de descadastro usa `token`.
create function private.marketing_recipients() returns table (email text, token uuid)
language plpgsql security definer set search_path = '' as $$
begin
  insert into private.unsubscribe_tokens (user_id)
    select id from public.profiles where private.consent_active(id, 'marketing') on conflict do nothing;
  return query select u.email::text, t.token from public.profiles p
    join auth.users u on u.id = p.id join private.unsubscribe_tokens t on t.user_id = p.id
   where private.consent_active(p.id, 'marketing') and u.email_confirmed_at is not null;
end $$;

revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_member(uuid, uuid), private.is_admin(uuid, uuid),
  private.can_see_profile(uuid, uuid), private.is_hidden(uuid), private.account_active() to authenticated;
revoke execute on function public.get_me(), public.accept_documents(jsonb), public.set_consent(text, boolean, text),
  public.unsubscribe(text) from public, anon;
grant execute on function public.get_me(), public.accept_documents(jsonb), public.set_consent(text, boolean, text) to authenticated;
grant execute on function public.unsubscribe(text) to anon, authenticated;
