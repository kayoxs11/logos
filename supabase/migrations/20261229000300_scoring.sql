-- LOGOS 1.0 — motor de pontuação
--
-- private.evaluate_session é uma função pura: as mesmas entradas e a mesma
-- configuração sempre produzem o mesmo resultado. Ela mede consistência
-- estatística; não prova que alguém leu, nem mede atenção ou compreensão.
--
-- Ponto de extensão: p_external_factor (0..1) permite acoplar futuramente uma
-- camada de detecção de anomalias sem alterar o restante do sistema.

create function private.fail(p_code text, p_detail text default null) returns void
language plpgsql as $$
begin
  raise exception using errcode = 'P0001', message = p_code, detail = coalesce(p_detail, '');
end $$;

create function private.uid() returns uuid
language plpgsql stable as $$
declare v uuid := auth.uid();
begin
  if v is null then perform private.fail('not_authenticated'); end if;
  return v;
end $$;

create function private.cfg() returns jsonb
language sql stable set search_path = '' as $$
  select params || jsonb_build_object('version', version) from private.scoring_config where active
$$;

create function private.level_for(p_xp int, p_step int) returns int
language plpgsql immutable as $$
declare v_level int := 1;
begin
  -- XP acumulado para chegar ao nível N: step * N * (N - 1) / 2
  while p_step * v_level * (v_level + 1) / 2 <= greatest(p_xp, 0) loop
    v_level := v_level + 1;
  end loop;
  return v_level;
end $$;

create function private.evaluate_session(
  p_in jsonb, p_cfg jsonb, p_external_factor numeric default 1
) returns jsonb
language plpgsql immutable as $$
declare
  v_pages int := (p_in ->> 'pages')::int;
  v_minutes int := (p_in ->> 'minutes')::int;
  v_effective int := (p_in ->> 'effective_pages')::int;
  v_timely boolean := (p_in ->> 'timely')::boolean;
  v_n int := coalesce((p_in ->> 'history_count')::int, 0);
  v_hist_mean float8 := coalesce((p_in ->> 'history_mean')::float8, 0);
  v_hist_ss float8 := coalesce((p_in ->> 'history_ss')::float8, 0);
  v_reviews int := coalesce((p_in ->> 'recent_reviews')::int, 0);
  v_ceiling int := (p_in ->> 'xp_ceiling')::int;
  v_k float8 := (p_cfg ->> 'prior_weight')::float8;
  v_mu0 float8 := ln((p_cfg ->> 'prior_minutes_per_page')::float8);
  v_s0 float8 := (p_cfg ->> 'prior_sigma')::float8;
  v_pace float8; v_mu float8; v_sigma float8; v_z float8; v_excess float8;
  v_score float8; v_int int; v_mult numeric(3, 2); v_status text; v_why text;
  v_repeat float8 := 1; v_eligible int; v_xp int;
