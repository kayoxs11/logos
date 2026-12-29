-- LOGOS 2.0 — motor de validação, metas combinadas e desafios em grupo

-- a versão 1 continua registrada: avaliações antigas seguem reproduzíveis
update private.scoring_config set active = false where active;
insert into private.scoring_config (version, active, note, params)
select 2, true, 'Proteção para novos leitores e hábito de duração e frequência', params || '{
  "cold_start_sessions": 5,
  "cold_start_tolerance": 0.3,
  "habit_min_sessions": 5,
  "duration_sigma_floor": 0.5,
  "duration_tolerance_z": 3,
  "duration_factor": 0.85,
  "frequent_sessions": 8,
  "frequency_factor": 0.9
}' from private.scoring_config where version = 1;

create or replace function private.evaluate_session(
  p_in jsonb, p_cfg jsonb, p_external_factor numeric default 1
) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare
  v_pages int := (p_in ->> 'pages')::int;
  v_minutes int := (p_in ->> 'minutes')::int;
  v_effective int := (p_in ->> 'effective_pages')::int;
  v_timely boolean := (p_in ->> 'timely')::boolean;
  v_n int := coalesce((p_in ->> 'history_count')::int, 0);
  v_hist_mean float8 := coalesce((p_in ->> 'history_mean')::float8, 0);
  v_hist_ss float8 := coalesce((p_in ->> 'history_ss')::float8, 0);
  v_habit_n int := coalesce((p_in ->> 'habit_count')::int, 0);
  v_reviews int := coalesce((p_in ->> 'recent_reviews')::int, 0);
  v_ceiling int := (p_in ->> 'xp_ceiling')::int;
  v_k float8 := (p_cfg ->> 'prior_weight')::float8;
  v_mu0 float8 := ln((p_cfg ->> 'prior_minutes_per_page')::float8);
  v_s0 float8 := (p_cfg ->> 'prior_sigma')::float8;
  v_cold int := (p_cfg ->> 'cold_start_sessions')::int;
  v_pace float8; v_mu float8; v_sigma float8; v_z float8; v_excess float8; v_duration_z float8 := 0;
  v_score float8; v_int int; v_mult numeric(3, 2); v_status text; v_why text;
  v_repeat float8 := 1; v_eligible int; v_xp int; v_room int; v_reasons text[] := '{}';
