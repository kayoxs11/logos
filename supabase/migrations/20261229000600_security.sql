-- LOGOS 1.0 — privilégios, RLS, Storage e Realtime
-- Modelo: o cliente lê tabelas só através da RLS e escreve só através das RPCs.
-- Nenhum papel do cliente recebe INSERT, UPDATE ou DELETE em tabela alguma.

revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;
revoke execute on all functions in schema private from public, anon, authenticated;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;
alter default privileges revoke execute on functions from public;

grant usage on schema private to authenticated;
grant execute on function private.is_member(uuid, uuid), private.is_admin(uuid, uuid),
  private.can_see_profile(uuid, uuid) to authenticated;

grant execute on function public.username_available(text), public.get_reference() to anon, authenticated;
grant execute on function
  public.get_me(), public.update_profile(jsonb), public.save_edition(jsonb), public.archive_edition(uuid),
  public.save_goals(jsonb), public.register_reading(jsonb), public.update_reading(uuid, jsonb),
  public.delete_reading(uuid), public.list_readings(int, int, date), public.get_reading(uuid),
  public.get_dashboard(), public.get_calendar(date), public.get_statistics(int), public.get_achievements(),
  public.get_notifications(), public.mark_notifications_read(),
  public.create_community(jsonb), public.update_community(uuid, jsonb), public.delete_community(uuid),
  public.regenerate_invite_code(uuid), public.join_community_by_code(text), public.join_public_community(uuid),
  public.leave_community(uuid), public.remove_member(uuid, uuid), public.set_member_role(uuid, uuid, text),
  public.invite_to_community(uuid, text), public.respond_community_invitation(uuid, boolean),
  public.get_communities(), public.discover_communities(text), public.get_community_ranking(uuid, text),
  public.get_community(uuid), public.create_challenge(uuid, jsonb), public.join_challenge(uuid),
  public.delete_challenge(uuid), public.send_friend_request(text), public.respond_friend_request(uuid, boolean),
  public.remove_friend(uuid), public.get_friends(), public.get_friend_ranking(text), public.get_member_card(uuid)
to authenticated;

-- ----------------------------------------------------------------------- RLS
do $$
declare t text;
begin
  foreach t in array array['bible_translations', 'bible_books', 'profiles', 'bible_editions', 'reading_sessions',
    'session_evaluations', 'reading_goals', 'user_xp_transactions', 'achievements', 'user_achievements',
    'communities', 'community_members', 'community_invitations', 'community_challenges',
    'challenge_participants', 'friendships', 'notifications']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;
alter table private.scoring_config enable row level security;

create policy "referencia" on public.bible_translations for select to authenticated using (true);
create policy "referencia" on public.bible_books for select to authenticated using (true);
create policy "referencia" on public.achievements for select to authenticated using (true);

-- dados pessoais: só o próprio leitor. Terceiros veem totais pelas RPCs.
create policy "proprio" on public.profiles for select to authenticated using (id = (select auth.uid()));
create policy "proprio" on public.bible_editions for select to authenticated using (user_id = (select auth.uid()));
create policy "proprio" on public.reading_sessions for select to authenticated using (user_id = (select auth.uid()));
create policy "proprio" on public.session_evaluations for select to authenticated using (user_id = (select auth.uid()));
create policy "proprio" on public.reading_goals for select to authenticated using (user_id = (select auth.uid()));
create policy "proprio" on public.user_xp_transactions for select to authenticated using (user_id = (select auth.uid()));
create policy "proprio" on public.user_achievements for select to authenticated using (user_id = (select auth.uid()));
create policy "proprio" on public.notifications for select to authenticated using (user_id = (select auth.uid()));

-- comunidades: só membros (as públicas são listadas, sem código, por discover_communities)
create policy "membros" on public.communities for select to authenticated
  using (private.is_member(id, (select auth.uid())));
create policy "membros" on public.community_members for select to authenticated
  using (private.is_member(community_id, (select auth.uid())));
create policy "membros" on public.community_challenges for select to authenticated
  using (private.is_member(community_id, (select auth.uid())));
create policy "membros" on public.challenge_participants for select to authenticated
  using (exists (select 1 from public.community_challenges c where c.id = challenge_id
    and private.is_member(c.community_id, (select auth.uid()))));
create policy "envolvidos" on public.community_invitations for select to authenticated
  using ((select auth.uid()) = invitee_id or private.is_admin(community_id, (select auth.uid())));
-- quem convidou não descobre por aqui que foi recusado
create policy "envolvidos" on public.friendships for select to authenticated
  using ((select auth.uid()) = addressee_id or ((select auth.uid()) = requester_id and status <> 'declined'));

-- ------------------------------------------------------------------- Storage
-- Imagens de perfil e comunidade: leitura por URL pública com nome aleatório,
-- escrita apenas na pasta do próprio usuário.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('images', 'images', true, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;
create policy "logos_images_select" on storage.objects for select to authenticated
  using (bucket_id = 'images' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "logos_images_insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'images' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "logos_images_delete" on storage.objects for delete to authenticated
  using (bucket_id = 'images' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- ------------------------------------------------------------------ Realtime
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.notifications;
  end if;
end $$;
