-- Fast SQL aggregation for public catalog facets across unlimited products (no 1,000-row PostgREST cap)
create or replace function public.get_public_catalog_facets()
returns jsonb
language sql
stable
set search_path = ''
as $$
  with pub as (
    select category, brand, attributes
    from public.products
    where status = 'published'
  )
  select jsonb_build_object(
    'totalPublished', (select count(*) from pub),
    'categories', coalesce((
      select jsonb_agg(jsonb_build_object('name', category, 'count', cnt) order by cnt desc, category asc)
      from (
        select category, count(*) as cnt
        from pub
        where category is not null and btrim(category) <> ''
        group by category
      ) c
    ), '[]'::jsonb),
    'brands', coalesce((
      select jsonb_agg(jsonb_build_object('name', brand, 'count', cnt) order by cnt desc, brand asc)
      from (
        select brand, count(*) as cnt
        from pub
        where brand is not null and btrim(brand) <> ''
        group by brand
        order by cnt desc, brand asc
        limit 60
      ) b
    ), '[]'::jsonb),
    'colors', coalesce((
      select jsonb_agg(jsonb_build_object('name', val, 'count', cnt) order by cnt desc, val asc)
      from (
        select btrim(attributes->>'color') as val, count(*) as cnt
        from pub
        where attributes ? 'color' and btrim(coalesce(attributes->>'color', '')) <> ''
        group by btrim(attributes->>'color')
        order by cnt desc, val asc
        limit 30
      ) col
    ), '[]'::jsonb),
    'fits', coalesce((
      select jsonb_agg(jsonb_build_object('name', val, 'count', cnt) order by cnt desc, val asc)
      from (
        select btrim(attributes->>'fit') as val, count(*) as cnt
        from pub
        where attributes ? 'fit' and btrim(coalesce(attributes->>'fit', '')) <> ''
        group by btrim(attributes->>'fit')
        order by cnt desc, val asc
        limit 20
      ) f
    ), '[]'::jsonb),
    'materials', coalesce((
      select jsonb_agg(jsonb_build_object('name', val, 'count', cnt) order by cnt desc, val asc)
      from (
        select btrim(attributes->>'material') as val, count(*) as cnt
        from pub
        where attributes ? 'material' and btrim(coalesce(attributes->>'material', '')) <> ''
        group by btrim(attributes->>'material')
        order by cnt desc, val asc
        limit 25
      ) m
    ), '[]'::jsonb)
  );
$$;

revoke all on function public.get_public_catalog_facets() from public;
grant execute on function public.get_public_catalog_facets() to anon, authenticated;

-- Instant SQL bulk auto-categorization across ALL products (English + Chinese fashion keywords)
create or replace function public.bulk_auto_categorize_products()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_updated integer := 0;
  v_categories integer := 0;
begin
  if not public.is_admin() then
    raise exception 'Admin access required';
  end if;

  with classified as (
    select
      id,
      case
        when concat_ws(' ', title, description) ~* '(\y(tracksuit|track\s*set|sweatsuit|jogger\s*set|full\s*set)\y|套装|运动套)' then 'Tracksuits'
        when concat_ws(' ', title, description) ~* '(\y(hoodie|hooded|zip[\s-]?up|pullover|sweatshirt|crewneck)\y|卫衣|连帽|套头衫)' then 'Hoodies'
        when concat_ws(' ', title, description) ~* '(\y(jacket|coat|parka|puffer|down|windbreaker|bomber|trench|vest|gilet|fleece|anorak|blazer|overshirt|shell|nuptse|varsity)\y|夹克|外套|羽绒|棉服|大衣|风衣|冲锋衣|马甲|抓绒|皮衣|棒球服)' then 'Jackets'
        when concat_ws(' ', title, description) ~* '(\y(shorts?|swim\s*trunk|bermuda)\y|短裤|五分裤|沙滩裤)' then 'Shorts'
        when concat_ws(' ', title, description) ~* '(\y(pants?|jeans?|denim|trousers?|joggers?|sweatpants?|cargo|chinos?|leggings?)\y|长裤|牛仔裤|休闲裤|工装裤|运动裤|卫裤|裤子)' then 'Pants'
        when concat_ws(' ', title, description) ~* '(\y(sneakers?|shoes?|boots?|loafers?|slides?|sandals?|slippers?|runners?|dunk|jordan|air\s*force|yeezy|trainer|clog|foam)\y|鞋|靴|拖鞋|凉鞋|板鞋|运动鞋|跑鞋)' then 'Sneakers'
        when concat_ws(' ', title, description) ~* '(\y(sweater|knit|knitwear|cardigan|jumper|turtleneck|cashmere)\y|毛衣|针织|开衫|羊绒)' then 'Sweaters & Knitwear'
        when concat_ws(' ', title, description) ~* '(\y(polo|button[\s-]?up|flannel|oxford|dress\s*shirt|jersey|shirt)\y|衬衫|衬衣|球衣|翻领)' then 'Shirts & Polos'
        when concat_ws(' ', title, description) ~* '(\y(t[\s-]?shirt|tee|tank\s*top|singlet|top)\y|T恤|短袖|背心|打底衫)' then 'T-Shirts'
        when concat_ws(' ', title, description) ~* '(\y(bag|backpack|tote|crossbody|duffle|duffel|messenger|pouch|wallet|cardholder|clutch|satchel|luggage)\y|包|背包|斜挎|手提|钱包|卡包)' then 'Bags'
        when concat_ws(' ', title, description) ~* '(\y(cap|hat|beanie|bucket\s*hat|balaclava|trucker|fitted|snapback)\y|帽|冷帽|鸭舌帽|渔夫帽)' then 'Headwear'
        when concat_ws(' ', title, description) ~* '(\y(belt|scarf|gloves?|socks?|sunglasses|glasses|eyewear|watch|bracelet|necklace|ring|chain|keychain|earring|jewelry|underwear|boxer)\y|腰带|皮带|围巾|手套|袜|眼镜|墨镜|手表|项链|手链|戒指|内裤|饰品)' then 'Accessories'
        else null
      end as new_category
    from public.products
    where status in ('published', 'draft')
  ),
  updated as (
    update public.products p
    set category = c.new_category
    from classified c
    where p.id = c.id
      and c.new_category is not null
      and p.category is distinct from c.new_category
    returning p.category
  )
  select count(*), count(distinct category)
  into v_updated, v_categories
  from updated;

  return jsonb_build_object(
    'updated', coalesce(v_updated, 0),
    'categories', coalesce(v_categories, 0)
  );
end;
$$;

revoke all on function public.bulk_auto_categorize_products() from public;
grant execute on function public.bulk_auto_categorize_products() to authenticated;
