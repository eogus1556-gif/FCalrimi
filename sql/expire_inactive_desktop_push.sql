-- Disable PC push subscriptions after 30 days without opening FC알리미.
-- Mobile subscriptions and favorites remain unchanged.
-- Run once in Supabase SQL Editor; rerunning keeps the same named Cron job.

begin;

create or replace function public.fc_expire_inactive_desktop_push_subs()
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  disabled_count bigint;
begin
  update public.push_subs
     set enabled = false
   where platform = 'desktop'
     and enabled = true
     and last_seen < now() - interval '30 days';

  get diagnostics disabled_count = row_count;
  return disabled_count;
end;
$$;

revoke all on function public.fc_expire_inactive_desktop_push_subs()
  from public, anon, authenticated;

-- Supabase Cron uses UTC. 00:05 UTC is 09:05 in Korea.
select cron.schedule(
  'fc-expire-inactive-desktop-push-30d',
  '5 0 * * *',
  'select public.fc_expire_inactive_desktop_push_subs();'
) as cron_job_id;

-- Apply the rule to already inactive PCs immediately.
select public.fc_expire_inactive_desktop_push_subs() as disabled_now;

commit;

-- Verification: stale_desktop_still_enabled should be zero.
select
  count(*) filter (
    where enabled = true and platform = 'desktop'
      and last_seen < now() - interval '30 days'
  ) as stale_desktop_still_enabled,
  count(*) filter (where enabled = true and platform = 'desktop') as desktop_enabled,
  count(*) filter (where enabled = false and platform = 'desktop') as desktop_disabled
from public.push_subs;

select jobid, jobname, schedule, active
from cron.job
where jobname = 'fc-expire-inactive-desktop-push-30d';
