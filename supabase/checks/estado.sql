-- Só leitura. Rode antes e depois das migrations e compare: os valores devem ser iguais.
--   npx supabase db query --remote --read-only -f supabase/checks/estado.sql
select json_build_object(
  'contas', (select count(*) from auth.users),
  'perfis', (select count(*) from public.profiles),
  'edicoes', (select count(*) from public.bible_editions),
  'metas', (select count(*) from public.reading_goals),
  'leituras', (select count(*) from public.reading_sessions),
  'leituras_conferencia', (select md5(coalesce(string_agg(concat_ws('|', id, user_id, page_start, page_end, minutes,
      reading_date, status, xp_awarded, counted, deleted_at, md5(notes)), ',' order by id), '')) from public.reading_sessions),
  'avaliacoes', (select count(*) from public.session_evaluations),
  'xp_lancamentos', (select count(*) from public.user_xp_transactions),
  'xp_total', (select coalesce(sum(amount), 0) from public.user_xp_transactions),
  'conquistas', (select count(*) from public.user_achievements),
  'comunidades', (select count(*) from public.communities),
  'participacoes', (select count(*) from public.community_members),
  'amizades', (select count(*) from public.friendships),
  'notificacoes', (select count(*) from public.notifications),
  'tabelas_sem_rls', (select count(*) from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity),
  'escrita_do_cliente', (select count(*) from information_schema.role_table_grants where table_schema = 'public'
      and grantee in ('anon', 'authenticated') and privilege_type <> 'SELECT')
) as estado;
