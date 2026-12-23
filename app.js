(() => {
  "use strict";

  const { SUPABASE_URL, SUPABASE_KEY } = window.APP_CONFIG;
  const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

  const PRESET_SITES = ["Amazon", "楽天市場", "Yahoo!ショッピング", "ヨドバシ.com", "ビックカメラ", "価格.com", "メルカリ", "AliExpress"];
  const COLORS = ["#2563eb", "#e11d48", "#059669", "#d97706", "#0891b2", "#7c3aed", "#db2777", "#65a30d"];

  const state = { user: null, products: [], prices: [], loaded: false };
  let chart = null;
  let loadingP = null;

  const app = document.getElementById("app");
  const sheetRoot = document.getElementById("sheet-root");

  // ---------- 小物 ----------
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const yen = (n) => (n == null ? "—" : "¥" + Number(n).toLocaleString("ja-JP"));
  const today = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  const fmtDate = (s) => {
    const [y, m, d] = s.split("-").map(Number);
    return `${y}/${m}/${d}`;
  };
  const shortDate = (s) => {
    const [, m, d] = s.split("-").map(Number);
    return `${m}/${d}`;
  };
  const fmtDateTime = (iso) => {
    const d = new Date(iso);
    return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  };
  const safeUrl = (u) => (/^https?:\/\//i.test(u || "") ? u : "");

  let toastTimer;
  function toast(msg) {
    const el = document.getElementById("toast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 2200);
  }

  function errMsg(e) {
    const m = (e && e.message) || String(e);
    if (/Invalid login credentials/i.test(m)) return "メールアドレスかパスワードが違います";
    if (/already registered|already exists/i.test(m)) return "このメールアドレスはすでに登録されています";
    if (/at least 6|Password should be/i.test(m)) return "パスワードは6文字以上にしてください";
    if (/valid email|invalid format|Unable to validate email/i.test(m)) return "メールアドレスの形式が正しくありません";
    if (/relation .* does not exist|Could not find the table/i.test(m)) return "データの準備ができていません（schema.sql を実行してください）";
    if (/Failed to fetch|NetworkError/i.test(m)) return "通信できませんでした。電波の良い場所でもう一度お試しください";
    return "エラーが発生しました：" + m;
  }

  // ---------- データ ----------
  async function loadAll() {
    const [p, r] = await Promise.all([
      sb.from("products").select("*").order("created_at", { ascending: false }),
      sb.from("prices").select("*").order("recorded_on", { ascending: true }).order("created_at", { ascending: true }),
    ]);
    if (p.error) throw p.error;
    if (r.error) throw r.error;
    state.products = p.data;
    state.prices = r.data;
    state.loaded = true;
  }

  const pricesOf = (pid) => state.prices.filter((x) => x.product_id === pid);

  const isUsed = (r) => r.condition === "used";
  const seriesOf = (r) => (isUsed(r) ? `${r.site}（中古）` : r.site);
  // 新品の記録があれば新品だけ、なければ中古を使う
  const primary = (list) => (list.some((r) => !isUsed(r)) ? list.filter((r) => !isUsed(r)) : list);

  // サイト（新品/中古）ごとの最新価格
  function latestBySite(list) {
    const m = new Map();
    for (const r of list) m.set(seriesOf(r), r); // 古い順に並んでいるので最後が最新
    return [...m.values()];
  }
  function lowestNow(list) {
    const latest = latestBySite(list);
    if (!latest.length) return null;
    return latest.reduce((a, b) => (b.price < a.price ? b : a));
  }
  // 日ごとの最安値
  function dailyMin(list) {
    const m = new Map();
    for (const r of list) {
      const cur = m.get(r.recorded_on);
      if (cur == null || r.price < cur) m.set(r.recorded_on, r.price);
    }
    return [...m.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1));
  }
  function trendBadge(list) {
    const d = dailyMin(primary(list));
    if (d.length < 2) return "";
    const diff = d[d.length - 1][1] - d[d.length - 2][1];
    if (diff === 0) return `<span class="badge flat">変わらず</span>`;
    const cls = diff > 0 ? "up" : "down";
    const arrow = diff > 0 ? "▲" : "▼";
    return `<span class="badge ${cls}">${arrow} ${yen(Math.abs(diff))}</span>`;
  }
  function sparkline(list) {
    const d = dailyMin(primary(list));
    if (d.length < 2) return "";
    const vals = d.map((x) => x[1]);
    const min = Math.min(...vals), max = Math.max(...vals);
    const W = 96, H = 44, P = 4;
    const pts = vals.map((v, i) => {
      const x = P + (i * (W - P * 2)) / (vals.length - 1);
      const y = max === min ? H / 2 : P + ((max - v) * (H - P * 2)) / (max - min);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });
    const color = vals[vals.length - 1] <= vals[0] ? "#059669" : "#e11d48";
    return `<svg class="spark" viewBox="0 0 ${W} ${H}" aria-hidden="true"><polyline fill="none" stroke="${color}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" points="${pts.join(" ")}"/></svg>`;
  }

  // ---------- 画面切り替え ----------
  function route() {
    const h = location.hash || "#/";
    const m = h.match(/^#\/p\/([\w-]+)/);
    return m ? { name: "detail", id: m[1] } : { name: "list" };
  }

  function render() {
    if (chart) { chart.destroy(); chart = null; }
    if (!state.user) return renderAuth();
    if (!state.loaded) { app.innerHTML = `<div class="loading">読み込み中…</div>`; return; }
    const r = route();
    if (r.name === "detail") return renderDetail(r.id);
    renderList();
  }

  // ---------- ログイン ----------
  let authMode = "login";
  function renderAuth() {
    const isLogin = authMode === "login";
    app.innerHTML = `
      <div class="auth">
        <img class="logo" src="icons/icon-192.png" alt="">
        <h1>商品価格追跡</h1>
        <p class="lead">ほしい商品の価格を記録して、推移をグラフでチェック</p>
        <div class="card">
          <div class="tabs">
            <button type="button" data-mode="login" class="${isLogin ? "on" : ""}">ログイン</button>
            <button type="button" data-mode="signup" class="${!isLogin ? "on" : ""}">新規登録</button>
          </div>
          <form id="auth-form" novalidate>
            <div class="field">
              <label for="email">メールアドレス</label>
              <input class="input" id="email" type="email" autocomplete="email" inputmode="email" required>
            </div>
            <div class="field">
              <label for="password">パスワード</label>
              <input class="input" id="password" type="password" autocomplete="${isLogin ? "current-password" : "new-password"}" required minlength="6">
              ${isLogin ? "" : `<div class="hint">6文字以上</div>`}
            </div>
            <div class="error" id="auth-error"></div>
            <button class="btn grad block" type="submit">${isLogin ? "ログイン" : "登録してはじめる"}</button>
          </form>
        </div>
      </div>`;
    app.querySelectorAll(".tabs button").forEach((b) =>
      b.addEventListener("click", () => { authMode = b.dataset.mode; renderAuth(); })
    );
    app.querySelector("#auth-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const email = app.querySelector("#email").value.trim();
      const password = app.querySelector("#password").value;
      const errEl = app.querySelector("#auth-error");
      const btn = e.target.querySelector("button[type=submit]");
      errEl.textContent = "";
      if (!email || !password) { errEl.textContent = "メールアドレスとパスワードを入力してください"; return; }
      btn.disabled = true;
      try {
        if (isLogin) {
          const { error } = await sb.auth.signInWithPassword({ email, password });
          if (error) throw error;
        } else {
          const { data, error } = await sb.auth.signUp({ email, password });
          if (error) throw error;
          if (!data.session) {
            errEl.textContent = "登録しました。ログインしてください";
            authMode = "login";
          }
        }
      } catch (err) {
        errEl.textContent = errMsg(err);
      } finally {
        btn.disabled = false;
      }
    });
  }

  // ---------- 商品一覧 ----------
  function renderList() {
    const items = state.products.map((p) => {
      const list = pricesOf(p.id);
      const low = lowestNow(primary(list));
      return `
        <a class="card product-card" href="#/p/${p.id}">
          <div class="info">
            <div class="name">${esc(p.name)}</div>
            <div class="meta">${low ? `${esc(seriesOf(low))}・${fmtDate(low.recorded_on)} 更新` : "まだ価格の記録がありません"}</div>
            <div class="price">${low ? yen(low.price) : "—"}${low ? `<span class="unit">最安</span>` : ""}${trendBadge(list)}</div>
          </div>
          ${sparkline(list)}
        </a>`;
    }).join("");

    app.innerHTML = `
      <header class="topbar">
        <h1>価格トラッカー</h1>
        <button class="text-btn" id="logout">ログアウト</button>
      </header>
      ${state.products.length ? items : `
        <div class="empty">
          <div class="em-icon">🛒</div>
          <p>追跡したい商品を登録しましょう</p>
        </div>`}
      <button class="btn grad fab" id="add">＋ 商品を登録</button>`;

    app.querySelector("#add").addEventListener("click", () => openProductSheet());
    app.querySelector("#logout").addEventListener("click", async () => {
      if (!confirm("ログアウトしますか？")) return;
      await sb.auth.signOut();
    });
  }

  // ---------- 商品詳細 ----------
  function renderDetail(id) {
    const p = state.products.find((x) => x.id === id);
    if (!p) { location.hash = "#/"; return; }
    const list = pricesOf(id);
    const newLow = lowestNow(list.filter((r) => !isUsed(r)));
    const usedLow = lowestNow(list.filter(isUsed));
    const low = newLow || usedLow;
    const latest = latestBySite(list).sort((a, b) => a.price - b.price);
    const history = [...list].reverse();
    const url = safeUrl(p.url);

    app.innerHTML = `
      <header class="topbar">
        <button class="icon-btn" id="back" aria-label="戻る">←</button>
        <div class="title">${esc(p.name)}</div>
        <button class="icon-btn" id="edit" aria-label="編集">✎</button>
      </header>

      <section class="hero">
        <div class="label">いまの最安値${low ? (isUsed(low) ? "（中古）" : "（新品）") : ""}</div>
        <div class="big">${low ? yen(low.price) : "—"}</div>
        <div class="sub">${low ? `${esc(low.site)}・${fmtDate(low.recorded_on)}` : "価格を記録するとここに表示されます"}</div>
        ${newLow && usedLow ? `<div class="sub">中古の最安：${yen(usedLow.price)}（${esc(usedLow.site)}）</div>` : ""}
        ${p.last_checked_at ? `<div class="sub check">🤖 AIの最終チェック：${fmtDateTime(p.last_checked_at)}${p.last_check_note ? `<br>${esc(p.last_check_note)}` : ""}</div>` : `<div class="sub check">🤖 AIが毎日1回、価格を調べます</div>`}
        <div class="row">
          ${url ? `<a class="pill" href="${esc(url)}" target="_blank" rel="noopener">商品ページを開く ↗</a>` : ""}
        </div>
      </section>

      <section class="card">
        <h2>価格の推移</h2>
        ${list.length ? `<div class="chart-wrap"><canvas id="chart"></canvas></div>` : `<div class="empty" style="padding:24px 0">記録が2件以上になるとグラフが見やすくなります</div>`}
      </section>

      <section class="card">
        <h2>サイト別の最新価格</h2>
        ${p.sites.length || latest.length ? `
          <ul class="list">
            ${latest.map((r, i) => `
              <li>
                <div class="l-main"><div class="l-title">${esc(r.site)}${isUsed(r) ? `<span class="tag used">中古</span>` : ""}${r === low ? `<span class="best">最安</span>` : ""}</div>
                <div class="l-sub">${fmtDate(r.recorded_on)}</div></div>
                <div class="l-price">${yen(r.price)}</div>
              </li>`).join("")}
            ${p.sites.filter((s) => !latest.some((r) => r.site === s)).map((s) => `
              <li><div class="l-main"><div class="l-title">${esc(s)}</div><div class="l-sub">未記録</div></div><div class="l-price">—</div></li>`).join("")}
          </ul>` : `<div class="l-sub" style="color:var(--muted)">追跡するサイトが登録されていません</div>`}
      </section>

      <section class="card">
        <h2>記録の履歴</h2>
        ${history.length ? `
          <ul class="list">
            ${history.map((r) => `
              <li>
                <div class="l-main"><div class="l-title">${yen(r.price)}${r.source === "ai" ? `<span class="tag ai">AI</span>` : `<span class="tag">手入力</span>`}${isUsed(r) ? `<span class="tag used">中古</span>` : ""}</div>
                <div class="l-sub">${fmtDate(r.recorded_on)}・${esc(r.site)}${safeUrl(r.source_url) ? `・<a href="${esc(r.source_url)}" target="_blank" rel="noopener">ページ↗</a>` : ""}</div></div>
                <button class="icon-btn" data-del="${r.id}" aria-label="この記録を削除">🗑</button>
              </li>`).join("")}
          </ul>` : `<div class="l-sub" style="color:var(--muted)">まだ記録がありません</div>`}
      </section>

      <button class="btn grad fab" id="add-price">＋ 手入力</button>`;

    app.querySelector("#back").addEventListener("click", () => { location.hash = "#/"; });
    app.querySelector("#edit").addEventListener("click", () => openProductSheet(p));
    app.querySelector("#add-price").addEventListener("click", () => openPriceSheet(p));
    app.querySelectorAll("[data-del]").forEach((b) =>
      b.addEventListener("click", async () => {
        if (!confirm("この記録を削除しますか？")) return;
        const { error } = await sb.from("prices").delete().eq("id", b.dataset.del);
        if (error) return toast(errMsg(error));
        state.prices = state.prices.filter((x) => x.id !== b.dataset.del);
        toast("削除しました");
        render();
      })
    );

    if (list.length) drawChart(list, p.sites);
  }

  function drawChart(list, sites) {
    const canvas = document.getElementById("chart");
    if (!canvas || !window.Chart) return;
    const dates = [...new Set(list.map((r) => r.recorded_on))].sort();
    const order = [...new Set([...sites, ...list.map((r) => r.site)])];
    const siteNames = [...new Set(list.map(seriesOf))].sort((a, b) => {
      const ra = list.find((r) => seriesOf(r) === a), rb = list.find((r) => seriesOf(r) === b);
      return order.indexOf(ra.site) - order.indexOf(rb.site) || (isUsed(ra) ? 1 : 0) - (isUsed(rb) ? 1 : 0);
    });
    const datasets = siteNames.map((s, i) => {
      const byDate = new Map();
      for (const r of list) if (seriesOf(r) === s) byDate.set(r.recorded_on, r.price);
      const c = COLORS[i % COLORS.length];
      return {
        label: s,
        borderDash: s.endsWith("（中古）") ? [6, 4] : [],
        data: dates.map((d) => (byDate.has(d) ? byDate.get(d) : null)),
        borderColor: c,
        backgroundColor: c,
        borderWidth: 2.5,
        pointRadius: 3.5,
        pointHoverRadius: 6,
        tension: 0.3,
        spanGaps: true,
      };
    });
    chart = new Chart(canvas, {
      type: "line",
      data: { labels: dates.map(shortDate), datasets },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: "index", intersect: false },
        plugins: {
          legend: { position: "bottom", labels: { usePointStyle: true, boxWidth: 8, padding: 14, font: { size: 12 } } },
          tooltip: { callbacks: { label: (ctx) => ` ${ctx.dataset.label}：${yen(ctx.parsed.y)}` } },
        },
        scales: {
          x: { grid: { display: false }, ticks: { font: { size: 11 }, maxRotation: 0, autoSkip: true } },
          y: { grid: { color: "#eef0f5" }, ticks: { font: { size: 11 }, callback: (v) => "¥" + Number(v).toLocaleString("ja-JP") } },
        },
      },
    });
  }

  // ---------- シート（入力画面） ----------
  function openSheet(html) {
    sheetRoot.innerHTML = `<div class="backdrop"><div class="sheet" role="dialog" aria-modal="true"><div class="grip"></div>${html}</div></div>`;
    const bd = sheetRoot.querySelector(".backdrop");
    bd.addEventListener("click", (e) => { if (e.target === bd) closeSheet(); });
    return sheetRoot.querySelector(".sheet");
  }
  function closeSheet() { sheetRoot.innerHTML = ""; }

  function openProductSheet(p) {
    const editing = !!p;
    let sites = editing ? [...p.sites] : [];
    const el = openSheet(`
      <h3>${editing ? "商品を編集" : "商品を登録"}</h3>
      <form id="pform" novalidate>
        <div class="field">
          <label for="pname">商品名</label>
          <input class="input" id="pname" required maxlength="100" placeholder="例：ワイヤレスイヤホン XX-100" value="${esc(p?.name)}">
        </div>
        <div class="field">
          <label for="purl">商品URL（なくてもOK）</label>
          <input class="input" id="purl" type="url" inputmode="url" placeholder="https://..." value="${esc(p?.url)}">
        </div>
        <div class="field">
          <label>追跡するショッピングサイト</label>
          <div class="chips" id="site-chips"></div>
          <div class="input-row" style="margin-top:10px">
            <input class="input" id="custom-site" placeholder="ほかのサイト名を追加" maxlength="40">
            <button type="button" class="btn ghost" id="add-site">追加</button>
          </div>
        </div>
        <div class="error" id="perr"></div>
        <button class="btn grad block" type="submit">${editing ? "保存する" : "登録する"}</button>
        ${editing ? `<div class="footer-actions"><button type="button" class="btn danger" id="pdel">この商品を削除</button></div>` : ""}
      </form>`);

    const chipsEl = el.querySelector("#site-chips");
    const drawChips = () => {
      const all = [...new Set([...PRESET_SITES, ...sites])];
      chipsEl.innerHTML = all.map((s) =>
        `<button type="button" class="chip ${sites.includes(s) ? "on" : ""}" data-site="${esc(s)}">${sites.includes(s) ? "✓ " : ""}${esc(s)}</button>`
      ).join("");
      chipsEl.querySelectorAll(".chip").forEach((c) =>
        c.addEventListener("click", () => {
          const s = c.dataset.site;
          sites = sites.includes(s) ? sites.filter((x) => x !== s) : [...sites, s];
          drawChips();
        })
      );
    };
    drawChips();

    const addCustom = () => {
      const inp = el.querySelector("#custom-site");
      const v = inp.value.trim();
      if (v && !sites.includes(v)) sites.push(v);
      inp.value = "";
      drawChips();
    };
    el.querySelector("#add-site").addEventListener("click", addCustom);
    el.querySelector("#custom-site").addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); addCustom(); }
    });

    el.querySelector("#pform").addEventListener("submit", async (e) => {
      e.preventDefault();
      const name = el.querySelector("#pname").value.trim();
      const url = el.querySelector("#purl").value.trim();
      const errEl = el.querySelector("#perr");
      if (!name) { errEl.textContent = "商品名を入力してください"; return; }
      if (url && !safeUrl(url)) { errEl.textContent = "URLは https:// から始まる形で入力してください"; return; }
      const btn = e.target.querySelector("button[type=submit]");
      btn.disabled = true;
      const row = { name, url: url || null, sites };
      const res = editing
        ? await sb.from("products").update(row).eq("id", p.id).select().single()
        : await sb.from("products").insert(row).select().single();
      btn.disabled = false;
      if (res.error) { errEl.textContent = errMsg(res.error); return; }
      if (editing) {
        state.products = state.products.map((x) => (x.id === p.id ? res.data : x));
      } else {
        state.products.unshift(res.data);
      }
      closeSheet();
      toast(editing ? "保存しました" : "登録しました");
      if (editing) render(); else location.hash = `#/p/${res.data.id}`;
    });

    if (editing) {
      el.querySelector("#pdel").addEventListener("click", async () => {
        if (!confirm(`「${p.name}」と、その価格の記録をすべて削除しますか？`)) return;
        const { error } = await sb.from("products").delete().eq("id", p.id);
        if (error) { el.querySelector("#perr").textContent = errMsg(error); return; }
        state.products = state.products.filter((x) => x.id !== p.id);
        state.prices = state.prices.filter((x) => x.product_id !== p.id);
        closeSheet();
        toast("削除しました");
        location.hash = "#/";
        render();
      });
    }
  }

  function openPriceSheet(p) {
    const list = pricesOf(p.id);
    const siteOptions = [...new Set([...p.sites, ...list.map((r) => r.site)])];
    const last = list[list.length - 1];
    const defSite = last ? last.site : siteOptions[0];
    const el = openSheet(`
      <h3>価格を手入力で記録</h3>
      <form id="rform" novalidate>
        <div class="field">
          <label for="rsite">ショッピングサイト</label>
          ${siteOptions.length ? `
            <select class="input" id="rsite">
              ${siteOptions.map((s) => `<option ${s === defSite ? "selected" : ""}>${esc(s)}</option>`).join("")}
              <option value="__other">そのほか（入力する）</option>
            </select>
            <input class="input" id="rsite-other" placeholder="サイト名" maxlength="40" style="margin-top:8px;display:none">`
          : `<input class="input" id="rsite-other" placeholder="例：Amazon" maxlength="40">`}
        </div>
        <div class="field">
          <label for="rcond">状態</label>
          <select class="input" id="rcond"><option value="new">新品</option><option value="used">中古</option></select>
        </div>
        <div class="field">
          <label for="rprice">価格（税込）</label>
          <div class="yen"><input class="input" id="rprice" type="number" inputmode="numeric" min="0" step="1" placeholder="0"></div>
        </div>
        <div class="field">
          <label for="rdate">日付</label>
          <input class="input" id="rdate" type="date" value="${today()}" max="${today()}">
        </div>
        <div class="error" id="rerr"></div>
        <button class="btn grad block" type="submit">記録する</button>
      </form>`);

    const sel = el.querySelector("#rsite");
    const other = el.querySelector("#rsite-other");
    if (sel) sel.addEventListener("change", () => {
      other.style.display = sel.value === "__other" ? "" : "none";
      if (sel.value === "__other") other.focus();
    });
    setTimeout(() => el.querySelector("#rprice").focus(), 250);

    el.querySelector("#rform").addEventListener("submit", async (e) => {
      e.preventDefault();
      const errEl = el.querySelector("#rerr");
      const site = (sel && sel.value !== "__other" ? sel.value : other.value).trim();
      const priceStr = el.querySelector("#rprice").value.replace(/[,，\s]/g, "");
      const price = Number(priceStr);
      const recorded_on = el.querySelector("#rdate").value || today();
      if (!site) { errEl.textContent = "サイト名を入力してください"; return; }
      if (!priceStr || !Number.isInteger(price) || price < 0) { errEl.textContent = "価格を数字で入力してください"; return; }
      const btn = e.target.querySelector("button[type=submit]");
      btn.disabled = true;
      const { data, error } = await sb.from("prices").insert({ product_id: p.id, site, price, recorded_on, condition: el.querySelector("#rcond").value }).select().single();
      btn.disabled = false;
      if (error) { errEl.textContent = errMsg(error); return; }
      state.prices.push(data);
      state.prices.sort((a, b) => (a.recorded_on === b.recorded_on ? (a.created_at < b.created_at ? -1 : 1) : a.recorded_on < b.recorded_on ? -1 : 1));
      // 新しいサイト名は商品の追跡サイトにも追加
      if (!p.sites.includes(site)) {
        const sites = [...p.sites, site];
        const r = await sb.from("products").update({ sites }).eq("id", p.id).select().single();
        if (!r.error) state.products = state.products.map((x) => (x.id === p.id ? r.data : x));
      }
      closeSheet();
      toast("記録しました");
      render();
    });
  }

  // ---------- 起動 ----------
  async function onUser(user) {
    const changed = (user && user.id) !== (state.user && state.user.id);
    state.user = user;
    if (!user) {
      state.products = []; state.prices = []; state.loaded = false;
      closeSheet();
      render();
      return;
    }
    if (changed || (!state.loaded && !loadingP)) {
      state.loaded = false;
      render();
      loadingP = loadAll().catch((e) => { toast(errMsg(e)); state.loaded = true; });
      await loadingP;
      loadingP = null;
      render();
    }
  }

  window.addEventListener("hashchange", () => { closeSheet(); render(); window.scrollTo(0, 0); });

  sb.auth.onAuthStateChange((_event, session) => {
    // コールバック内で直接 await しない（supabase-js の推奨）
    setTimeout(() => onUser(session ? session.user : null), 0);
  });
  sb.auth.getSession().then(({ data }) => onUser(data.session ? data.session.user : null));
})();
