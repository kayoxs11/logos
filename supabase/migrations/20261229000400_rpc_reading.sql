-- LOGOS 1.0 — conta, leitura e progresso pessoal
-- Toda função pública identifica o usuário por auth.uid(); nenhuma aceita
-- pontos, status ou posição em ranking vindos do cliente.

-- --------------------------------------------------------------------- conta
create function public.username_available(p_username text) returns boolean
language sql stable security definer set search_path = '' as $$
  select lower(btrim(p_username)) ~ '^[a-z0-9_.]{3,24}$'
     and not exists (select 1 from public.profiles where username = lower(btrim(p_username)))
$$;

create function private.valid_timezone(p_tz text) returns text
language sql stable set search_path = '' as $$
  select coalesce((select name from pg_catalog.pg_timezone_names where name = p_tz limit 1), 'America/Sao_Paulo')
$$;

-- Cria perfil, edição e metas junto com a conta de autenticação.
create function private.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  m jsonb := coalesce(new.raw_user_meta_data, '{}');
  v_translation text; v_today date;
  v_metric text := case when m ->> 'goal_metric' = 'pages' then 'pages' else 'minutes' end;
  v_target int := case when m ->> 'goal_target' ~ '^[0-9]{1,4}$'
                       then greatest((m ->> 'goal_target')::int, 1) else 15 end;
begin
  insert into public.profiles (id, username, full_name, timezone)
  values (new.id,
    coalesce(lower(btrim(m ->> 'username')), 'leitor_' || substr(replace(new.id::text, '-', ''), 1, 12)),
    coalesce(nullif(btrim(m ->> 'full_name'), ''), 'Leitor'),
    private.valid_timezone(m ->> 'timezone'));
  v_today := private.today_for(new.id);
  select code into v_translation from public.bible_translations
   where code = coalesce(m ->> 'translation', 'ARA');
  insert into public.bible_editions (user_id, translation_code, name, is_default)
  select new.id, code, 'Minha ' || code, true from public.bible_translations
   where code = coalesce(v_translation, 'ARA');
  insert into public.reading_goals (user_id, period, metric, target, effective_from) values
    (new.id, 'daily', v_metric, v_target, v_today),
    (new.id, 'weekly', v_metric, v_target * 5, v_today),
    (new.id, 'monthly', v_metric, v_target * 20, v_today);
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function private.handle_new_user();

create function private.level_json(p_user uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('xp', x.xp, 'level', l.lv,
    'level_start', c.step * l.lv * (l.lv - 1) / 2, 'level_end', c.step * l.lv * (l.lv + 1) / 2)
  from (select private.total_xp(p_user) as xp) x,
       (select (private.cfg() ->> 'level_step')::int as step) c,
       lateral (select private.level_for(x.xp, c.step) as lv) l
$$;

create function public.get_me() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := private.uid(); v_cfg jsonb := private.cfg();
begin
  return (select jsonb_build_object(
    'id', p.id, 'username', p.username, 'full_name', p.full_name, 'avatar_path', p.avatar_path,
    'timezone', p.timezone, 'reading_days', p.reading_days, 'personal_target', p.personal_target,
    'share_with_friends', p.share_with_friends, 'share_with_communities', p.share_with_communities,
    'share_achievements', p.share_achievements, 'today', private.today_for(v_uid),
    'progress', private.level_json(v_uid),
    'unread', (select count(*) from public.notifications where user_id = v_uid and read_at is null),
    'editions', coalesce((select jsonb_agg(jsonb_build_object(
        'id', e.id, 'name', e.name, 'translation_code', e.translation_code, 'translation', t.name,
        'catholic_canon', t.catholic_canon, 'first_page', e.first_page, 'last_page', e.last_page,
        'is_default', e.is_default) order by e.is_default desc, e.created_at)
      from public.bible_editions e join public.bible_translations t on t.code = e.translation_code
      where e.user_id = v_uid and e.archived_at is null), '[]'),
    'goals', (select jsonb_object_agg(q.period, jsonb_build_object('metric', g.metric, 'target', g.target))
      from (values ('daily'), ('weekly'), ('monthly')) q(period)
      cross join lateral (select (private.goal_on(v_uid, q.period, private.today_for(v_uid))).*) g
      where g.target is not null),
    'rules', jsonb_build_object('timely_days', v_cfg -> 'timely_days',
      'max_backdate_days', v_cfg -> 'max_backdate_days', 'max_pages', v_cfg -> 'max_pages_per_session',
      'free_edits', v_cfg -> 'free_edits', 'edit_window_days', v_cfg -> 'edit_window_days'))
  from public.profiles p where p.id = v_uid);
end $$;

create function public.get_reference() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'translations', (select jsonb_agg(jsonb_build_object('code', code, 'name', name) order by sort_order)
      from public.bible_translations),
    'books', (select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'testament', testament,
      'chapters', max_chapter, 'deuterocanonical', deuterocanonical) order by sort_order)
      from public.bible_books))
