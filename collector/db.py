#!/usr/bin/env python3
"""価格収集用の Supabase 読み書きヘルパー（スケジュールタスクから使う）。

  python3 collector/db.py list            商品一覧と最近の価格をJSONで表示
  python3 collector/db.py save FILE.json  AIが集めた結果を保存

鍵はこのファイルに書きません。作業環境のネットワーク設定に保存された鍵が
通信時に自動で付けられます（環境変数 SUPABASE_SECRET_KEY があればそれを使います）。
"""
import json, os, sys, urllib.request, urllib.error
from datetime import datetime, timezone, timedelta

BASE = "https://pktrxosbsltqdeasveru.supabase.co/rest/v1"
JST = timezone(timedelta(hours=9))
KEY = os.environ.get("SUPABASE_SECRET_KEY", "placeholder-injected-by-proxy")


def req(method, path, body=None, prefer=None):
    headers = {"apikey": KEY, "Content-Type": "application/json"}
    if KEY.startswith("eyJ"):  # 旧形式の service_role キー
        headers["Authorization"] = "Bearer " + KEY
    if prefer:
        headers["Prefer"] = prefer
    data = json.dumps(body).encode() if body is not None else None
    r = urllib.request.Request(BASE + path, data=data, method=method, headers=headers)
    try:
        with urllib.request.urlopen(r, timeout=30) as res:
            txt = res.read().decode()
            return json.loads(txt) if txt else None
    except urllib.error.HTTPError as e:
        sys.exit(f"Supabase error {e.code}: {e.read().decode()[:500]}")


def is_search_page(url):
    """検索結果の一覧ページなど、個別の商品ページではないURLかどうか"""
    from urllib.parse import urlparse
    u = urlparse(url)
    host, path = u.netloc.lower(), u.path.lower()
    return (host.startswith("search.") or "/search" in path or path.startswith("/s/") or path == "/s"
            or (host.endswith("rakuten.co.jp") and host != "item.rakuten.co.jp")
            or "/c/" in path or "keyword=" in u.query.lower())


def cmd_list():
    products = req("GET", "/products?select=id,user_id,name,url,sites,last_checked_at&order=created_at")
    prices = req("GET", "/prices?select=product_id,site,condition,price,recorded_on,source&order=recorded_on.desc&limit=2000")
    for p in products:
        recent = {}
        for r in prices:
            key = r["site"] + ("（中古）" if r["condition"] == "used" else "")
            if r["product_id"] == p["id"] and key not in recent:
                recent[key] = {"price": r["price"], "date": r["recorded_on"], "source": r["source"]}
        p["latest_by_site"] = recent
    print(json.dumps({"today_jst": datetime.now(JST).date().isoformat(), "products": products}, ensure_ascii=False, indent=2))


def cmd_save(path):
    with open(path, encoding="utf-8") as f:
        data = json.load(f)
    items = data if isinstance(data, list) else [data]
    today = datetime.now(JST).date().isoformat()
    products = {p["id"]: p for p in req("GET", "/products?select=id,user_id,name,sites")}
    existing = req("GET", f"/prices?select=product_id,site,condition&source=eq.ai&recorded_on=eq.{today}")
    done = {(r["product_id"], r["site"], r["condition"]) for r in existing}
    saved = skipped = 0
    for it in items:
        p = products.get(it.get("product_id"))
        if not p:
            print("不明な商品ID:", it.get("product_id")); continue
        rows = []
        for r in it.get("results", []):
            site, price, url = r.get("site"), r.get("price"), r.get("url")
            cond = r.get("condition", "new")
            ok = (cond in ("new", "used") and isinstance(price, int) and 0 < price < 100_000_000 and site in p["sites"]
                  and isinstance(url, str) and url.startswith("https://"))
            if not ok:
                print("  除外（形式が不正）:", r); skipped += 1; continue
            if is_search_page(url):
                print("  除外（検索ページのURL）:", r); skipped += 1; continue
            if (p["id"], site, cond) in done:
                print("  除外（今日は記録済み）:", site, cond); skipped += 1; continue
            rows.append({"user_id": p["user_id"], "product_id": p["id"], "site": site, "condition": cond, "price": price,
                         "recorded_on": today, "source": "ai", "source_url": url})
            done.add((p["id"], site, cond))
        if rows:
            req("POST", "/prices", rows, prefer="return=minimal")
            saved += len(rows)
        note = (it.get("note") or "")[:300] or (f"{len(rows)}件の価格を記録" if rows else "価格は見つかりませんでした")
        req("PATCH", f"/products?id=eq.{p['id']}",
            {"last_checked_at": datetime.now(timezone.utc).isoformat(), "last_check_note": note},
            prefer="return=minimal")
        print(f"{p['name']}: {len(rows)}件保存")
    print(f"合計 保存{saved}件 / 除外{skipped}件")


if __name__ == "__main__":
    if len(sys.argv) >= 2 and sys.argv[1] == "list":
        cmd_list()
    elif len(sys.argv) >= 3 and sys.argv[1] == "save":
        cmd_save(sys.argv[2])
    else:
        sys.exit(__doc__)