begin
  if v_pages is null or v_pages < 1 or v_minutes is null or v_minutes < 1 then
    raise exception 'invalid_evaluation_input';
  end if;

  -- 1. ritmo esperado: referência configurável que cede lugar ao histórico do leitor
  v_pace := v_minutes::float8 / v_pages;
  v_mu := (v_k * v_mu0 + v_n * v_hist_mean) / (v_k + v_n);
  v_mu := least(greatest(v_mu, ln((p_cfg ->> 'baseline_min_pace')::float8)),
                ln((p_cfg ->> 'baseline_max_pace')::float8));
  v_sigma := sqrt((v_k * v_s0 ^ 2 + v_hist_ss) / (v_k + v_n));
  v_sigma := least(greatest(v_sigma, (p_cfg ->> 'sigma_floor')::float8), (p_cfg ->> 'sigma_ceiling')::float8);

  -- 2. desvio. Sem observações suficientes, a tolerância é maior e diminui aos poucos
  v_z := (ln(v_pace) - v_mu) / v_sigma;
  v_excess := greatest(
    abs(v_z) * case when v_z > 0 then (p_cfg ->> 'slow_side_weight')::float8 else 1 end
    - (p_cfg ->> 'tolerance_z')::float8
    - (p_cfg ->> 'cold_start_tolerance')::float8 * greatest(1 - v_n::float8 / v_cold, 0), 0);
  v_score := 100 * exp(-(v_excess ^ 2) / 2);
  if v_n < v_cold then v_reasons := v_reasons || 'BASELINE_BUILDING'::text; end if;
  if v_excess > 0 then
    v_reasons := v_reasons || case when v_z < 0 then 'PACE_FASTER_THAN_EXPECTED' else 'PACE_SLOWER_THAN_EXPECTED' end::text;
  end if;
  if v_pace < (p_cfg ->> 'extreme_pace')::float8 then
    v_score := v_score * (v_pace / (p_cfg ->> 'extreme_pace')::float8) ^ 3;
    v_reasons := v_reasons || 'PACE_EXTREME'::text;
  end if;

  -- 3. hábito: duração e frequência fora do comum são sinais fracos. Sozinhos,
  --    não tiram uma sessão da faixa de pontuação integral
  if v_habit_n >= (p_cfg ->> 'habit_min_sessions')::int then
    v_duration_z := (ln(v_minutes) - (p_in ->> 'habit_mean')::float8)
      / greatest(sqrt((p_in ->> 'habit_ss')::float8 / v_habit_n), (p_cfg ->> 'duration_sigma_floor')::float8);
    if v_duration_z > (p_cfg ->> 'duration_tolerance_z')::float8 then
      v_score := v_score * (p_cfg ->> 'duration_factor')::float8;
      v_reasons := v_reasons || 'DURATION_UNUSUAL'::text;
    end if;
  end if;
  if coalesce((p_in ->> 'same_day_sessions')::int, 0) >= (p_cfg ->> 'frequent_sessions')::int then
    v_score := v_score * (p_cfg ->> 'frequency_factor')::float8;
    v_reasons := v_reasons || 'SESSIONS_FREQUENT'::text;
  end if;

  -- 4. reincidência: só pesa quando a própria sessão já está fora do padrão
  if v_excess > 0 and v_reviews >= (p_cfg ->> 'repeat_threshold')::int then
    v_repeat := greatest(
      (p_cfg ->> 'repeat_factor')::float8 ^ (v_reviews - (p_cfg ->> 'repeat_threshold')::int + 1),
      (p_cfg ->> 'repeat_floor')::float8);
    v_score := v_score * v_repeat;
    v_reasons := v_reasons || 'REPEATED_REVIEWS'::text;
  end if;
  v_score := v_score * least(greatest(coalesce(p_external_factor, 1), 0), 1);
  if coalesce(p_external_factor, 1) < 1 then v_reasons := v_reasons || 'EXTERNAL_SIGNAL'::text; end if;
  v_int := round(v_score)::int;

  -- 5. faixa e multiplicador
  if v_int >= (p_cfg ->> 'full_score')::int then
    v_status := 'validated'; v_mult := 1; v_why := 'Leitura validada!';
    v_reasons := v_reasons || 'CONSISTENT'::text;
  elsif v_int >= (p_cfg ->> 'partial_score')::int then
    v_status := 'partial'; v_mult := round((v_int::numeric / (p_cfg ->> 'full_score')::int), 2);
    v_why := 'Sua sessão recebeu pontuação parcial após a análise dos dados.';
  else
    v_status := 'review';
    v_mult := case when v_int < (p_cfg ->> 'zero_score')::int then 0
                   else round((v_int::numeric / (p_cfg ->> 'full_score')::int), 2) end;
    v_why := 'Não foi possível validar esta sessão. Confira as informações: se houver engano, você pode corrigir o registro.';
  end if;

  -- 6. XP: base única por dia + páginas ainda não contadas, com teto diário
  v_eligible := v_effective * (p_cfg ->> 'xp_per_page')::int
    + case when (p_in ->> 'first_of_day')::boolean and v_minutes >= (p_cfg ->> 'min_active_minutes')::int
           then (p_cfg ->> 'xp_base')::int else 0 end;
  if not v_timely then
    v_eligible := 0; v_reasons := v_reasons || 'LATE_RECORD'::text;
    if v_status <> 'review' then
      v_status := 'history';
      v_why := 'Leitura antiga adicionada ao seu histórico. Registros feitos mais de '
        || (p_cfg ->> 'timely_days') || ' dias depois não geram XP nem sequência.';
    end if;
  end if;
  v_xp := floor(v_eligible * v_mult)::int;
  v_room := greatest((p_cfg ->> 'xp_daily_cap')::int - (p_in ->> 'day_xp_before')::int, 0);
  if v_xp > v_room then
    v_xp := v_room; v_reasons := v_reasons || 'DAILY_CAP'::text;
  end if;
  if v_ceiling is not null and v_xp > v_ceiling then
    v_xp := v_ceiling; v_reasons := v_reasons || 'EDIT_CEILING'::text;
  end if;
  if v_status = 'validated' and v_xp > 0 then v_why := v_why || ' Seus pontos foram adicionados.'; end if;
  if 'DAILY_CAP' = any (v_reasons) then v_why := v_why || ' Você atingiu o limite de XP por leitura deste dia.'; end if;
  if 'EDIT_CEILING' = any (v_reasons) then
    v_why := v_why || ' Como o registro foi corrigido várias vezes ou depois do prazo, o XP não aumenta.';
  end if;
  if v_effective < v_pages then
    v_reasons := v_reasons || 'PAGES_ALREADY_COUNTED'::text;
    if v_timely then
      v_why := v_why || ' ' || (v_pages - v_effective)
        || case when v_pages - v_effective = 1 then ' página já registrada há pouco não somou XP de novo.'
                else ' páginas já registradas há pouco não somaram XP de novo.' end;
    end if;
  end if;

  return jsonb_build_object(
    'status', v_status, 'plausibility', v_int, 'multiplier', v_mult,
    'xp_eligible', v_eligible, 'xp_awarded', v_xp, 'explanation', v_why, 'reason_codes', to_jsonb(v_reasons),
    'counted', v_timely and v_status in ('validated', 'partial'),
    'analysis', jsonb_build_object(
      'minutes_per_page', round(v_pace::numeric, 3), 'pages_per_minute', round((1 / v_pace)::numeric, 3),
      'expected_minutes_per_page', round(exp(v_mu)::numeric, 3), 'sigma', round(v_sigma::numeric, 4),
      'z', round(v_z::numeric, 4), 'duration_z', round(v_duration_z::numeric, 4),
      'repeat_factor', round(v_repeat::numeric, 3), 'external_factor', p_external_factor));