$$;

create function private.own_file(p_path text, p_uid uuid) returns text
language plpgsql immutable set search_path = '' as $$
begin
  if nullif(p_path, '') is null then return null; end if;
  if p_path !~ ('^' || p_uid::text || '/[A-Za-z0-9_.-]+$') then perform private.fail('invalid_file'); end if;
  return p_path;
end $$;

create function public.update_profile(p jsonb) returns jsonb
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
    updated_at = now()
  where id = v_uid;
  return public.get_me();
end $$;

create function public.save_edition(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.uid(); v_id uuid := (p ->> 'id')::uuid;
  v_first int := coalesce((p ->> 'first_page')::int, 1); v_last int := (p ->> 'last_page')::int;
  v_name text := btrim(coalesce(p ->> 'name', '')); v_default boolean := coalesce((p ->> 'is_default')::boolean, false);
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(v_uid::text));
  if char_length(v_name) not between 1 and 80 then perform private.fail('invalid_name'); end if;
  if v_first not between 1 and 10000 or v_last not between 1 and 10000 or v_last <= v_first then
    perform private.fail('invalid_edition_pages');
  end if;
  if not exists (select 1 from public.bible_translations where code = p ->> 'translation_code') then
    perform private.fail('invalid_translation');
  end if;
  if v_id is not null then
    if not exists (select 1 from public.bible_editions
        where id = v_id and user_id = v_uid and archived_at is null) then
      perform private.fail('edition_not_found');
    end if;
    if exists (select 1 from public.reading_sessions where edition_id = v_id and deleted_at is null
        and (page_start < v_first or page_end > v_last)) then
      perform private.fail('edition_pages_conflict');
    end if;
  elsif (select count(*) from public.bible_editions where user_id = v_uid and archived_at is null) >= 20 then
    perform private.fail('too_many_editions');
  end if;
  if v_default then
    update public.bible_editions set is_default = false where user_id = v_uid and is_default;
  end if;
  if v_id is null then
    insert into public.bible_editions (user_id, translation_code, name, first_page, last_page, is_default)
    values (v_uid, p ->> 'translation_code', v_name, v_first, v_last, v_default);
  else
    update public.bible_editions set translation_code = p ->> 'translation_code', name = v_name,
      first_page = v_first, last_page = v_last, is_default = is_default or v_default where id = v_id;
  end if;
  return public.get_me();
end $$;

