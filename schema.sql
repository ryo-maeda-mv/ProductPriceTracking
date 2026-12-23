-- 商品価格追跡アプリ：テーブルとアクセス制限（何度実行しても大丈夫です）

-- 商品
create table if not exists public.products (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name        text not null,
  url         text,
  sites       text[] not null default '{}',
  created_at  timestamptz not null default now()
);

-- 価格の記録
create table if not exists public.prices (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null default auth.uid() references auth.users(id) on delete cascade,
  product_id   uuid not null references public.products(id) on delete cascade,
  site         text not null,
  price        integer not null check (price >= 0),
  recorded_on  date not null default current_date,
  created_at   timestamptz not null default now()
);

create index if not exists products_user_id_idx on public.products(user_id);
create index if not exists prices_user_id_idx on public.prices(user_id);
create index if not exists prices_product_id_idx on public.prices(product_id, recorded_on);

-- 本人のデータだけ読み書きできるようにする
alter table public.products enable row level security;
alter table public.prices   enable row level security;

drop policy if exists "products_own" on public.products;
create policy "products_own" on public.products
  for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "prices_own" on public.prices;
create policy "prices_own" on public.prices
  for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

grant select, insert, update, delete on public.products to authenticated;
grant select, insert, update, delete on public.prices   to authenticated;

-- ===== AIによる自動収集のための追加（2回目） =====
alter table public.prices   add column if not exists source text not null default 'manual';
alter table public.prices   add column if not exists source_url text;
alter table public.products add column if not exists last_checked_at timestamptz;
alter table public.products add column if not exists last_check_note text;

-- 毎日の価格収集（secret key）が読み書きできるようにする
grant select, insert, update, delete on public.products to service_role;
grant select, insert, update, delete on public.prices   to service_role;

-- ===== 中古価格の記録（3回目） =====
alter table public.prices add column if not exists condition text not null default 'new';