begin
  if v_pages is null or v_pages < 1 or v_minutes is null or v_minutes < 1 then
    raise exception 'invalid_evaluation_input';
  end if;

  -- 1. ritmo observado e ritmo esperado (média bayesiana em escala logarítmica):
  --    começa na referência configurada e migra aos poucos para o ritmo do leitor
  v_pace := v_minutes::float8 / v_pages;
  v_mu := (v_k * v_mu0 + v_n * v_hist_mean) / (v_k + v_n);
  v_mu := least(greatest(v_mu, ln((p_cfg ->> 'baseline_min_pace')::float8)),
                ln((p_cfg ->> 'baseline_max_pace')::float8));
  -- a variância usa só a dispersão do próprio leitor: afastar-se da referência
  -- não alarga a tolerância
  v_sigma := sqrt((v_k * v_s0 ^ 2 + v_hist_ss) / (v_k + v_n));
  v_sigma := least(greatest(v_sigma, (p_cfg ->> 'sigma_floor')::float8),
                   (p_cfg ->> 'sigma_ceiling')::float8);

  -- 2. desvio: ler devagar (meditar, estudar) pesa menos do que ler rápido demais
  v_z := (ln(v_pace) - v_mu) / v_sigma;
  v_excess := greatest(
    abs(v_z) * case when v_z > 0 then (p_cfg ->> 'slow_side_weight')::float8 else 1 end
    - (p_cfg ->> 'tolerance_z')::float8, 0);
  v_score := 100 * exp(-(v_excess ^ 2) / 2);

  -- inconsistência extrema: abaixo deste ritmo nem um histórico rápido sustenta a nota
  if v_pace < (p_cfg ->> 'extreme_pace')::float8 then
    v_score := v_score * (v_pace / (p_cfg ->> 'extreme_pace')::float8) ^ 3;
  end if;

  -- 3. reincidência: só pesa quando a própria sessão já está fora do padrão
  if v_excess > 0 and v_reviews >= (p_cfg ->> 'repeat_threshold')::int then
    v_repeat := greatest(
      (p_cfg ->> 'repeat_factor')::float8 ^ (v_reviews - (p_cfg ->> 'repeat_threshold')::int + 1),
      (p_cfg ->> 'repeat_floor')::float8);
    v_score := v_score * v_repeat;
  end if;
  v_score := v_score * least(greatest(coalesce(p_external_factor, 1), 0), 1);
  v_int := round(v_score)::int;

  -- 4. faixa e multiplicador
  if v_int >= (p_cfg ->> 'full_score')::int then
    v_status := 'validated'; v_mult := 1;
    v_why := 'Sessão validada. O tempo e as páginas são consistentes entre si.';
  elsif v_int >= (p_cfg ->> 'partial_score')::int then
    v_status := 'partial';
    v_mult := round((v_int::numeric / (p_cfg ->> 'full_score')::int), 2);
    v_why := 'Sua sessão recebeu pontuação parcial. O ritmo informado está '
      || case when v_z < 0 then 'mais rápido' else 'mais lento' end || ' que o esperado.';
  else
    v_status := 'review';
    v_mult := case when v_int < (p_cfg ->> 'zero_score')::int then 0
                   else round((v_int::numeric / (p_cfg ->> 'full_score')::int), 2) end;
    v_why := 'Precisamos revisar os dados desta leitura. Confira as páginas e a duração; '
      || 'se houver engano, você pode corrigir o registro.';
  end if;

  -- 5. XP elegível: base única por dia + páginas ainda não contadas, com teto diário
  v_eligible := v_effective * (p_cfg ->> 'xp_per_page')::int
    + case when (p_in ->> 'first_of_day')::boolean
             and v_minutes >= (p_cfg ->> 'min_active_minutes')::int
           then (p_cfg ->> 'xp_base')::int else 0 end;
  if not v_timely then
    v_eligible := 0;
    if v_status <> 'review' then
      v_status := 'history';
      v_why := 'Leitura antiga adicionada ao seu histórico. Registros feitos mais de '
        || (p_cfg ->> 'timely_days') || ' dias depois não geram XP nem sequência.';
    end if;
  end if;
  v_xp := floor(v_eligible * v_mult)::int;

  if v_xp > greatest((p_cfg ->> 'xp_daily_cap')::int - (p_in ->> 'day_xp_before')::int, 0) then
    v_xp := greatest((p_cfg ->> 'xp_daily_cap')::int - (p_in ->> 'day_xp_before')::int, 0);
    v_why := v_why || ' Você atingiu o limite de XP por leitura deste dia.';
  end if;
  if v_ceiling is not null and v_xp > v_ceiling then
    v_xp := v_ceiling;
    v_why := v_why || ' Como o registro foi corrigido várias vezes ou depois do prazo, o XP não aumenta.';
  end if;
  if v_timely and v_effective < v_pages then
    v_why := v_why || ' ' || (v_pages - v_effective)
      || case when v_pages - v_effective = 1 then ' página já registrada há pouco não somou XP de novo.'
              else ' páginas já registradas há pouco não somaram XP de novo.' end;
  end if;

  return jsonb_build_object(
    'status', v_status, 'plausibility', v_int, 'multiplier', v_mult,
    'xp_eligible', v_eligible, 'xp_awarded', v_xp, 'explanation', v_why,
    'counted', v_timely and v_status in ('validated', 'partial'),
    'analysis', jsonb_build_object(
      'minutes_per_page', round(v_pace::numeric, 3),
      'pages_per_minute', round((1 / v_pace)::numeric, 3),
      'expected_minutes_per_page', round(exp(v_mu)::numeric, 3),
      'sigma', round(v_sigma::numeric, 4), 'z', round(v_z::numeric, 4),
      'repeat_factor', round(v_repeat::numeric, 3),
      'external_factor', p_external_factor));
