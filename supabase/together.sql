-- StudyManor: study together. Friends see who is studying right now.
--
-- Run once after schema.sql: Dashboard > SQL Editor > New query, paste the
-- whole file, Run. It is safe to run again.
--
-- While a signed-in reader has StudyManor open and is using it, the app
-- checks in once a minute (study_ping). A reader counts as studying until
-- three minutes after their last check-in, so closing the tab simply lets it
-- run out. Only accepted friends can see it, and only through
-- friends_studying(): the table itself is closed to the browser.

create table if not exists public.presence (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  -- when this stretch of studying began
  since timestamptz not null default now(),
  -- the last check-in
  seen timestamptz not null default now(),
  -- the bookcase being studied, or '' to keep it to yourself
  subject text not null default '' check (char_length(subject) <= 60)
);

alter table public.presence enable row level security;
-- no policies on purpose: nobody reads or writes the table directly

-- I'm studying (called once a minute while the app is in use).
create or replace function public.study_ping(p_subject text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then
    raise exception 'not signed in';
  end if;
  insert into public.presence as p (user_id, subject)
  values (auth.uid(), left(coalesce(trim(p_subject), ''), 60))
  on conflict (user_id) do update
    -- a break of more than three minutes starts a new stretch
    set since = case when p.seen < now() - interval '3 minutes' then now() else p.since end,
        seen = now(),
        subject = excluded.subject;
end $$;

-- I've stopped (or I don't want friends to see).
create or replace function public.study_stop() returns void
language sql security definer set search_path = public as $$
  delete from public.presence where user_id = auth.uid();
$$;

-- Which of my friends are studying right now.
drop function if exists public.friends_studying();
create or replace function public.friends_studying()
returns table (id uuid, username text, display_name text, since timestamptz, subject text)
language sql stable security definer set search_path = public as $$
  select p.user_id, r.username, r.display_name, p.since, p.subject
    from public.friendships f
    join public.presence p on p.user_id = case when f.a = auth.uid() then f.b else f.a end
    join public.profiles r on r.id = p.user_id
   where f.status = 'accepted'
     and auth.uid() in (f.a, f.b)
     and p.seen > now() - interval '3 minutes';
$$;

revoke all on table public.presence from anon, authenticated;
revoke all on function public.study_ping(text) from public, anon;
revoke all on function public.study_stop() from public, anon;
revoke all on function public.friends_studying() from public, anon;
grant execute on function public.study_ping(text) to authenticated;
grant execute on function public.study_stop() to authenticated;
grant execute on function public.friends_studying() to authenticated;
