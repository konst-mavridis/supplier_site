-- Track anonymous catalog search demand for Admin analytics (zero-result sourcing insights)
create table if not exists public.search_queries (
  id uuid primary key default gen_random_uuid(),
  query_text text not null,
  normalized_query text not null,
  result_count integer not null default 0 check (result_count >= 0),
  created_at timestamptz not null default now()
);

create index if not exists idx_search_queries_normalized_created
  on public.search_queries (normalized_query, created_at desc);

create index if not exists idx_search_queries_zero_results
  on public.search_queries (created_at desc)
  where result_count = 0;

alter table public.search_queries enable row level security;

-- Only admins may read search analytics
drop policy if exists "Admins can view search queries" on public.search_queries;
create policy "Admins can view search queries"
  on public.search_queries
  for select
  to authenticated
  using (public.is_admin());

-- Safe SECURITY DEFINER RPC so public catalog visitors can log anonymous search terms
create or replace function public.log_catalog_search(
  p_query text,
  p_result_count integer default 0
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_clean text;
begin
  v_clean := left(trim(coalesce(p_query, '')), 120);
  if length(v_clean) < 2 then
    return;
  end if;

  insert into public.search_queries (query_text, normalized_query, result_count)
  values (v_clean, lower(v_clean), greatest(0, coalesce(p_result_count, 0)));
end;
$$;

revoke all on function public.log_catalog_search(text, integer) from public;
grant execute on function public.log_catalog_search(text, integer) to anon, authenticated;