create function public.archive_edition(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.uid();
begin
  if exists (select 1 from public.bible_editions where id = p_id and user_id = v_uid and is_default) then
    perform private.fail('default_edition');
  end if;
  update public.bible_editions set archived_at = now()
   where id = p_id and user_id = v_uid and archived_at is null;
  if not found then perform private.fail('edition_not_found'); end if;
  return public.get_me();
end $$;

create function public.save_goals(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.uid(); v_today date := private.today_for(v_uid); v_period text; v_g jsonb; v_days smallint[];
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(v_uid::text));
  foreach v_period in array array['daily', 'weekly', 'monthly'] loop
    v_g := p -> v_period;
    continue when v_g is null;
    if coalesce(v_g ->> 'metric', '') not in ('minutes', 'pages')
       or coalesce((v_g ->> 'target')::int, 0) not between 1 and 100000 then
      perform private.fail('invalid_goal');
    end if;
    insert into public.reading_goals (user_id, period, metric, target, effective_from)
    values (v_uid, v_period, v_g ->> 'metric', (v_g ->> 'target')::int, v_today)
    on conflict (user_id, period, effective_from)
      do update set metric = excluded.metric, target = excluded.target;
  end loop;
  if p ? 'reading_days' then
    select array_agg(distinct d::smallint order by d::smallint) into v_days
      from jsonb_array_elements_text(p -> 'reading_days') d;
    if v_days is null or not v_days <@ '{0,1,2,3,4,5,6}'::smallint[] then perform private.fail('invalid_goal'); end if;
    update public.profiles set reading_days = v_days where id = v_uid;
  end if;
  if p ? 'personal_target' then
    update public.profiles set personal_target = nullif(left(btrim(p ->> 'personal_target'), 200), '') where id = v_uid;
  end if;
  perform private.settle_rewards(v_uid, v_today, v_today);
  return public.get_me();
end $$;

-- ------------------------------------------------------------------- sessões
create function private.session_json(p_s public.reading_sessions) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id', p_s.id, 'book_id', p_s.book_id, 'book', b.name, 'edition_id', p_s.edition_id, 'edition', e.name,
    'chapter_start', p_s.chapter_start, 'chapter_end', p_s.chapter_end,
    'page_start', p_s.page_start, 'page_end', p_s.page_end, 'pages', p_s.page_end - p_s.page_start + 1,
    'minutes', p_s.minutes, 'reading_date', p_s.reading_date, 'notes', p_s.notes,
    'status', p_s.status, 'plausibility', p_s.plausibility, 'multiplier', p_s.multiplier,
    'xp_eligible', p_s.xp_eligible, 'xp_awarded', p_s.xp_awarded, 'explanation', p_s.explanation,
    'counted', p_s.counted, 'edit_count', p_s.edit_count, 'created_at', p_s.created_at)
  from public.bible_books b, public.bible_editions e where b.id = p_s.book_id and e.id = p_s.edition_id
$$;

create function private.check_reading(p_uid uuid, p jsonb, p_ignore uuid) returns void
language plpgsql stable set search_path = '' as $$
declare
  v_cfg jsonb := private.cfg(); v_today date := private.today_for(p_uid);
  v_e public.bible_editions; v_b public.bible_books; v_catholic boolean;
  v_ps int := (p ->> 'page_start')::int; v_pe int := (p ->> 'page_end')::int;
  v_cs int := (p ->> 'chapter_start')::int; v_ce int := (p ->> 'chapter_end')::int;
  v_min int := (p ->> 'minutes')::int; v_date date := (p ->> 'reading_date')::date;
  v_count int; v_total int; v_overlap jsonb;