end $$;

-- ------------------------------------------------------------- livro-razão de XP
-- Leva a soma das transações de uma origem ao valor esperado, sempre inserindo
-- diferenças: o histórico nunca é apagado nem reescrito.
create function private.reconcile_xp(
  p_user uuid, p_kind text, p_key text, p_expected int, p_date date, p_today date, p_reason text
) returns int
language plpgsql set search_path = '' as $$
declare v_date date; v_row record; v_delta int; v_total int := 0;
begin
  v_date := coalesce(p_date,
    (select reference_date from public.user_xp_transactions
      where user_id = p_user and kind = p_kind and source_key = p_key
      group by reference_date having sum(amount) <> 0 order by reference_date limit 1),
    p_today);
  for v_row in
    select reference_date, sum(amount)::int as total from public.user_xp_transactions
     where user_id = p_user and kind = p_kind and source_key = p_key and reference_date <> v_date
     group by reference_date having sum(amount) <> 0
  loop
    insert into public.user_xp_transactions (user_id, kind, source_key, amount, reference_date, reason)
    values (p_user, p_kind, p_key, -v_row.total, v_row.reference_date, 'Ajuste: ' || p_reason);
    v_total := v_total - v_row.total;
  end loop;
  select p_expected - coalesce(sum(amount), 0)::int into v_delta from public.user_xp_transactions
   where user_id = p_user and kind = p_kind and source_key = p_key and reference_date = v_date;
  if v_delta <> 0 then
    insert into public.user_xp_transactions (user_id, kind, source_key, amount, reference_date, reason)
    values (p_user, p_kind, p_key, v_delta, v_date,
      case when exists (select 1 from public.user_xp_transactions
        where user_id = p_user and kind = p_kind and source_key = p_key)
      then 'Ajuste: ' else '' end || p_reason);
  end if;
  return v_total + v_delta;
end $$;

create function private.total_xp(p_user uuid) returns int
language sql stable set search_path = '' as $$
  select coalesce(sum(amount), 0)::int from public.user_xp_transactions where user_id = p_user
$$;

create function private.today_for(p_user uuid) returns date
language sql stable set search_path = '' as $$
  select (now() at time zone timezone)::date from public.profiles where id = p_user
$$;

-- semana brasileira: domingo a sábado
create function private.week_start(p_day date) returns date
language sql immutable as $$ select p_day - extract(dow from p_day)::int $$;

-- ----------------------------------------------------------- métricas do leitor
create function private.active_days(p_user uuid) returns table (day date, minutes int, pages int)
language sql stable set search_path = '' as $$
  select reading_date, sum(s.minutes)::int, sum(s.pages)::int
    from public.reading_sessions s
   where user_id = p_user and deleted_at is null and counted
   group by reading_date
  having sum(s.minutes) >= (select (private.cfg() ->> 'min_active_minutes')::int)
$$;

create function private.streaks(p_user uuid, p_today date)
returns table (current_streak int, longest_streak int)
language sql stable set search_path = '' as $$
  with numbered as (
    select day, day - (row_number() over (order by day))::int as island
      from private.active_days(p_user)
  ), islands as (
    select count(*)::int as size, max(day) as last_day from numbered group by island
  )
  select coalesce(max(size) filter (where last_day >= p_today - 1), 0), coalesce(max(size), 0)
    from islands
