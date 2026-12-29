-- LOGOS 2.1 — proteção do motor de validação

-- A nota e o multiplicador, juntos, revelavam o limite exato da pontuação integral
-- e permitiam calibrar registros por tentativa. Ficam no servidor; a pessoa
-- continua vendo o resultado, a explicação e o XP recebido.
create or replace function private.session_json(p_s public.reading_sessions) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id', p_s.id, 'book_id', p_s.book_id, 'book', b.name, 'edition_id', p_s.edition_id, 'edition', e.name,
    'chapter_start', p_s.chapter_start, 'chapter_end', p_s.chapter_end,
    'page_start', p_s.page_start, 'page_end', p_s.page_end, 'pages', p_s.page_end - p_s.page_start + 1,
    'minutes', p_s.minutes, 'reading_date', p_s.reading_date, 'notes', p_s.notes,
    'status', p_s.status,
    'xp_eligible', p_s.xp_eligible, 'xp_awarded', p_s.xp_awarded, 'explanation', p_s.explanation,
    'counted', p_s.counted, 'edit_count', p_s.edit_count, 'created_at', p_s.created_at)
  from public.bible_books b, public.bible_editions e where b.id = p_s.book_id and e.id = p_s.edition_id
$$;
revoke select on public.reading_sessions from authenticated;
grant select (id, user_id, edition_id, book_id, chapter_start, chapter_end, page_start, page_end, pages, minutes,
  reading_date, notes, client_request_id, reread_confirmed, status, xp_eligible, xp_awarded, explanation, counted,
  edit_count, created_at, updated_at, deleted_at) on public.reading_sessions to authenticated;

-- Cada avaliação aponta para a versão que usou. Uma versão, depois de criada, não muda.
create function private.protect_scoring_config() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' or (new.version, new.params) is distinct from (old.version, old.params) then
    raise exception 'scoring_config_is_append_only';
  end if;
  return new;
end $$;
create trigger protect_scoring_config before update or delete on private.scoring_config
  for each row execute function private.protect_scoring_config();

-- Ajuste dos parâmetros pelo SQL Editor, sem passar pelo repositório:
--   select private.set_scoring('{"xp_daily_cap": 300}', 'motivo da mudança');
-- Só o proprietário do banco executa. Vale a partir do próximo registro ou correção de
-- cada pessoa, que também reavalia as leituras dela dos dias vizinhos.
create function private.set_scoring(p_changes jsonb, p_note text) returns int
language plpgsql set search_path = '' as $$
declare v_old jsonb; v_new jsonb; v_key text; v_version int; v_sample jsonb;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('scoring_config'));
  select params into v_old from private.scoring_config where active;
  if jsonb_typeof(p_changes) is distinct from 'object' or p_changes = '{}' then raise exception 'no_changes'; end if;
  for v_key in select jsonb_object_keys(p_changes) loop
    if not v_old ? v_key then raise exception 'unknown_parameter: %', v_key; end if;
    if jsonb_typeof(p_changes -> v_key) <> 'number' or (p_changes ->> v_key)::numeric < 0 then
      raise exception 'invalid_value: %', v_key;
    end if;
    if v_key ~ '(_days?|_sessions?|_score|_edits|_minutes|_limit|_month|_step|_threshold)$|^xp_'
       and (p_changes ->> v_key)::numeric % 1 <> 0 then
      raise exception 'must_be_integer: %', v_key;
    end if;
    -- divisores e logaritmos
    if v_key in ('level_step', 'cold_start_sessions', 'prior_minutes_per_page', 'prior_weight', 'sigma_floor',
        'duration_sigma_floor', 'extreme_pace', 'baseline_min_pace', 'baseline_max_pace', 'full_score')
       and (p_changes ->> v_key)::numeric = 0 then
      raise exception 'must_be_positive: %', v_key;
    end if;
  end loop;
  v_new := v_old || p_changes;
  if not ((v_new ->> 'full_score')::numeric > (v_new ->> 'partial_score')::numeric
      and (v_new ->> 'partial_score')::numeric >= (v_new ->> 'zero_score')::numeric) then
    raise exception 'invalid_score_bands';
  end if;
  -- uma sessão comum de quem está começando precisa continuar valendo XP integral
  v_sample := private.evaluate_session('{"pages": 14, "minutes": 35, "effective_pages": 14, "timely": true,
    "first_of_day": true, "day_xp_before": 0}', v_new);
  if v_sample ->> 'status' is distinct from 'validated' then raise exception 'ordinary_session_not_validated'; end if;
  select max(version) + 1 into v_version from private.scoring_config;
  update private.scoring_config set active = false where active;
  insert into private.scoring_config (version, active, note, params) values (v_version, true, p_note, v_new);
  return v_version;
end $$;

revoke execute on function private.protect_scoring_config(), private.set_scoring(jsonb, text) from public, anon, authenticated;