end $$;

-- acrescenta às entradas da 1.0 o hábito de duração e a frequência do dia
alter function private.session_inputs(public.reading_sessions, jsonb) rename to pace_inputs;
create function private.session_inputs(p_session public.reading_sessions, p_cfg jsonb) returns jsonb
language sql stable set search_path = '' as $$
  with prior as (
    select s.minutes, s.reading_date, s.created_at, s.status from public.reading_sessions s
     where s.user_id = p_session.user_id and s.deleted_at is null
       and (s.reading_date, s.created_at, s.id) < (p_session.reading_date, p_session.created_at, p_session.id)
  ), habit as (
    select ln(minutes) as x from prior where status in ('validated', 'partial')
     order by reading_date desc, created_at desc limit (p_cfg ->> 'history_limit')::int)
  select private.pace_inputs(p_session, p_cfg) || jsonb_build_object(
    'habit_count', (select count(*) from habit),
    'habit_mean', (select round(avg(x)::numeric, 6) from habit),
    'habit_ss', (select round((coalesce(var_pop(x), 0) * count(*))::numeric, 6) from habit),
    'same_day_sessions', (select count(*) from prior where reading_date = p_session.reading_date))
$$;

-- livro-razão com referência de idempotência
create or replace function private.reconcile_xp(
  p_user uuid, p_kind text, p_key text, p_expected int, p_date date, p_today date, p_reason text
) returns int
language plpgsql set search_path = '' as $$
declare v_date date; v_row record; v_total int := 0; v_delta int;
begin
  v_date := coalesce(p_date,
    (select reference_date from public.user_xp_transactions
      where user_id = p_user and kind = p_kind and source_key = p_key
      group by reference_date having sum(amount) <> 0 order by reference_date limit 1),
    p_today);
  for v_row in
    select d.reference_date, coalesce(x.total, 0) as total, coalesce(x.entries, 0) as entries,
           exists (select 1 from public.user_xp_transactions
             where user_id = p_user and kind = p_kind and source_key = p_key) as seen
      from (select v_date as reference_date union
            select reference_date from public.user_xp_transactions
             where user_id = p_user and kind = p_kind and source_key = p_key) d
      left join lateral (select sum(amount)::int as total, count(*)::int as entries
        from public.user_xp_transactions t where t.user_id = p_user and t.kind = p_kind
         and t.source_key = p_key and t.reference_date = d.reference_date) x on true
     order by d.reference_date
  loop
    v_delta := case when v_row.reference_date = v_date then p_expected else 0 end - v_row.total;
    continue when v_delta = 0;
    insert into public.user_xp_transactions
      (user_id, kind, source_key, amount, reference_date, reason, idempotency_key)
    values (p_user, p_kind, p_key, v_delta, v_row.reference_date,
      case when v_row.seen then 'Ajuste: ' else '' end || p_reason,
      p_kind || ':' || p_key || ':' || v_row.reference_date || ':' || v_row.entries + 1);
    v_total := v_total + v_delta;
  end loop;
  return v_total;