begin
  select * into v_e from public.bible_editions
   where id = (p ->> 'edition_id')::uuid and user_id = p_uid
     and (archived_at is null or p_ignore is not null);
  if v_e.id is null then perform private.fail('edition_not_found'); end if;
  select catholic_canon into v_catholic from public.bible_translations where code = v_e.translation_code;
  select * into v_b from public.bible_books where id = (p ->> 'book_id')::int;
  if v_b.id is null or (v_b.deuterocanonical and not v_catholic) then perform private.fail('invalid_book'); end if;

  if v_ps is null or v_pe is null or v_ps < 1 or v_pe > 10000 then perform private.fail('invalid_pages'); end if;
  if v_pe < v_ps then perform private.fail('page_order'); end if;
  if v_pe - v_ps + 1 > (v_cfg ->> 'max_pages_per_session')::int then perform private.fail('too_many_pages'); end if;
  if v_ps < v_e.first_page or v_pe > v_e.last_page then
    perform private.fail('pages_outside_edition', v_e.first_page || '–' || v_e.last_page);
  end if;
  if v_min is null or v_min < 1 then perform private.fail('invalid_minutes'); end if;
  if v_min > 720 then perform private.fail('too_many_minutes'); end if;
  if (v_cs is null) <> (v_ce is null) or v_cs < 1 or v_ce < v_cs or v_ce > v_b.max_chapter then
    perform private.fail('invalid_chapters', v_b.max_chapter::text);
  end if;
  if v_date is null then perform private.fail('invalid_date'); end if;
  if v_date > v_today then perform private.fail('future_date'); end if;
  if v_date < v_today - (v_cfg ->> 'max_backdate_days')::int then perform private.fail('date_too_old'); end if;
  if char_length(coalesce(p ->> 'notes', '')) > 2000 then perform private.fail('notes_too_long'); end if;

  select count(*), coalesce(sum(minutes), 0) into v_count, v_total from public.reading_sessions
   where user_id = p_uid and deleted_at is null and reading_date = v_date and id is distinct from p_ignore;
  if v_count >= (v_cfg ->> 'max_sessions_per_day')::int then perform private.fail('too_many_sessions'); end if;
  if v_total + v_min > 1440 then perform private.fail('day_overflow'); end if;

  if exists (select 1 from public.reading_sessions
      where user_id = p_uid and deleted_at is null and edition_id = v_e.id and reading_date = v_date
        and page_start = v_ps and page_end = v_pe and id is distinct from p_ignore) then
    perform private.fail('duplicate_session');
  end if;
  if not coalesce((p ->> 'confirm_overlap')::boolean, false) then
    select jsonb_agg(jsonb_build_object('page_start', page_start, 'page_end', page_end,
             'reading_date', reading_date) order by reading_date desc) into v_overlap
      from public.reading_sessions
     where user_id = p_uid and deleted_at is null and edition_id = v_e.id and id is distinct from p_ignore
       and reading_date between v_date - (v_cfg ->> 'overlap_window_days')::int
                            and v_date + (v_cfg ->> 'overlap_window_days')::int
       -- terminar e recomeçar na mesma página é normal
       and least(page_end, v_pe) - greatest(page_start, v_ps) >= 1;
    if v_overlap is not null then perform private.fail('overlap_needs_confirmation', v_overlap::text); end if;
  end if;
end $$;

create function private.reading_result(p_uid uuid, p_session uuid, p_level_before int, p_xp_before int, p_notif bigint)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'session', (select private.session_json(s) from public.reading_sessions s where s.id = p_session),
    'progress', private.level_json(p_uid),
    'xp_change', private.total_xp(p_uid) - p_xp_before,
    'level_up', (private.level_json(p_uid) ->> 'level')::int > p_level_before,
    'goal_completed', exists (select 1 from public.reading_sessions s
       cross join lateral private.goal_days(p_uid, s.reading_date, s.reading_date) where s.id = p_session),
    'achievements', coalesce((select jsonb_agg(jsonb_build_object('title', title, 'body', body) order by id)
       from public.notifications where user_id = p_uid and type = 'achievement' and id > p_notif), '[]'))
$$;

create function public.register_reading(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.uid(); v_req uuid := (p ->> 'client_request_id')::uuid;
  v_id uuid; v_level int; v_xp int; v_notif bigint;
begin
  if v_req is null then perform private.fail('missing_request_id'); end if;
  -- uma gravação por vez para cada leitor: XP e limites não sofrem corrida
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(v_uid::text));
  v_xp := private.total_xp(v_uid);
  v_level := (private.level_json(v_uid) ->> 'level')::int;
  select coalesce(max(id), 0) into v_notif from public.notifications where user_id = v_uid;

  -- reenvio da mesma requisição (clique duplo, rede instável): devolve o original
  select id into v_id from public.reading_sessions where user_id = v_uid and client_request_id = v_req;
  if v_id is not null then return private.reading_result(v_uid, v_id, v_level, v_xp, v_notif); end if;

  perform private.check_reading(v_uid, p, null);
  insert into public.reading_sessions (user_id, edition_id, book_id, chapter_start, chapter_end,
    page_start, page_end, minutes, reading_date, notes, client_request_id, reread_confirmed)
  values (v_uid, (p ->> 'edition_id')::uuid, (p ->> 'book_id')::smallint,
    (p ->> 'chapter_start')::smallint, (p ->> 'chapter_end')::smallint,
    (p ->> 'page_start')::int, (p ->> 'page_end')::int, (p ->> 'minutes')::int,
    (p ->> 'reading_date')::date, nullif(btrim(p ->> 'notes'), ''), v_req,
    coalesce((p ->> 'confirm_overlap')::boolean, false))
  returning id into v_id;
  perform private.recalculate(v_uid, (p ->> 'reading_date')::date, 'created', v_id);
  return private.reading_result(v_uid, v_id, v_level, v_xp, v_notif);
