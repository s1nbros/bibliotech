-- Bibliotech: accounts, library cards, daily streaks, the gift shop and friends.
--
-- Run this once in your Supabase project: Dashboard > SQL Editor > New query,
-- paste the whole file, Run. It is safe to run again: it replaces the
-- functions and leaves existing data alone.
--
-- Every change goes through the security-definer functions at the bottom, so
-- nobody can award themselves XP or streak days from the browser: the tables
-- are read-only to clients (row level security), the functions do the writing.

-- ------------------------------------------------------------------
-- Tables
-- ------------------------------------------------------------------

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text not null unique check (username ~ '^[a-z0-9_]{3,20}$'),
  display_name text not null default '' check (char_length(display_name) <= 40),
  -- the number printed on the library card; also the friend code
  card_no text not null unique,
  -- lifetime XP (sets the level) and XP spent in the gift shop
  xp integer not null default 0 check (xp >= 0),
  spent integer not null default 0 check (spent >= 0),
  streak integer not null default 0,
  best_streak integer not null default 0,
  last_visit date,
  created_at timestamptz not null default now()
);

create table if not exists public.visits (
  user_id uuid not null references public.profiles (id) on delete cascade,
  day date not null,
  xp integer not null,
  scanned_at timestamptz not null default now(),
  primary key (user_id, day)
);

create table if not exists public.gifts (
  user_id uuid not null references public.profiles (id) on delete cascade,
  gift text not null,
  bought_at timestamptz not null default now(),
  primary key (user_id, gift)
);

-- one row per pair of readers, stored with the smaller id first
create table if not exists public.friendships (
  a uuid not null references public.profiles (id) on delete cascade,
  b uuid not null references public.profiles (id) on delete cascade,
  requested_by uuid not null references public.profiles (id) on delete cascade,
  status text not null check (status in ('pending', 'accepted')),
  created_at timestamptz not null default now(),
  primary key (a, b),
  check (a < b)
);

-- ------------------------------------------------------------------
-- Row level security: clients may read, only the functions write
-- ------------------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.visits enable row level security;
alter table public.gifts enable row level security;
alter table public.friendships enable row level security;

drop policy if exists "profiles are visible to readers" on public.profiles;
create policy "profiles are visible to readers" on public.profiles
  for select to authenticated using (true);

drop policy if exists "own visits" on public.visits;
create policy "own visits" on public.visits
  for select to authenticated using (user_id = auth.uid());

drop policy if exists "own gifts" on public.gifts;
create policy "own gifts" on public.gifts
  for select to authenticated using (user_id = auth.uid());

drop policy if exists "own friendships" on public.friendships;
create policy "own friendships" on public.friendships
  for select to authenticated using (auth.uid() in (a, b));

-- ------------------------------------------------------------------
-- A profile and a library card for every new account
-- ------------------------------------------------------------------

create or replace function public.new_card_no() returns text
language plpgsql as $$
declare
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  out text;
begin
  loop
    out := 'BT';
    for g in 1..2 loop
      out := out || '-';
      for i in 1..4 loop
        out := out || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1);
      end loop;
    end loop;
    exit when not exists (select 1 from public.profiles where card_no = out);
  end loop;
  return out;
end $$;

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  -- email sign-ups choose a username; Google sign-ups get one from their email address
  wanted text := lower(regexp_replace(coalesce(
    nullif(new.raw_user_meta_data ->> 'username', ''),
    split_part(coalesce(new.email, ''), '@', 1)
  ), '[^a-zA-Z0-9_]', '', 'g'));
  name text := left(coalesce(
    nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''),
    nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
    nullif(trim(new.raw_user_meta_data ->> 'name'), ''),
    wanted
  ), 40);
  candidate text;
begin
  if char_length(wanted) < 3 then
    wanted := 'reader';
  end if;
  wanted := left(wanted, 16);
  candidate := wanted;
  -- the sign-up form checks the name is free; if someone took it in the meantime, add digits
  while exists (select 1 from public.profiles where username = candidate) loop
    candidate := wanted || floor(random() * 9000 + 1000)::int;
  end loop;
  insert into public.profiles (id, username, display_name, card_no)
  values (new.id, candidate, coalesce(nullif(name, ''), candidate), public.new_card_no());
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ------------------------------------------------------------------
-- Functions the app calls
-- ------------------------------------------------------------------

-- Is this username still free? (asked by the sign-up form, before there is an account)
create or replace function public.username_available(p_username text) returns boolean
language sql stable security definer set search_path = public as $$
  select not exists (select 1 from public.profiles where username = lower(p_username));
$$;

create or replace function public.set_display_name(p_name text) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.profiles set display_name = left(trim(p_name), 40) where id = auth.uid();
end $$;

-- What a gift costs; null if there is no such gift. Keep in step with src/account/gifts.ts.
create or replace function public.gift_cost(p_gift text) returns integer
language sql immutable as $$
  select case p_gift
    when 'cat' then 120
    when 'candles' then 200
    when 'gold' then 300
    when 'night' then 400
    when 'cases' then 500
  end;
$$;

-- XP for checking in on the n-th day of a streak.
create or replace function public.visit_xp(p_streak integer, p_first boolean) returns integer
language sql immutable as $$
  select 10 + least(p_streak - 1, 6) * 5
    + case when p_streak % 7 = 0 then 50 else 0 end
    + case when p_first then 40 else 0 end;
$$;

