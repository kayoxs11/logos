-- LOGOS 2.0 — privilégios e RLS do que é novo

revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_member(uuid, uuid), private.is_admin(uuid, uuid),
  private.can_see_profile(uuid, uuid) to authenticated;

revoke execute on function
  public.get_dashboard(), public.save_edition(jsonb), public.list_readings(int, int, date, date, date, int, text),
  public.mark_notifications_read(bigint), public.sync_notifications(), public.transfer_ownership(uuid, uuid),
  public.invite_to_community(uuid, text), public.get_community(uuid), public.search_users(text),
  public.block_user(uuid), public.unblock_user(uuid), public.get_blocked_users(), public.submit_report(jsonb)
from public, anon;
grant execute on function
  public.get_dashboard(), public.save_edition(jsonb), public.list_readings(int, int, date, date, date, int, text),
  public.mark_notifications_read(bigint), public.sync_notifications(), public.transfer_ownership(uuid, uuid),
  public.invite_to_community(uuid, text), public.get_community(uuid), public.search_users(text),
  public.block_user(uuid), public.unblock_user(uuid), public.get_blocked_users(), public.submit_report(jsonb)
to authenticated;

revoke all on public.user_blocks, public.reports, public.audit_logs from anon, authenticated;
alter table public.user_blocks enable row level security;
alter table public.reports enable row level security;
alter table public.audit_logs enable row level security;  -- sem política e sem GRANT: só o servidor
grant select on public.user_blocks, public.reports to authenticated;
create policy "proprio" on public.user_blocks for select to authenticated using (blocker_id = (select auth.uid()));
create policy "proprio" on public.reports for select to authenticated using (reporter_id = (select auth.uid()));

-- parâmetros e códigos internos da avaliação saem do alcance do cliente
revoke select on public.session_evaluations from authenticated;

-- o código de convite só chega a quem administra, pela função get_community
revoke select on public.communities from authenticated;
grant select (id, name, slug, description, image_path, visibility, weekly_goal_minutes, timezone, created_by, created_at)
  on public.communities to authenticated;