end $$;

create function public.update_reading(p_id uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.uid(); v_cfg jsonb := private.cfg(); v_old public.reading_sessions;
  v_level int; v_xp int; v_notif bigint; v_new_date date := (p ->> 'reading_date')::date; v_material boolean;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(v_uid::text));
  select * into v_old from public.reading_sessions where id = p_id and user_id = v_uid and deleted_at is null;
  if v_old.id is null then perform private.fail('session_not_found'); end if;
  perform private.check_reading(v_uid, p, p_id);
  v_xp := private.total_xp(v_uid);
  v_level := (private.level_json(v_uid) ->> 'level')::int;
  select coalesce(max(id), 0) into v_notif from public.notifications where user_id = v_uid;
  -- anotações e capítulos não consomem as correções livres; dados da pontuação sim
  v_material := (v_old.page_start, v_old.page_end, v_old.minutes, v_old.reading_date, v_old.edition_id)
    is distinct from ((p ->> 'page_start')::int, (p ->> 'page_end')::int, (p ->> 'minutes')::int,
                      v_new_date, (p ->> 'edition_id')::uuid);
  update public.reading_sessions set
    edition_id = (p ->> 'edition_id')::uuid, book_id = (p ->> 'book_id')::smallint,
    chapter_start = (p ->> 'chapter_start')::smallint, chapter_end = (p ->> 'chapter_end')::smallint,
    page_start = (p ->> 'page_start')::int, page_end = (p ->> 'page_end')::int,
    minutes = (p ->> 'minutes')::int, reading_date = v_new_date,
    notes = nullif(btrim(p ->> 'notes'), ''),
    reread_confirmed = reread_confirmed or coalesce((p ->> 'confirm_overlap')::boolean, false),
    edit_count = edit_count + v_material::int,
    xp_ceiling = case when v_material and (edit_count + 1 > (v_cfg ->> 'free_edits')::int
        or now() - created_at > make_interval(days => (v_cfg ->> 'edit_window_days')::int))
      then least(coalesce(xp_ceiling, xp_awarded), xp_awarded) else xp_ceiling end,
    updated_at = now()
  where id = p_id;
  perform private.recalculate(v_uid, v_new_date, 'edited', p_id);
  if v_old.reading_date <> v_new_date then
    perform private.recalculate(v_uid, v_old.reading_date, 'recalculated', null);
  end if;
  return private.reading_result(v_uid, p_id, v_level, v_xp, v_notif);
end $$;

create function public.delete_reading(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.uid(); v_s public.reading_sessions;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(v_uid::text));
  update public.reading_sessions set deleted_at = now(), notes = null, counted = false
   where id = p_id and user_id = v_uid and deleted_at is null returning * into v_s;
  if v_s.id is null then perform private.fail('session_not_found'); end if;
  insert into public.session_evaluations (session_id, user_id, reason, config_version, inputs, result)
  values (p_id, v_uid, 'deleted', (private.cfg() ->> 'version')::int, '{}', '{"xp_awarded": 0}');
  perform private.reconcile_xp(v_uid, 'session', p_id::text, 0, v_s.reading_date,
    private.today_for(v_uid), 'Leitura excluída');
  perform private.recalculate(v_uid, v_s.reading_date, 'recalculated', null);
  return private.level_json(v_uid);
end $$;

