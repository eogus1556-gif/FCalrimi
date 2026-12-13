-- Run once in Supabase SQL Editor before publishing the favorite notification button.
-- Existing favorites remain enabled. Muted favorites stay in the list.

alter table public.favorites
  add column if not exists notify_enabled boolean not null default true;

create or replace function public.fc_cancel_disabled_favorite_jobs()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.notify_enabled = false or new.removed_at is not null then
    update public.push_jobs
       set status = 'expired', last_error = 'favorite_notification_disabled'
     where user_id = new.user_id and spid = new.spid
       and status in ('pending', 'processing');
  end if;
  return new;
end;
$$;

do $trigger$
begin
  if not exists (
    select 1 from pg_trigger
     where tgname = 'fc_cancel_disabled_favorite_jobs' and not tgisinternal
  ) then
    create trigger fc_cancel_disabled_favorite_jobs
      after update of notify_enabled, removed_at on public.favorites
      for each row execute function public.fc_cancel_disabled_favorite_jobs();
  end if;
end;
$trigger$;

-- Preserve the current functions and only add the per-favorite filter.
do $patch$
declare original text; changed text;
begin
  original := pg_get_functiondef('public.fc_prepare_push_jobs(timestamptz)'::regprocedure);
  if position('f.notify_enabled' in original) = 0 then
    changed := replace(original,
      'f.user_id = s.user_id and f.removed_at is null',
      'f.user_id = s.user_id and f.removed_at is null and f.notify_enabled = true');
    if changed = original then raise exception 'prepare function marker missing'; end if;
    execute changed;
  end if;

  original := pg_get_functiondef('public.fc_claim_push_jobs(integer)'::regprocedure);
  if position('f.notify_enabled' in original) = 0 then
    changed := replace(original,
      'join public.push_subs s on s.id=j.push_sub_id and s.enabled=true',
      'join public.push_subs s on s.id=j.push_sub_id and s.enabled=true' || ' ' ||
      'join public.favorites f on f.user_id=j.user_id and f.spid=j.spid and f.removed_at is null and f.notify_enabled=true');
    changed := replace(changed,
      'join public.push_subs s on s.id=m.push_sub_id and s.enabled=true',
      'join public.push_subs s on s.id=m.push_sub_id and s.enabled=true' || ' ' ||
      'join public.favorites f on f.user_id=m.user_id and f.spid=m.spid and f.removed_at is null and f.notify_enabled=true');
    if changed = original or position('f.user_id=m.user_id' in changed) = 0 then
      raise exception 'claim function marker missing';
    end if;
    execute changed;
  end if;
end;
$patch$;

update public.push_jobs j
   set status = 'expired', last_error = 'favorite_notification_disabled'
 where j.status in ('pending', 'processing')
   and exists (
     select 1 from public.favorites f
      where f.user_id = j.user_id and f.spid = j.spid
        and (f.removed_at is not null or f.notify_enabled = false)
   );
