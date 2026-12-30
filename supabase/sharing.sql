-- Run once after schema.sql. The path is sender/recipient/random-id.kind.
-- A former friend cannot regain old copies by adding the sender again.
begin;
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('library-shares','library-shares',false,52428800,array['application/octet-stream']);

create function public.share_friend(path text, sent timestamptz) returns boolean
language sql stable security invoker set search_path = '' as $$
  select exists (select 1 from public.friendships f
    where f.status = 'accepted' and f.created_at <= sent and auth.uid() in (f.a,f.b)
    and ((split_part(path,'/',1) = f.a::text and split_part(path,'/',2) = f.b::text)
      or (split_part(path,'/',1) = f.b::text and split_part(path,'/',2) = f.a::text)))
$$;
revoke execute on function public.share_friend(text,timestamptz) from public, anon;
grant execute on function public.share_friend(text,timestamptz) to authenticated;

create policy "Send library copies" on storage.objects for insert to authenticated
with check (bucket_id = 'library-shares' and split_part(name,'/',1) = auth.uid()::text
  and name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}[.](book|shelf|library)$'
  and public.share_friend(name,now()));
create policy "Read library copies" on storage.objects for select to authenticated
using (bucket_id = 'library-shares' and (split_part(name,'/',1) = auth.uid()::text
  or (split_part(name,'/',2) = auth.uid()::text and public.share_friend(name,created_at))));
create policy "Withdraw or dismiss library copies" on storage.objects for delete to authenticated
using (bucket_id = 'library-shares' and auth.uid()::text in (split_part(name,'/',1),split_part(name,'/',2)));

create function public.my_library_shares() returns table(path text, title text, sent timestamptz, bytes bigint)
language sql stable security invoker set search_path = '' as $$
  select o.name, left(o.user_metadata->>'title',160), o.created_at, (o.metadata->>'size')::bigint
  from storage.objects o where o.bucket_id = 'library-shares'
    and auth.uid()::text in (split_part(o.name,'/',1),split_part(o.name,'/',2))
  order by o.created_at desc
$$;
revoke execute on function public.my_library_shares() from public, anon;
grant execute on function public.my_library_shares() to authenticated;
commit;