$$;

create function private.goal_on(p_user uuid, p_period text, p_day date) returns public.reading_goals
language sql stable set search_path = '' as $$
  select g from public.reading_goals g
   where user_id = p_user and period = p_period and effective_from <= p_day
   order by effective_from desc limit 1
$$;

create function private.goal_days(p_user uuid, p_from date default '-infinity', p_to date default 'infinity')
returns table (day date)
language sql stable set search_path = '' as $$
  select a.day from private.active_days(p_user) a
    cross join lateral (select (private.goal_on(p_user, 'daily', a.day)).*) g
   where a.day between p_from and p_to
     and case g.metric when 'pages' then a.pages else a.minutes end >= g.target
$$;

-- Um livro é concluído quando as sessões válidas cobrem todos os capítulos.
create function private.completed_books(p_user uuid) returns table (book_id smallint)
language sql stable set search_path = '' as $$
  select s.book_id
    from public.reading_sessions s
    join public.bible_editions e on e.id = s.edition_id
    join public.bible_translations t on t.code = e.translation_code
    join public.bible_books b on b.id = s.book_id
    cross join lateral generate_series(s.chapter_start::int, s.chapter_end::int) as ch
   where s.user_id = p_user and s.deleted_at is null and s.counted and s.chapter_start is not null
     and s.minutes >= (s.chapter_end - s.chapter_start + 1)
                      * (select (private.cfg() ->> 'min_minutes_per_chapter')::numeric)
   group by s.book_id, b.chapters, b.chapters_catholic
  having count(distinct ch) filter (
           where ch <= case when t.catholic_canon then b.chapters_catholic else b.chapters end)
         >= case when bool_or(t.catholic_canon) then b.chapters_catholic else b.chapters end
$$;

create function private.metrics(p_user uuid, p_today date) returns jsonb
language sql stable set search_path = '' as $$
  with s as (
    select count(*)::int as sessions, coalesce(sum(pages), 0)::int as pages,
           coalesce(sum(minutes), 0)::int as minutes
      from public.reading_sessions where user_id = p_user and deleted_at is null and counted
  ), b as (select book_id from private.completed_books(p_user))
  select jsonb_build_object(
    'sessions', s.sessions, 'pages', s.pages, 'minutes', s.minutes,
    'active_days', (select count(*) from private.active_days(p_user)),
    'longest_streak', (select longest_streak from private.streaks(p_user, p_today)),
    'goal_days', (select count(*) from private.goal_days(p_user)),
    'books', (select count(*) from b),
    'books_torah', (select count(*) from b where book_id between 1 and 5),
    'books_gospels', (select count(*) from b where book_id between 40 and 43),
    'books_nt', (select count(*) from b where book_id between 40 and 66),
    'books_common', (select count(*) from b where book_id <= 66),
    'challenges', (select count(*) from (
        select 1 from public.user_xp_transactions
         where user_id = p_user and kind = 'challenge'
         group by source_key having sum(amount) > 0) c))
  from s
$$;

create function private.notify(p_user uuid, p_type text, p_title text, p_body text, p_link text)
returns void language sql set search_path = '' as $$
  insert into public.notifications (user_id, type, title, body, link)
  values (p_user, p_type, p_title, p_body, p_link)
$$;

-- ---------------------------------------------------------------- recompensas
create function private.settle_rewards(p_user uuid, p_from date, p_to date) returns void
language plpgsql set search_path = '' as $$
declare
  v_cfg jsonb := private.cfg();
  v_today date := private.today_for(p_user);
  v_metrics jsonb; v_row record;
