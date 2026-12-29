-- LOGOS 2.3 — solicitações sobre dados pessoais, painel, cópia e retenção

-- -------------------------------------------------------------- solicitações
create table private.privacy_requests (
  id bigint generated always as identity primary key,
  protocol text not null unique default 'LG-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)),
  user_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null check (kind in ('acesso', 'correcao', 'exclusao', 'consentimento', 'compartilhamento', 'tratamento', 'revisao', 'outro')),
  message text not null check (char_length(btrim(message)) between 10 and 2000),
  status text not null default 'recebida' check (status in ('recebida', 'em_analise', 'respondida', 'encerrada')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index privacy_requests_user_idx on private.privacy_requests (user_id, id desc);
create index privacy_requests_open_idx on private.privacy_requests (created_at) where status in ('recebida', 'em_analise');
create table private.privacy_request_events (
  id bigint generated always as identity primary key,
  request_id bigint not null references private.privacy_requests (id) on delete cascade,
  status text not null,
  body text not null default '' check (char_length(body) <= 4000),
  created_at timestamptz not null default now()
);
create index privacy_request_events_request_idx on private.privacy_request_events (request_id, id);
alter table private.privacy_requests enable row level security;
alter table private.privacy_request_events enable row level security;

create function public.submit_privacy_request(p_kind text, p_message text) returns text
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.uid(); v private.privacy_requests;
begin
  if coalesce(p_kind, '') not in ('acesso', 'correcao', 'exclusao', 'consentimento', 'compartilhamento', 'tratamento', 'revisao', 'outro')
     or char_length(btrim(coalesce(p_message, ''))) not between 10 and 2000 then
    perform private.fail('invalid_request');
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(v_uid::text));
  if (select count(*) from private.privacy_requests where user_id = v_uid and created_at > now() - interval '1 day') >= 5 then
    perform private.fail('too_many_requests');
  end if;
  insert into private.privacy_requests (user_id, kind, message) values (v_uid, p_kind, btrim(p_message)) returning * into v;
  insert into private.privacy_request_events (request_id, status) values (v.id, 'recebida');
  return v.protocol;
end $$;

-- Atendimento, pelo SQL Editor. Cada resposta vira histórico e avisa a pessoa.
create function private.answer_request(p_protocol text, p_status text, p_body text) returns void
language plpgsql set search_path = '' as $$
declare v private.privacy_requests;
begin
  update private.privacy_requests set status = p_status, updated_at = now() where protocol = upper(btrim(p_protocol)) returning * into v;
  if v.id is null then raise exception 'solicitação % não encontrada', p_protocol; end if;
  insert into private.privacy_request_events (request_id, status, body) values (v.id, p_status, btrim(coalesce(p_body, '')));
  perform private.notify(v.user_id, 'privacy_request', 'Sua solicitação foi atualizada', 'Protocolo ' || v.protocol || '.',
    '#/privacidade/solicitacoes', 'privacy_request', v.protocol);
  perform private.audit('privacy_request.' || p_status, 'privacy_request', v.protocol);
end $$;

create function private.request_list(p_user uuid) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('protocol', r.protocol, 'kind', r.kind, 'message', r.message, 'status', r.status,
    'created_at', r.created_at, 'updated_at', r.updated_at,
    'events', (select jsonb_agg(jsonb_build_object('status', e.status, 'body', e.body, 'created_at', e.created_at) order by e.id)
      from private.privacy_request_events e where e.request_id = r.id)) order by r.id desc), '[]')
  from private.privacy_requests r where r.user_id = p_user
$$;
create function private.consent_history(p_user uuid) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('kind', c.kind, 'version', d.version, 'sha256', d.sha256, 'granted', c.granted,
    'source', c.source, 'created_at', c.created_at) order by c.id desc), '[]')
  from private.consent_records c join private.legal_documents d on d.id = c.document_id where c.user_id = p_user
$$;