end $$;

-- funções da 1.0 que não fixavam o search_path (avisos do Supabase)
alter function private.fail(text, text) set search_path = '';
alter function private.uid() set search_path = '';
alter function private.level_for(int, int) set search_path = '';
alter function private.week_start(date) set search_path = '';

-- --------------------------------------------------------------------- metas
create function private.goal_met(p_goal public.reading_goals, p_minutes int, p_pages int) returns boolean
language sql immutable set search_path = '' as $$
  select case p_goal.metric when 'pages' then p_pages >= p_goal.target
    when 'both' then p_minutes >= p_goal.target and p_pages >= p_goal.target_pages
    else p_minutes >= p_goal.target end
$$;
create or replace function private.goal_days(p_user uuid, p_from date default '-infinity', p_to date default 'infinity')
returns table (day date)
language sql stable set search_path = '' as $$
  select a.day from private.active_days(p_user) a
   where a.day between p_from and p_to
     and private.goal_met(private.goal_on(p_user, 'daily', a.day), a.minutes, a.pages)
$$;
create or replace function private.goal_progress(p_uid uuid, p_period text, p_from date, p_to date, p_as_of date) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('metric', g.metric, 'target', g.target,
      'value', case g.metric when 'pages' then t.pages else t.minutes end)
    || case when g.metric = 'both' then jsonb_build_object('target_pages', g.target_pages, 'value_pages', t.pages) else '{}' end
  from (select (private.goal_on(p_uid, p_period, p_as_of)).*) g
  cross join lateral (select coalesce(sum(s.minutes), 0)::int as minutes, coalesce(sum(s.pages), 0)::int as pages
    from public.reading_sessions s
    where s.user_id = p_uid and s.deleted_at is null and s.counted and s.reading_date between p_from and p_to) t
  where g.target is not null
$$;

-- -------------------------------------------------------------- notificações
drop function private.notify(uuid, text, text, text, text);
create function private.notify(p_user uuid, p_type text, p_title text, p_body text, p_link text,
  p_entity_type text default null, p_entity_id text default null, p_dedupe text default null) returns void
language sql set search_path = '' as $$
  insert into public.notifications (user_id, type, title, body, link, entity_type, entity_id, dedupe_key)
  values (p_user, p_type, p_title, p_body, p_link, p_entity_type, p_entity_id, p_dedupe)
  on conflict (user_id, dedupe_key) where dedupe_key is not null do nothing
$$;

-- ------------------------------------------------------------------ desafios
create function private.challenge_value(p_c public.community_challenges, p_uid uuid) returns int
language plpgsql stable set search_path = '' as $$
declare v int;
begin
  if p_c.kind = 'reading_days' then
    select count(*) into v from public.challenge_participants cp
      cross join lateral private.active_days(p_uid) a
     where cp.challenge_id = p_c.id and cp.user_id = p_uid
       and a.day between greatest(p_c.starts_on, cp.joined_on) and p_c.ends_on;
  elsif p_c.kind = 'group_streak' then
    -- maior sequência de dias em que ao menos metade dos participantes leu
    with read_days as (
      select a.day, count(*) as readers from public.challenge_participants cp
        cross join lateral private.active_days(cp.user_id) a
       where cp.challenge_id = p_c.id and a.day between greatest(p_c.starts_on, cp.joined_on) and p_c.ends_on
       group by a.day
    ), good as (
      select day - (row_number() over (order by day))::int as island from read_days
       where readers * 2 >= (select count(*) from public.challenge_participants
         where challenge_id = p_c.id and joined_on <= read_days.day)
    )
    select coalesce(max(n), 0) into v from (select count(*) as n from good group by island) q;
  else
    select coalesce(sum(case p_c.kind when 'collective_pages' then s.pages else s.minutes end), 0) into v
      from public.challenge_participants cp join public.reading_sessions s on s.user_id = cp.user_id
     where cp.challenge_id = p_c.id and s.deleted_at is null and s.counted
       and s.reading_date between greatest(p_c.starts_on, cp.joined_on) and p_c.ends_on;
  end if;
  return v;