begin
  -- meta diária
  for v_row in
    select d::date as day, exists (select 1 from private.goal_days(p_user, d::date, d::date)) as done
      from generate_series(p_from, least(p_to, v_today), interval '1 day') d
  loop
    perform private.reconcile_xp(p_user, 'daily_goal', v_row.day::text,
      case when v_row.done then (v_cfg ->> 'xp_daily_goal')::int else 0 end,
      v_row.day, v_today, 'Meta diária concluída');
  end loop;

  -- livros concluídos (e os que deixaram de estar, após uma correção)
  for v_row in
    select b.id, b.name, c.book_id is not null as done
      from public.bible_books b
      left join private.completed_books(p_user) c on c.book_id = b.id
     where c.book_id is not null or exists (
       select 1 from public.user_xp_transactions x
        where x.user_id = p_user and x.kind = 'book' and x.source_key = b.id::text)
  loop
    perform private.reconcile_xp(p_user, 'book', v_row.id::text,
      case when v_row.done then (v_cfg ->> 'xp_book')::int else 0 end,
      null, v_today, 'Livro concluído: ' || v_row.name);
  end loop;

  -- desafios individuais: a data de conclusão é a do dia que atingiu o alvo
  update public.challenge_participants p
     set completed_on = r.done_on
    from (
      select cp.challenge_id, (
        select a.day from private.active_days(p_user) a
         where a.day between greatest(c.starts_on, cp.joined_on) and c.ends_on
         order by a.day offset c.target - 1 limit 1) as done_on
        from public.challenge_participants cp
        join public.community_challenges c on c.id = cp.challenge_id
       where cp.user_id = p_user and c.kind = 'reading_days') r
   where p.user_id = p_user and p.challenge_id = r.challenge_id
     and p.completed_on is distinct from r.done_on;

  for v_row in
    select c.id, c.title, p.completed_on,
           p.completed_on is not null and c.target >= (v_cfg ->> 'challenge_min_days')::int as worth,
           row_number() over (
             partition by date_trunc('month', p.completed_on),
               c.target >= (v_cfg ->> 'challenge_min_days')::int
             order by p.completed_on, c.id) as position
      from public.challenge_participants p
      join public.community_challenges c on c.id = p.challenge_id
     where p.user_id = p_user and c.kind = 'reading_days'
  loop
    perform private.reconcile_xp(p_user, 'challenge', v_row.id::text,
      case when v_row.worth and v_row.position <= (v_cfg ->> 'challenge_rewards_per_month')::int
           then (v_cfg ->> 'xp_challenge')::int else 0 end,
      v_row.completed_on, v_today, 'Desafio concluído: ' || v_row.title);
  end loop;

  -- conquistas
  v_metrics := private.metrics(p_user, v_today);
  for v_row in
    select a.*, coalesce((v_metrics ->> a.metric)::int, 0) >= a.threshold as done, u.user_id is not null as had
      from public.achievements a
      left join public.user_achievements u on u.achievement_code = a.code and u.user_id = p_user
     order by a.sort_order
  loop
    if v_row.done and not v_row.had then
      insert into public.user_achievements (user_id, achievement_code, earned_on)
      values (p_user, v_row.code, v_today);
      perform private.notify(p_user, 'achievement', 'Conquista: ' || v_row.name, v_row.description, '#/conquistas');
    elsif v_row.had and not v_row.done then
      delete from public.user_achievements where user_id = p_user and achievement_code = v_row.code;
    end if;
    if v_row.done or v_row.had then
      perform private.reconcile_xp(p_user, 'achievement', v_row.code,
        case when v_row.done then v_row.xp else 0 end, null, v_today, 'Conquista: ' || v_row.name);
    end if;
  end loop;
end $$;