-- Scan the library card at the door: once a day. p_today is the reader's own
-- calendar date, which may be a day either side of the server's.
create or replace function public.scan_ticket(p_today date) returns json
language plpgsql security definer set search_path = public as $$
declare
  me public.profiles;
  next_streak integer;
  gained integer;
begin
  if auth.uid() is null then
    raise exception 'not signed in';
  end if;
  if p_today < current_date - 1 or p_today > current_date + 1 then
    raise exception 'the date on your device is off';
  end if;
  select * into me from public.profiles where id = auth.uid() for update;
  if me.last_visit is not null and me.last_visit >= p_today then
    return json_build_object('already', true, 'gained', 0, 'streak', me.streak);
  end if;
  next_streak := case when me.last_visit = p_today - 1 then me.streak + 1 else 1 end;
  gained := public.visit_xp(next_streak, me.last_visit is null);
  update public.profiles
     set streak = next_streak,
         best_streak = greatest(best_streak, next_streak),
         last_visit = p_today,
         xp = xp + gained
   where id = me.id;
  insert into public.visits (user_id, day, xp) values (me.id, p_today, gained);
  return json_build_object('already', false, 'gained', gained, 'streak', next_streak);
end $$;

-- Spend XP in the gift shop.
create or replace function public.buy_gift(p_gift text) returns void
language plpgsql security definer set search_path = public as $$
declare
  cost integer := public.gift_cost(p_gift);
  me public.profiles;
begin
  if auth.uid() is null then
    raise exception 'not signed in';
  end if;
  if cost is null then
    raise exception 'there is no such gift';
  end if;
  select * into me from public.profiles where id = auth.uid() for update;
  if exists (select 1 from public.gifts where user_id = me.id and gift = p_gift) then
    raise exception 'you already have this gift';
  end if;
  if me.xp - me.spent < cost then
    raise exception 'not enough XP yet';
  end if;
  update public.profiles set spent = spent + cost where id = me.id;
  insert into public.gifts (user_id, gift) values (me.id, p_gift);
end $$;

-- Friends, friend requests either way, with their streaks.
create or replace function public.my_friends()
returns table (
  id uuid,
  username text,
  display_name text,
  card_no text,
  xp integer,
  streak integer,
  best_streak integer,
  last_visit date,
  status text
)
language sql stable security definer set search_path = public as $$
  select p.id, p.username, p.display_name, p.card_no, p.xp,
         -- a streak only counts while it is unbroken
         case when p.last_visit >= current_date - 1 then p.streak else 0 end,
         p.best_streak, p.last_visit,
         case
           when f.status = 'accepted' then 'friend'
           when f.requested_by = auth.uid() then 'outgoing'
           else 'incoming'
         end
    from public.friendships f
    join public.profiles p on p.id = case when f.a = auth.uid() then f.b else f.a end
   where auth.uid() in (f.a, f.b);
$$;

-- Ask someone to be friends, by username or library card number. If they had
-- already asked you, you are friends at once. Returns 'sent' or 'friends'.
create or replace function public.request_friend(p_handle text) returns text
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  other uuid;
  lo uuid;
  hi uuid;
  existing public.friendships;
  handle text := trim(p_handle);
begin
  if me is null then
    raise exception 'not signed in';
  end if;
  select id into other from public.profiles
   where username = lower(ltrim(handle, '@')) or card_no = upper(handle)
   limit 1;
  if other is null then
    raise exception 'no reader with that name or card number';
  end if;
  if other = me then
    raise exception 'that is your own card';
  end if;
  lo := least(me, other);
  hi := greatest(me, other);
  select * into existing from public.friendships where a = lo and b = hi;
  if found then
    if existing.status = 'accepted' then
      return 'friends';
    end if;
    if existing.requested_by = other then
      update public.friendships set status = 'accepted' where a = lo and b = hi;
      return 'friends';
    end if;
    return 'sent';
  end if;
  insert into public.friendships (a, b, requested_by, status) values (lo, hi, me, 'pending');
  return 'sent';
end $$;

create or replace function public.respond_friend(p_other uuid, p_accept boolean) returns void
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
begin
  if p_accept then
    update public.friendships set status = 'accepted'
     where a = least(me, p_other) and b = greatest(me, p_other) and requested_by = p_other;
  else
    delete from public.friendships
     where a = least(me, p_other) and b = greatest(me, p_other) and status = 'pending';
  end if;
end $$;

create or replace function public.remove_friend(p_other uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from public.friendships
   where a = least(auth.uid(), p_other) and b = greatest(auth.uid(), p_other);
end $$;

-- ------------------------------------------------------------------
-- Who may call what
-- ------------------------------------------------------------------

revoke all on function public.new_card_no() from public, anon, authenticated;
revoke all on function public.handle_new_user() from public, anon, authenticated;
revoke all on function public.set_display_name(text) from public, anon;
revoke all on function public.scan_ticket(date) from public, anon;
revoke all on function public.buy_gift(text) from public, anon;
revoke all on function public.my_friends() from public, anon;
revoke all on function public.request_friend(text) from public, anon;
revoke all on function public.respond_friend(uuid, boolean) from public, anon;
revoke all on function public.remove_friend(uuid) from public, anon;

grant execute on function public.username_available(text) to anon, authenticated;
grant execute on function public.set_display_name(text) to authenticated;
grant execute on function public.scan_ticket(date) to authenticated;
grant execute on function public.buy_gift(text) to authenticated;
grant execute on function public.my_friends() to authenticated;
grant execute on function public.request_friend(text) to authenticated;
grant execute on function public.respond_friend(uuid, boolean) to authenticated;
grant execute on function public.remove_friend(uuid) to authenticated;