create function public.get_privacy() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := private.uid();
begin
  return jsonb_build_object(
    'reading', private.consent_active(v_uid, 'leitura'), 'marketing', private.consent_active(v_uid, 'marketing'),
    'history', private.consent_history(v_uid), 'requests', private.request_list(v_uid),
    -- só contagens: o conteúdo completo sai em export_account, com senha
    'stored', jsonb_build_object(
      'readings', (select count(*) from public.reading_sessions where user_id = v_uid),
      'notes', (select count(*) from public.reading_sessions where user_id = v_uid and notes <> ''),
      'editions', (select count(*) from public.bible_editions where user_id = v_uid),
      'goals', (select count(*) from public.reading_goals where user_id = v_uid),
      'xp', (select count(*) from public.user_xp_transactions where user_id = v_uid),
      'achievements', (select count(*) from public.user_achievements where user_id = v_uid),
      'communities', (select count(*) from public.community_members where user_id = v_uid),
      'friends', (select count(*) from public.friendships where status = 'accepted' and v_uid in (requester_id, addressee_id)),
      'blocked', (select count(*) from public.user_blocks where blocker_id = v_uid),
      'reports', (select count(*) from public.reports where reporter_id = v_uid),
      'notifications', (select count(*) from public.notifications where user_id = v_uid),
      'images', (select count(*) from storage.objects where bucket_id = 'images' and starts_with(name, v_uid::text || '/')),
      'sessions', (select count(*) from auth.sessions where user_id = v_uid)));
end $$;

-- --------------------------------------------------------------------- cópia
alter function public.export_account() rename to export_core;
alter function public.export_core() set schema private;
create function public.export_account() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.uid(); v jsonb := private.export_core(); v_d jsonb := public.get_dashboard();
begin
  return v || jsonb_build_object('formato', 2,
    'estatisticas', jsonb_build_object('nivel', v_d -> 'progress', 'sequencia', v_d -> 'streak', 'totais', v_d -> 'totals', 'recordes', v_d -> 'records'),
    'consentimentos', private.consent_history(v_uid),
    'solicitacoes', private.request_list(v_uid),
    -- cópia que o serviço de login guarda do formulário de cadastro
    'formulario_de_cadastro', (select raw_user_meta_data from auth.users where id = v_uid));
end $$;

-- ------------------------------------------------------------------ retenção
-- Prazos propostos, não legais. `days` nulo: sem limpeza automática, à espera de
-- revisão jurídica. Nada roda sozinho: o agendamento é um passo manual (docs/producao.md).
create table private.retention_policy (
  category text primary key,
  days int check (days between 1 and 3650),
  note text not null
);
alter table private.retention_policy enable row level security;
insert into private.retention_policy values
  ('leituras_excluidas', 30, 'margem para desfazer engano e concluir a revisão de XP'),
  ('notificacoes', 180, 'avisos perdem utilidade; o histórico está nas próprias telas'),
  ('convites_pendentes', 180, 'convite de amizade ou comunidade sem resposta'),
  ('auditoria_de_leituras', 180, 'investigar pontuação; contém páginas e minutos'),
  ('trocas_de_senha', 30, 'só é consultada nas 24 horas seguintes à troca'),
  ('auditoria_administrativa', null, 'revisão jurídica'),
  ('denuncias', null, 'revisão jurídica'),
  ('solicitacoes_encerradas', null, 'revisão jurídica'),
  ('consentimentos', null, 'revisão jurídica: prova do aceite');

create function private.run_retention() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v jsonb := '{}'; v_r record; v_n bigint; v_limit timestamptz;
begin
  for v_r in select category, days from private.retention_policy where days is not null order by category loop
    v_limit := now() - make_interval(days => v_r.days);
    case v_r.category
      when 'leituras_excluidas' then delete from public.reading_sessions where deleted_at < v_limit;
      when 'notificacoes' then delete from public.notifications where created_at < v_limit;
      when 'convites_pendentes' then
        delete from public.friendships where status = 'pending' and created_at < v_limit;
        get diagnostics v_n = row_count;
        v := v || jsonb_build_object('amizades_pendentes', v_n);
        delete from public.community_invitations where status = 'pending' and created_at < v_limit;
      when 'auditoria_de_leituras' then delete from public.audit_logs where entity_type = 'reading_session' and created_at < v_limit;
      when 'trocas_de_senha' then delete from private.password_changes where changed_at < v_limit;
      -- um prazo sem regra correspondente é erro de configuração, não silêncio
      else raise exception 'categoria sem limpeza automática: %', v_r.category;
    end case;
    get diagnostics v_n = row_count;
    v := v || jsonb_build_object(v_r.category, v_n);
  end loop;
  perform private.audit('retention.run', 'retention', '-', v);
  return v;
end $$;

revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_member(uuid, uuid), private.is_admin(uuid, uuid),
  private.can_see_profile(uuid, uuid), private.is_hidden(uuid), private.account_active() to authenticated;
revoke execute on function public.submit_privacy_request(text, text), public.get_privacy(), public.export_account() from public, anon;
grant execute on function public.submit_privacy_request(text, text), public.get_privacy(), public.export_account() to authenticated;