-- ------------------------------------------------------------------ recálculo
-- Contexto de uma sessão = tudo o que veio antes dela (data de leitura, criação).
create function private.session_inputs(p_session public.reading_sessions, p_cfg jsonb) returns jsonb
language sql stable set search_path = '' as $$
  with prior as (
    select s.* from public.reading_sessions s
     where s.user_id = p_session.user_id and s.deleted_at is null
       and (s.reading_date, s.created_at, s.id)
           < (p_session.reading_date, p_session.created_at, p_session.id)
  ), hist as (
    select ln(minutes::float8 / pages) as x from prior
     where edition_id = p_session.edition_id and status in ('validated', 'partial')
     order by reading_date desc, created_at desc limit (p_cfg ->> 'history_limit')::int
  ), h as (
    select count(*)::int as n, avg(x) as mean, coalesce(var_pop(x), 0) * count(*) as ss from hist
  ), diff as (
    select (p_session.created_at at time zone pr.timezone)::date - p_session.reading_date as days
      from public.profiles pr where pr.id = p_session.user_id
  )
  select jsonb_build_object(
    'pages', p_session.page_end - p_session.page_start + 1,
    'minutes', p_session.minutes,
    'effective_pages', (
      select count(*) from generate_series(p_session.page_start, p_session.page_end) pg
       where not exists (
         select 1 from prior where edition_id = p_session.edition_id
            and reading_date >= p_session.reading_date - (p_cfg ->> 'overlap_window_days')::int
            and status <> 'review'
            and pg between page_start and page_end)),
    'timely', diff.days between 0 and (p_cfg ->> 'timely_days')::int,
    'first_of_day', not exists (
      select 1 from prior where reading_date = p_session.reading_date and counted
         and minutes >= (p_cfg ->> 'min_active_minutes')::int),
    'day_xp_before', (select coalesce(sum(xp_awarded), 0) from prior
                       where reading_date = p_session.reading_date),
    'history_count', h.n, 'history_mean', round(h.mean::numeric, 6),
    'history_ss', round(h.ss::numeric, 6),
    'recent_reviews', (select count(*) from prior
        where status = 'review'
          and reading_date >= p_session.reading_date - (p_cfg ->> 'repeat_window_days')::int),
    'xp_ceiling', p_session.xp_ceiling)
  from h, diff
$$;

create function private.recalculate(p_user uuid, p_from date, p_reason text, p_session uuid) returns void
language plpgsql set search_path = '' as $$
declare
  v_cfg jsonb := private.cfg();
  v_to date := p_from + (v_cfg ->> 'overlap_window_days')::int;
  v_today date := private.today_for(p_user);
  v_s public.reading_sessions; v_in jsonb; v_out jsonb; v_id uuid;
begin
  for v_id in
    select id from public.reading_sessions
     where user_id = p_user and deleted_at is null and reading_date between p_from and v_to
     order by reading_date, created_at, id
  loop
    select * into v_s from public.reading_sessions where id = v_id;
    v_in := private.session_inputs(v_s, v_cfg);
    v_out := private.evaluate_session(v_in, v_cfg);
    if v_id = p_session
       or (v_s.status, v_s.plausibility, v_s.multiplier, v_s.xp_awarded, v_s.counted) is distinct from
          (v_out ->> 'status', (v_out ->> 'plausibility')::smallint, (v_out ->> 'multiplier')::numeric(3, 2),
           (v_out ->> 'xp_awarded')::int, (v_out ->> 'counted')::boolean) then
      update public.reading_sessions set
        status = v_out ->> 'status', plausibility = (v_out ->> 'plausibility')::smallint,
        multiplier = (v_out ->> 'multiplier')::numeric, xp_eligible = (v_out ->> 'xp_eligible')::int,
        xp_awarded = (v_out ->> 'xp_awarded')::int, explanation = v_out ->> 'explanation',
        counted = (v_out ->> 'counted')::boolean
      where id = v_id;
      insert into public.session_evaluations (session_id, user_id, reason, config_version, inputs, result)
      values (v_id, p_user, case when v_id = p_session then p_reason else 'recalculated' end,
              (v_cfg ->> 'version')::int, v_in, v_out);
    end if;
    perform private.reconcile_xp(p_user, 'session', v_id::text, (v_out ->> 'xp_awarded')::int,
      v_s.reading_date, v_today, 'Leitura registrada');
  end loop;
  perform private.settle_rewards(p_user, p_from, v_to);
end $$;