create function public.list_readings(p_limit int default 20, p_offset int default 0, p_day date default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := private.uid();
begin
  return jsonb_build_object(
    'total', (select count(*) from public.reading_sessions
      where user_id = v_uid and deleted_at is null and (p_day is null or reading_date = p_day)),
    'items', coalesce((select jsonb_agg(private.session_json(s) order by s.reading_date desc, s.created_at desc)
      from (select * from public.reading_sessions
        where user_id = v_uid and deleted_at is null and (p_day is null or reading_date = p_day)
        order by reading_date desc, created_at desc
        limit least(greatest(p_limit, 1), 100) offset greatest(p_offset, 0)) s), '[]'));
end $$;

create function public.get_reading(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := private.uid(); v jsonb;
begin
  select private.session_json(s) || jsonb_build_object('audit', (
      select coalesce(jsonb_agg(jsonb_build_object('reason', a.reason, 'created_at', a.created_at,
        'result', a.result) order by a.id), '[]')
      from public.session_evaluations a where a.session_id = s.id))
    into v from public.reading_sessions s where id = p_id and user_id = v_uid and deleted_at is null;
  if v is null then perform private.fail('session_not_found'); end if;
  return v;
end $$;

-- --------------------------------------------------------- painel e estatísticas
create function private.goal_progress(p_uid uuid, p_period text, p_from date, p_to date, p_as_of date) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('metric', g.metric, 'target', g.target, 'value', (
    select coalesce(sum(case g.metric when 'pages' then s.pages else s.minutes end), 0)::int
      from public.reading_sessions s
     where s.user_id = p_uid and s.deleted_at is null and s.counted and s.reading_date between p_from and p_to))
  from (select (private.goal_on(p_uid, p_period, p_as_of)).*) g where g.target is not null
$$;

create function public.get_dashboard() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := private.uid(); v_today date := private.today_for(v_uid); v_week date := private.week_start(v_today);
begin
  return jsonb_build_object(
    'today', v_today,
    'progress', private.level_json(v_uid),
    'daily', private.goal_progress(v_uid, 'daily', v_today, v_today, v_today),
    'weekly', private.goal_progress(v_uid, 'weekly', v_week, v_week + 6, v_today),
    'monthly', private.goal_progress(v_uid, 'monthly', date_trunc('month', v_today)::date,
      (date_trunc('month', v_today) + interval '1 month - 1 day')::date, v_today),
    'streak', (select to_jsonb(k) from private.streaks(v_uid, v_today) k),
    'week_days', (select jsonb_agg(jsonb_build_object('day', d::date,
        'minutes', coalesce(t.minutes, 0), 'pages', coalesce(t.pages, 0),
        'goal', exists (select 1 from private.goal_days(v_uid, d::date, d::date))) order by d)
      from generate_series(v_week, v_week + 6, interval '1 day') d
      left join (select reading_date, sum(minutes)::int as minutes, sum(pages)::int as pages
        from public.reading_sessions where user_id = v_uid and deleted_at is null
        group by reading_date) t on t.reading_date = d::date),
    'totals', (select jsonb_build_object('minutes', coalesce(sum(minutes), 0), 'pages', coalesce(sum(pages), 0),
        'sessions', count(*), 'active_days', count(distinct reading_date),
        'average_minutes', coalesce(round(avg(minutes)), 0),
        'minutes_per_page', round(sum(minutes)::numeric / nullif(sum(pages), 0), 1))
      from public.reading_sessions where user_id = v_uid and deleted_at is null),
    'records', jsonb_build_object(
      'longest_session', (select max(minutes) from public.reading_sessions
        where user_id = v_uid and deleted_at is null and status in ('validated', 'partial')),
      'best_day', (select to_jsonb(a) from private.active_days(v_uid) a order by a.pages desc, a.day limit 1)),
    'coverage', (select jsonb_build_object('edition', e.name, 'edition_id', e.id,
        'first_page', e.first_page, 'last_page', e.last_page,
        'ranges', coalesce((select jsonb_agg(jsonb_build_array(lower(r), upper(r) - 1) order by lower(r))
          from (select unnest(range_agg(int4range(page_start, page_end, '[]'))) as r
            from public.reading_sessions where user_id = v_uid and edition_id = e.id
             and deleted_at is null and status <> 'review') q), '[]'),
        'bookmark', (select jsonb_build_object('page', page_end, 'book', b.name, 'book_id', b.id)
          from public.reading_sessions s join public.bible_books b on b.id = s.book_id
          where s.user_id = v_uid and s.edition_id = e.id and s.deleted_at is null
          order by s.reading_date desc, s.created_at desc limit 1))
      from public.bible_editions e where e.user_id = v_uid and e.is_default and e.archived_at is null),
    'recent', public.list_readings(5, 0) -> 'items');
end $$;

create function public.get_calendar(p_month date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := private.uid(); v_from date := date_trunc('month', p_month)::date;
  v_to date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
begin
  return jsonb_build_object('month', v_from, 'today', private.today_for(v_uid), 'days', coalesce((
    select jsonb_agg(jsonb_build_object('day', s.reading_date, 'minutes', s.minutes, 'pages', s.pages,
      'sessions', s.n, 'goal', g.day is not null) order by s.reading_date)
    from (select reading_date, sum(minutes)::int as minutes, sum(pages)::int as pages, count(*) as n
      from public.reading_sessions
      where user_id = v_uid and deleted_at is null and reading_date between v_from and v_to
      group by reading_date) s
    left join private.goal_days(v_uid, v_from, v_to) g on g.day = s.reading_date), '[]'));
end $$;

create function public.get_statistics(p_days int default 30) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := private.uid(); v_today date := private.today_for(v_uid);
  v_days int := least(greatest(p_days, 7), 90); v_week date := private.week_start(v_today);
begin
  return jsonb_build_object(
    'today', v_today,
    'daily', (select jsonb_agg(jsonb_build_object('day', d::date, 'minutes', coalesce(t.minutes, 0),
        'pages', coalesce(t.pages, 0)) order by d)
      from generate_series(v_today - v_days + 1, v_today, interval '1 day') d
      left join (select reading_date, sum(minutes)::int as minutes, sum(pages)::int as pages
        from public.reading_sessions where user_id = v_uid and deleted_at is null group by reading_date) t
        on t.reading_date = d::date),
    'weekly', (select jsonb_agg(jsonb_build_object('start', w.start, 'end', w.start + 6,
        'pages', a.pages, 'minutes', a.minutes, 'active_days', a.active_days,
        'goal', private.goal_progress(v_uid, 'weekly', w.start, w.start + 6, least(w.start + 6, v_today)))
        order by w.start)
      from (select v_week - 7 * i as start from generate_series(0, 11) i) w
      cross join lateral (select coalesce(sum(pages), 0)::int as pages, coalesce(sum(minutes), 0)::int as minutes,
          count(distinct reading_date) as active_days from public.reading_sessions
        where user_id = v_uid and deleted_at is null and reading_date between w.start and w.start + 6) a),
    'monthly', (select jsonb_agg(jsonb_build_object('month', m::date, 'pages', a.pages, 'minutes', a.minutes,
        'active_days', a.active_days) order by m)
      from generate_series(date_trunc('month', v_today) - interval '11 months',
                           date_trunc('month', v_today), interval '1 month') m
      cross join lateral (select coalesce(sum(pages), 0)::int as pages, coalesce(sum(minutes), 0)::int as minutes,
          count(distinct reading_date) as active_days from public.reading_sessions
        where user_id = v_uid and deleted_at is null and reading_date >= m::date
          and reading_date < (m + interval '1 month')::date) a));
end $$;

create function public.get_achievements() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := private.uid(); v_m jsonb := private.metrics(v_uid, private.today_for(v_uid));
begin
  return jsonb_build_object(
    'progress', private.level_json(v_uid),
    'items', (select jsonb_agg(jsonb_build_object('code', a.code, 'name', a.name, 'description', a.description,
        'category', a.category, 'xp', a.xp, 'threshold', a.threshold,
        'value', least((v_m ->> a.metric)::int, a.threshold), 'earned_on', u.earned_on) order by a.sort_order)
      from public.achievements a
      left join public.user_achievements u on u.achievement_code = a.code and u.user_id = v_uid),
    'books', (select coalesce(jsonb_agg(book_id), '[]') from private.completed_books(v_uid)),
    'xp_history', coalesce((select jsonb_agg(jsonb_build_object('kind', x.kind, 'amount', x.amount,
        'reason', x.reason, 'date', x.reference_date) order by x.id desc)
      from (select * from public.user_xp_transactions where user_id = v_uid order by id desc limit 30) x), '[]'));
end $$;

-- -------------------------------------------------------------- notificações
create function public.get_notifications() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := private.uid();
begin
  return coalesce((select jsonb_agg(to_jsonb(n) - 'user_id' order by n.id desc)
    from (select * from public.notifications where user_id = v_uid order by id desc limit 30) n), '[]');
end $$;

create function public.mark_notifications_read() returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.notifications set read_at = now() where user_id = private.uid() and read_at is null;
end $$;