end $$;

create or replace function private.challenge_json(p_c public.community_challenges, p_uid uuid, p_today date) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('id', p_c.id, 'title', p_c.title, 'description', p_c.description, 'kind', p_c.kind,
    'target', p_c.target, 'starts_on', p_c.starts_on, 'ends_on', p_c.ends_on, 'completed_on', p_c.completed_on,
    'state', case when p_today < p_c.starts_on then 'upcoming' when p_today > p_c.ends_on then 'ended' else 'active' end,
    'participants', (select count(*) from public.challenge_participants where challenge_id = p_c.id),
    'completed', (select count(*) from public.challenge_participants
       where challenge_id = p_c.id and completed_on is not null),
    'joined', exists (select 1 from public.challenge_participants where challenge_id = p_c.id and user_id = p_uid),
    'value', private.challenge_value(p_c, p_uid))
$$;

-- às recompensas individuais da 1.0 soma-se a conclusão dos desafios do grupo
alter function private.settle_rewards(uuid, date, date) rename to settle_personal_rewards;
create function private.settle_rewards(p_user uuid, p_from date, p_to date) returns void
language plpgsql set search_path = '' as $$
declare v_c public.community_challenges; v_done boolean;
begin
  perform private.settle_personal_rewards(p_user, p_from, p_to);

  perform private.notify(p_user, 'challenge_completed', 'Desafio concluído: ' || c.title,
      'Você completou ' || c.target || ' dias de leitura.', '#/comunidades/' || c.community_id,
      'challenge', c.id::text, 'challenge-done:' || c.id)
    from public.challenge_participants p join public.community_challenges c on c.id = p.challenge_id
   where p.user_id = p_user and p.completed_on is not null and c.kind = 'reading_days';

  for v_c in
    select c.* from public.community_challenges c join public.challenge_participants p on p.challenge_id = c.id
     where p.user_id = p_user and c.kind <> 'reading_days'
       and c.starts_on <= p_to and c.ends_on >= p_from
     order by c.id for update of c
  loop
    v_done := private.challenge_value(v_c, p_user) >= v_c.target;
    if v_done and v_c.completed_on is null then
      update public.community_challenges set completed_on = private.community_today(v_c.community_id) where id = v_c.id;
      perform private.notify(p.user_id, 'challenge_completed', 'Desafio concluído: ' || v_c.title,
          'O grupo alcançou o alvo.', '#/comunidades/' || v_c.community_id,
          'challenge', v_c.id::text, 'challenge-done:' || v_c.id)
        from public.challenge_participants p where p.challenge_id = v_c.id;
    elsif not v_done and v_c.completed_on is not null then
      update public.community_challenges set completed_on = null where id = v_c.id;
    end if;
  end loop;
end $$;

-- ----------------------------------------------------------------- auditoria
create function private.audit(p_action text, p_type text, p_id text, p_details jsonb default '{}') returns void
language sql set search_path = '' as $$
  insert into public.audit_logs (actor_id, action, entity_type, entity_id, details)
  values (auth.uid(), p_action, p_type, p_id, p_details)
$$;

-- Trigger, e não chamada na função: registra qualquer alteração de dados de
-- pontuação, venha de onde vier. Anotações pessoais nunca entram no registro.
create function private.audit_reading() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.audit(case when new.deleted_at is not null then 'reading.deleted' else 'reading.edited' end,
    'reading_session', new.id::text, jsonb_build_object(
      'before', jsonb_build_object('pages', array[old.page_start, old.page_end], 'minutes', old.minutes,
        'date', old.reading_date, 'edition', old.edition_id, 'xp', old.xp_awarded),
      'after', jsonb_build_object('pages', array[new.page_start, new.page_end], 'minutes', new.minutes,
        'date', new.reading_date, 'edition', new.edition_id)));
  return null;
end $$;
create trigger audit_reading_changes after update on public.reading_sessions for each row
  when ((old.page_start, old.page_end, old.minutes, old.reading_date, old.edition_id, old.deleted_at)
    is distinct from (new.page_start, new.page_end, new.minutes, new.reading_date, new.edition_id, new.deleted_at))
  execute function private.audit_reading();
