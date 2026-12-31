let dataStore = null;
let allRows = [];
let filteredRows = [];
let currentMode = "momentum";
let currentSort = "";

const summaryCard = document.getElementById("summaryCard");
const rulesCard = document.getElementById("rulesCard");
const searchInput = document.getElementById("searchInput");
const sortSelect = document.getElementById("sortSelect");
const emaSetupFilter = document.getElementById("emaSetupFilter");
const emaStatusFilter = document.getElementById("emaStatusFilter");
const emaSetupNames = {EMA_COMPRESSION:"EMA 收窄",TREND_PULLBACK:"強勢回調"};
const resultsHead = document.getElementById("resultsHead");
const resultsBody = document.getElementById("resultsBody");
const emptyState = document.getElementById("emptyState");
const countText = document.getElementById("countText");
const tableTitle = document.getElementById("tableTitle");
const tableHint = document.getElementById("tableHint");
const subtitle = document.getElementById("subtitle");
const tabs = [...document.querySelectorAll(".tab")];

// Local display preference only. Shared across tabs on this site, not sent to GitHub.
const EXCLUSION_KEY = "us-stock-strong:excluded-symbols:v1";
const excludeForm = document.getElementById("excludeForm");
const excludeInput = document.getElementById("excludeInput");
const excludeStatus = document.getElementById("excludeStatus");
const excludeSummary = document.getElementById("excludeSummary");
const excludeList = document.getElementById("excludeList");
let excludedSymbols = new Set();

function normalizeSymbol(value) {
  return String(value ?? "").trim().toUpperCase();
}

function validSymbol(value) {
  return /^[A-Z0-9][A-Z0-9.-]{0,14}$/.test(value);
}

function isExcluded(row) {
  return excludedSymbols.has(normalizeSymbol(row.symbol));
}

function updateExclusionStatus(message, error = false) {
  excludeStatus.textContent = message;
  excludeStatus.dataset.error = String(error);
}

function readExcluded() {
  try {
    const raw = localStorage.getItem(EXCLUSION_KEY);
    const values = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(values)) throw new Error("Invalid saved list");
    excludedSymbols = new Set(values.map(normalizeSymbol).filter(validSymbol));
    return true;
  } catch (_) {
    updateExclusionStatus("目前無法讀取已儲存名單；請檢查瀏覽器網站資料設定。", true);
    return false;
  }
}

function persistExcluded() {
  try {
    localStorage.setItem(EXCLUSION_KEY, JSON.stringify([...excludedSymbols].sort()));
    return true;
  } catch (_) {
    return false;
  }
}

function renderExcluded() {
  const symbols = [...excludedSymbols].sort();
  excludeSummary.textContent = `查看／恢復已排除股票（${symbols.length} 隻）`;
  excludeList.replaceChildren();
  if (!symbols.length) {
    const empty = document.createElement("span");
    empty.className = "exclude-hint";
    empty.textContent = "未有排除股票。";
    excludeList.append(empty);
    return;
  }
  for (const symbol of symbols) {
    const chip = document.createElement("span");
    chip.className = "exclude-chip";
    chip.textContent = symbol;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "exclude-restore";
    button.textContent = "恢復";
    button.setAttribute("aria-label", `恢復顯示 ${symbol}`);
    button.addEventListener("click", () => {
      excludedSymbols.delete(symbol);
      const saved = persistExcluded();
      updateExclusionStatus(saved ? `已恢復 ${symbol}；符合篩選條件時會重新顯示。` : "已在本次頁面恢復，但無法儲存至瀏覽器。", !saved);
      refreshExclusion();
    });
    chip.append(button);
    excludeList.append(chip);
  }
}

function refreshExclusion() {
  renderExcluded();
  if (dataStore) renderSummary();
  applySearchAndSort();
}

excludeForm.addEventListener("submit", event => {
  event.preventDefault();
  // Support multiple tickers separated by spaces/commas/Chinese list punctuation.
  const codes = [...new Set(excludeInput.value.split(/[\s,，、;；]+/).map(normalizeSymbol).filter(Boolean))];
  if (!codes.length) {
    updateExclusionStatus("請輸入至少一個股票代號。", true);
    return;
  }
  const invalid = codes.filter(code => !validSymbol(code));
  if (invalid.length) {
    updateExclusionStatus(`無效代號：${invalid.join("、")}；請輸入股票代號而非公司名或網址。`, true);
    return;
  }
  const added = codes.filter(code => !excludedSymbols.has(code));
  if (!added.length) {
    updateExclusionStatus("已在排除名單中。");
    return;
  }
  for (const code of added) excludedSymbols.add(code);
  const saved = persistExcluded();
  excludeInput.value = "";
  updateExclusionStatus(saved ? `已排除 ${added.join("、")}。` : "已在本次頁面排除，但無法儲存至瀏覽器。", !saved);
  refreshExclusion();
});

readExcluded();
renderExcluded();

window.addEventListener("storage", event => {
  if (event.key === EXCLUSION_KEY || event.key === null) {
    if (readExcluded()) updateExclusionStatus("");
    refreshExclusion();
  }
});


function formatMarketCap(value) {
  const n = Number(value);

  if (!Number.isFinite(n)) return "-";

  if (n >= 1_000_000_000_000) {
    return `$${(n / 1_000_000_000_000).toFixed(2)}T`;
  }

  if (n >= 1_000_000_000) {
    return `$${(n / 1_000_000_000).toFixed(2)}B`;
  }

  if (n >= 1_000_000) {
    return `$${(n / 1_000_000).toFixed(2)}M`;
  }

  return `$${n.toFixed(0)}`;
}

function formatDollarVolume(value) {
  const n = Number(value);

  if (!Number.isFinite(n)) return "-";

  if (n >= 1_000_000_000) {
    return `$${(n / 1_000_000_000).toFixed(2)}B`;
  }

  if (n >= 1_000_000) {
    return `$${(n / 1_000_000).toFixed(1)}M`;
  }

  if (n >= 1_000) {
    return `$${(n / 1_000).toFixed(1)}K`;
  }

  return `$${n.toFixed(0)}`;
}

function formatPrice(value) {
  const n = Number(value);

  if (!Number.isFinite(n)) return "-";

  return `$${n.toFixed(2)}`;
}

function formatPct(value) {
  const n = Number(value);

  if (!Number.isFinite(n)) return "-";

  return `${n.toFixed(1)}%`;
}

function signedPct(value) {
  const n = Number(value);

  if (!Number.isFinite(n)) return "-";

  return `${n > 0 ? "+" : ""}${n.toFixed(1)}%`;
}

function pctClass(value) {
  const n = Number(value);

  if (!Number.isFinite(n)) {
    return "neutral";
  }

  if (n > 0) {
    return "positive";
  }

  if (n < 0) {
    return "negative";
  }

  return "neutral";
}

function marketCapBadgeClass(value) {
  const n = Number(value);

  if (!Number.isFinite(n)) {
    return "badge-marketcap-default";
  }

  if (n >= 100_000_000_000) {
    return "badge-marketcap-red";
  }

  if (n >= 50_000_000_000) {
    return "badge-marketcap-yellow";
  }

  return "badge-marketcap-default";
}

function escapeHtml(text) {
  return String(text ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function getModeRows() {
  if (!dataStore) {
    return [];
  }

  if (currentMode === "ema_entry") return Array.isArray(dataStore.ema_entry_results) ? dataStore.ema_entry_results : [];
  if (currentMode === "rebound") {
    return dataStore.rules?.rebound?.strategy_version === 2 && Array.isArray(dataStore.rebound_results) ? dataStore.rebound_results : [];
  }

  if (currentMode === "breakout") {
    return Array.isArray(dataStore.breakout_results)
      ? dataStore.breakout_results
      : [];
  }

  if (Array.isArray(dataStore.momentum_results)) {
    return dataStore.momentum_results;
  }

  return Array.isArray(dataStore.results)
    ? dataStore.results
    : [];
}

function getRules() {
  const rules = dataStore?.rules || {};

  if (currentMode === "momentum") {
    return rules.momentum || rules;
  }
  if (currentMode === "ema_entry") return rules.ema_entry || {};
  if (currentMode === "rebound") return rules.rebound || {};

  return rules.breakout_setup || {};
}

function renderSummary() {
  const updated = dataStore?.generated_at || "Unknown";

  const label =
    currentMode === "ema_entry" ? "EMA 入場候選形態" :
    currentMode === "rebound" ? "最新抗跌反彈候選股" :
    currentMode === "breakout"
      ? "最新符合條件突破蓄勢股"
      : "最新符合條件短炒強勢股";

  const modeRows = getModeRows();
  const hiddenCount = modeRows.filter(isExcluded).length;
  const count = currentMode === "ema_entry" ? new Set(modeRows.filter(r=>!isExcluded(r)).map(r=>r.symbol)).size : modeRows.length - hiddenCount;

  summaryCard.innerHTML = `
    <div class="summary-label">
      ${label}
    </div>

    <div class="summary-count">
      ${count} 隻
    </div>
    ${hiddenCount ? `<div class="summary-updated">原有 ${modeRows.length} 筆 · 已排除 ${hiddenCount} 筆</div>` : ""}

    <div class="summary-updated">
      最後更新：${escapeHtml(updated)}
    </div>
  `;
}

function renderRules() {
  const rules = getRules();

  if (currentMode === "ema_entry") {
    const m = dataStore?.ema_entry_market;
    const state = m?.status === "ok" ? `${dataStore.benchmark_symbol || "SPY"}：${m.trend === "BULLISH" ? "強市" : m.trend === "BEARISH" ? "弱市" : "中性"} · 訊號日期 ${m.latest_date} · RS 排名母體 ${m.eligible_count} 隻` : m?.status === "error" ? "基準資料讀取失敗，未產生新訊號。" : "等待新版每日更新產生首批訊號。";
    const chips = [`當日成交額 ≥ ${formatDollarVolume(rules.daily_dollar_volume_min ?? 100000000)}`,`RS 百分位 ≥ ${rules.rs_percentile_min ?? 80}`,"20日／60日跑贏或持平 SPY",`9／21／50 EMA 最近10日收窄 ≤ ${rules.compression_max_pct ?? 3}%`,"50／150 EMA 趨勢分級",`止蝕距離上限 ${rules.max_stop_distance_pct ?? 7.5}%`];
    const visible = getModeRows().filter(r=>!isExcluded(r));
    const counts = ["READY","WATCH","WAIT"].map(k=>`<span class="badge ema-${k.toLowerCase()}">${k} ${visible.filter(r=>r.entry===k).length}</span>`).join(" ");
    rulesCard.innerHTML = `<div class="rules-title">EMA 入場篩選（試驗版）</div><div class="rule-chips">${chips.map(c=>`<span class="rule-chip">${escapeHtml(c)}</span>`).join("")}</div><div class="rules-extra">${escapeHtml(state)}<br>${counts}<br>RS 排名：63／126／189／252 日相對回報加權，按同日合資格高流動性股票排名；兩個評分為未回測的排序指標，並非勝率。<br>READY：收市突破前期高位及成交量確認，且結構距離符合上限；WATCH：接近觸發或成交量待確認；WAIT：形態失守、距離過遠或過度延伸。<br>止蝕參考＝結構支撐－0.25 ATR；由計劃入場價計算距離，並不保證成交價。同一股票可能符合兩個形態。</div>`;
    return;
  }

  if (currentMode === "rebound") {
    const market = dataStore?.rebound_market;
    const bench = dataStore?.benchmark_symbol || "SPY";
    const chips = [
      `市值 ≥ ${formatMarketCap(rules.market_cap_min ?? 5000000000)}`,
      `10日平均成交額 ≥ ${formatDollarVolume(rules.avg_dollar_volume_min ?? 100000000)}`,
      `1年及2年均跑贏 ${bench}`,
      `回調最大跌幅 ≤ 大市跌幅的 ${Number(rules.max_drawdown_ratio ?? 0.6) * 100}%`,
      "MA200 向上",
      `支撐距離 0～${rules.support_distance_pct ?? 5}%（WATCH 最遠 ${rules.watch_distance_pct ?? 8}%）`,
      "支撐：MA50 / MA100 / MA200 / 水平支撐 / 前期整固平台",
      `個股最近 ${rules.stock_pullback_lookback_days ?? 20} 日內回調至少 ${rules.stock_pullback_min_pct ?? 3}%`,
      `平台：${rules.platform_days ?? 15} 日橫行、波幅 ≤ ${rules.platform_range_max_pct ?? 8}%、突破後回踩`,
    ];
    const marketText = rules.strategy_version !== 2 ? "等待新版篩選完成；不顯示舊版候選股。" : market?.status === "ok"
      ? `${bench} 回調：${market.peak_date} → ${market.trough_date}（${signedPct(market.drawdown_pct)}）；截至 ${market.latest_date} 從低位回升 ${formatPct(market.recovery_pct)}。`
      : market?.status === "no_correction"
      ? `最近 ${rules.market_lookback_days ?? 120} 個交易日未發現至少 ${rules.market_min_drawdown_pct ?? 5}% 回調，暫無反彈候選。`
      : market?.status === "error" || market?.status === "insufficient_history"
      ? "基準歷史資料暫時不足或讀取失敗，待下次更新。"
      : "等待首次自動更新產生抗跌反彈資料。";
    rulesCard.innerHTML = `<div class="rules-title">抗跌反彈條件</div>
      <div class="rule-chips breakout-chips">${chips.map(x => `<span class="rule-chip rule-chip-breakout">${escapeHtml(x)}</span>`).join("")}</div>
      <div class="rules-extra">${escapeHtml(marketText)}<br>READY＝先回調並測試支撐，之後收高於MA10及前3日收市、由測試低位回升至少1%、低位未再下移，且大市從低位回升至少 ${escapeHtml(rules.market_rebound_min_pct ?? 2)}%。回報以收市價計，並非含息總回報。<br>短炒評分（試驗版）：反彈RS 25分、阻力空間25分、ATR波幅20分、支撐與Entry 15分、RVOL 10分、長期RS 5分。只作排序，不改原有入圍條件，未經回測驗證，不等於勝率。<br>阻力：最近505個交易日已確認的上方波段高位；近2年新高20分（非歷史新高），未能確認或資料不足12.5分。ATR(14)採用Wilder算法；RVOL以最近收市日成交量除之前20日平均。止蝕、止賺只按收市價模擬，實際成交需重算。</div>`;
    return;
  }

  if (currentMode === "breakout") {
    const excludeDays = Number(
      rules.exclude_recent_trading_days ?? 60
    );

    const minPct = Number(
      rules.latest_close_min_pct ?? 0
    );

    const maxPct = Number(
      rules.latest_close_max_pct ?? 10
    );

    const breakoutWindow = Number(
      rules.breakout_window_days ?? 60
    );

    const holdDays = Number(
      rules.hold_days ?? 10
    );

    const holdRequired = Number(
      rules.hold_required_days ?? 7
    );

    const maDays = Number(
      rules.ma_days ?? 200
    );

    const dollarDays = Number(
      rules.avg_dollar_volume_days ?? 10
    );

    const chips = [
      "只限美股",

      `市值 ≥ ${formatMarketCap(
        rules.market_cap_min ?? 5_000_000_000
      )}`,

      `最新收市 > MA${maDays}`,

      `最新收市距舊3年高位 ${minPct.toFixed(0)}% ～ +${maxPct.toFixed(0)}%`,

      `${breakoutWindow}日內至少1日收市突破舊頂`,

      `${holdDays}日中 ≥ ${holdRequired}日收市企穩舊頂以上`,

      `${dollarDays}日平均成交額 ≥ ${formatDollarVolume(
        rules.avg_dollar_volume_min ?? 100_000_000
      )}`
    ];

    rulesCard.innerHTML = `
      <div class="rules-title">
        突破蓄勢條件
      </div>

      <div class="rule-chips breakout-chips">
        ${chips
          .map(
            chip =>
              `<span class="rule-chip rule-chip-breakout">
                ${escapeHtml(chip)}
              </span>`
          )
          .join("")}
      </div>

      <div class="rules-extra">
        舊3年高位＝過去3年內最高 High，
        但排除最近 ${excludeDays} 個交易日。
        突破定義＝收市價正式高於舊頂。
      </div>
    `;

    return;
  }

  const benchmark =
    dataStore?.benchmark_symbol ||
    rules.benchmark_symbol ||
    "SPY";

  const chips = [
    "只限美股",

    `市值 ≥ ${formatMarketCap(
      rules.market_cap_min || 0
    )}`,

    `5日跑贏 ${benchmark} ≥ ${Number(
      rules.rs_5d_vs_spy_min_pct ?? 3
    ).toFixed(1)}%`,

    `20日跑贏 ${benchmark} ≥ ${Number(
      rules.rs_20d_vs_spy_min_pct ?? 8
    ).toFixed(1)}%`,

    `距52週高位 ≤ ${Number(
      rules.max_dist_from_52w_high_pct ?? 2
    ).toFixed(1)}%`
  ];

  const extra = [];

  if (
    Number.isFinite(
      Number(
        rules.spy_five_day_return_pct
      )
    )
  ) {
    extra.push(
      `${benchmark} 5D：${formatPct(
        rules.spy_five_day_return_pct
      )}`
    );
  }

  if (
    Number.isFinite(
      Number(
        rules.spy_twenty_day_return_pct
      )
    )
  ) {
    extra.push(
      `${benchmark} 20D：${formatPct(
        rules.spy_twenty_day_return_pct
      )}`
    );
  }

  rulesCard.innerHTML = `
    <div class="rules-title">
      目前條件
    </div>

    <div class="rule-chips">
      ${chips
        .map(
          chip =>
            `<span class="rule-chip">
              ${escapeHtml(chip)}
            </span>`
        )
        .join("")}
    </div>

    <div class="rules-extra">
      ${extra.map(escapeHtml).join(" ｜ ")}
    </div>
  `;
}

function setSortOptions() {
  if (currentMode === "ema_entry") {
    sortSelect.innerHTML = `<option value="ema_status">按狀態＋入場評分</option><option value="ema_entry_score">按入場評分 ↓</option><option value="ema_strength_score">按強勢評分 ↓</option><option value="ema_risk">按止蝕距離 ↑</option><option value="ema_liquidity">按當日成交額 ↓</option><option value="symbol_asc">按代號 A→Z</option>`;
    currentSort = "ema_status";
  } else if (currentMode === "rebound") {
    sortSelect.innerHTML = `<option value="rebound_entry">按 Entry 狀態＋短炒評分 ↓</option>
      <option value="rebound_score">按短炒評分 ↓</option>
      <option value="rebound_correction">按回調跑贏大市 ↓</option>
      <option value="rebound_support">按最近支撐</option>
      <option value="rebound_rs1">按跑贏SPY(1年) ↓</option>
      <option value="rebound_rs2">按跑贏SPY(2年) ↓</option>
      <option value="market_cap_desc">按市值 ↓</option>
      <option value="symbol_asc">按代號 A→Z</option>`;
    currentSort = "rebound_entry";
  } else if (currentMode === "breakout") {
    sortSelect.innerHTML = `
      <option value="dist_old_abs_asc">
        按最接近舊3年高位
      </option>

      <option value="hold_days_desc">
        按企穩日數 ↓
      </option>

      <option value="avg_dollar_volume_desc">
        按10日平均成交額 ↓
      </option>

      <option value="market_cap_desc">
        按市值 ↓
      </option>

      <option value="symbol_asc">
        按代號 A→Z
      </option>
    `;

    currentSort = "dist_old_abs_asc";

  } else {

    sortSelect.innerHTML = `
      <option value="rs_20d_vs_spy_pct_desc">
        按跑贏SPY(20D) ↓
      </option>

      <option value="rs_5d_vs_spy_pct_desc">
        按跑贏SPY(5D) ↓
      </option>

      <option value="dist_from_52w_high_pct_desc">
        按接近52週高位 ↑
      </option>

      <option value="market_cap_desc">
        按市值 ↓
      </option>

      <option value="symbol_asc">
        按代號 A→Z
      </option>
    `;

    currentSort = "rs_20d_vs_spy_pct_desc";
  }

  sortSelect.value = currentSort;
}

function renderTableHead() {
  if (currentMode === "ema_entry") {
    resultsHead.innerHTML = '<tr>'+["代號","公司","形態／狀態","強勢/100","入場/100","現價","觸發價","距觸發","結構支撐","距支撐","計劃入場價","參考止蝕","止蝕距離","RS百分位","強勢級別","20D RS","60D RS","今日EMA差距","近10日最窄","ATR%","RVOL","當日成交額","10日平均成交額"].map(x=>'<th>'+x+'</th>').join("")+'</tr>';
  } else if (currentMode === "rebound") {
    resultsHead.innerHTML = `<tr><th>代號</th><th>公司</th><th>市值</th><th>最近收市</th>
      <th>Entry</th><th>短炒評分 /100</th><th>反彈跑贏SPY /25</th><th>阻力空間 /25</th><th>ATR(14)% /20</th><th>支撐評分 /15</th><th>RVOL /10</th><th>長期RS /5</th><th>參考止蝕 -7.5%</th><th>參考止賺 +22%</th><th>支撐類型</th><th>支撐價</th><th>距支撐</th><th>支撐形成區間</th><th>平台波幅</th><th>平台突破日</th><th>支撐測試日</th><th>個股回調幅度</th>
      <th>回調期間回報</th><th>期間最大回落</th><th>回調跑贏SPY</th>
      <th>1年回報</th><th>跑贏SPY(1年)</th><th>2年回報</th><th>跑贏SPY(2年)</th>
      <th>10日平均成交額</th></tr>`;
  } else if (currentMode === "breakout") {
    resultsHead.innerHTML = `
      <tr>
        <th>代號</th>
        <th>公司</th>
        <th>交易所</th>
        <th>市值</th>
        <th>最近收市</th>
        <th>MA200</th>
        <th>舊3年高位</th>
        <th>舊頂日期</th>
        <th>首次突破日期</th>
        <th>距舊頂</th>
        <th>10日企穩</th>
        <th>10日平均成交額</th>
      </tr>
    `;

  } else {

    resultsHead.innerHTML = `
      <tr>
        <th>代號</th>
        <th>公司</th>
        <th>交易所</th>
        <th>市值</th>
        <th>最近收市</th>
        <th>5日回報</th>
        <th>20日回報</th>
        <th>跑贏SPY(5D)</th>
        <th>跑贏SPY(20D)</th>
        <th>52週高位</th>
        <th>距52週高位</th>
      </tr>
    `;
  }
}

function sortRows(rows, sortKey) {
  const cloned = [...rows];

  switch (sortKey) {
    case "ema_status": return cloned.sort((a,b)=>({READY:0,WATCH:1,WAIT:2}[a.entry]??9)-({READY:0,WATCH:1,WAIT:2}[b.entry]??9)||b.entry_score-a.entry_score||b.strength_score-a.strength_score);
    case "ema_entry_score": return cloned.sort((a,b)=>b.entry_score-a.entry_score);
    case "ema_strength_score": return cloned.sort((a,b)=>b.strength_score-a.strength_score);
    case "ema_risk": return cloned.sort((a,b)=>a.stop_distance_pct-b.stop_distance_pct);
    case "ema_liquidity": return cloned.sort((a,b)=>b.daily_dollar_volume-a.daily_dollar_volume);
    case "rebound_score": return cloned.sort((a,b) => (b.short_score ?? -1) - (a.short_score ?? -1) || b.correction_rs_pct-a.correction_rs_pct);
    case "rebound_entry": return cloned.sort((a,b) => {
      const order = {READY:0,SETUP:1,WATCH:2,FAILED:3};
      return (order[a.entry] ?? 9) - (order[b.entry] ?? 9) || (b.short_score ?? -1) - (a.short_score ?? -1) || b.correction_rs_pct-a.correction_rs_pct;
    });
    case "rebound_correction": return cloned.sort((a,b)=>b.correction_rs_pct-a.correction_rs_pct);
    case "rebound_support": return cloned.sort((a,b)=>Math.abs(a.support_distance_pct)-Math.abs(b.support_distance_pct));
    case "rebound_rs1": return cloned.sort((a,b)=>b.rs_1y_pct-a.rs_1y_pct);
    case "rebound_rs2": return cloned.sort((a,b)=>b.rs_2y_pct-a.rs_2y_pct);
    case "rs_20d_vs_spy_pct_desc":
      cloned.sort(
        (a, b) =>
          (Number(b.rs_20d_vs_spy_pct) || -Infinity) -
          (Number(a.rs_20d_vs_spy_pct) || -Infinity)
      );
      break;

    case "rs_5d_vs_spy_pct_desc":
      cloned.sort(
        (a, b) =>
          (Number(b.rs_5d_vs_spy_pct) || -Infinity) -
          (Number(a.rs_5d_vs_spy_pct) || -Infinity)
      );
      break;

    case "dist_from_52w_high_pct_desc":
      cloned.sort(
        (a, b) =>
          Math.abs(
            Number(a.dist_from_52w_high_pct) || Infinity
          ) -
          Math.abs(
            Number(b.dist_from_52w_high_pct) || Infinity
          )
      );
      break;

    case "dist_old_abs_asc":
      cloned.sort(
        (a, b) =>
          Math.abs(
            Number(a.dist_from_old_high_pct) || Infinity
          ) -
          Math.abs(
            Number(b.dist_from_old_high_pct) || Infinity
          )
      );
      break;

    case "hold_days_desc":
      cloned.sort(
        (a, b) =>
          (Number(b.hold_days_met) || 0) -
          (Number(a.hold_days_met) || 0)
      );
      break;

    case "avg_dollar_volume_desc":
      cloned.sort(
        (a, b) =>
          (Number(b.avg_dollar_volume_10d) || 0) -
          (Number(a.avg_dollar_volume_10d) || 0)
      );
      break;

    case "market_cap_desc":
      cloned.sort(
        (a, b) =>
          (Number(b.market_cap) || -Infinity) -
          (Number(a.market_cap) || -Infinity)
      );
      break;

    case "symbol_asc":
      cloned.sort(
        (a, b) =>
          String(a.symbol || "")
            .localeCompare(
              String(b.symbol || "")
            )
      );
      break;

    default:
      break;
  }

  return cloned;
}

function renderMomentumRows(rows) {
  return rows
    .map(
      row => `
        <tr>
          <td class="symbol-cell">
            ${escapeHtml(row.symbol || "")}
          </td>

          <td class="company-cell">
            ${escapeHtml(row.company || "")}
          </td>

          <td>
            ${escapeHtml(row.exchange || "")}
          </td>

          <td>
            <span class="badge ${marketCapBadgeClass(
              row.market_cap
            )}">
              ${formatMarketCap(
                row.market_cap
              )}
            </span>
          </td>

          <td>
            <span class="badge badge-price">
              ${formatPrice(
                row.recent_close
              )}
            </span>
          </td>

          <td class="${pctClass(
            row.five_day_return_pct
          )}">
            ${formatPct(
              row.five_day_return_pct
            )}
          </td>

          <td class="${pctClass(
            row.twenty_day_return_pct
          )}">
            ${formatPct(
              row.twenty_day_return_pct
            )}
          </td>

          <td class="${pctClass(
            row.rs_5d_vs_spy_pct
          )}">
            ${formatPct(
              row.rs_5d_vs_spy_pct
            )}
          </td>

          <td class="${pctClass(
            row.rs_20d_vs_spy_pct
          )}">
            ${formatPct(
              row.rs_20d_vs_spy_pct
            )}
          </td>

          <td>
            ${formatPrice(
              row.high_52w
            )}
          </td>

          <td class="${pctClass(
            row.dist_from_52w_high_pct
          )}">
            ${formatPct(
              row.dist_from_52w_high_pct
            )}
          </td>
        </tr>
      `
    )
    .join("");
}

function renderBreakoutRows(rows) {
  return rows
    .map(
      row => {
        const dist = Number(
          row.dist_from_old_high_pct
        );

        const distanceClass =
          Number.isFinite(dist) &&
          Math.abs(dist) <= 2
            ? "near-high"
            : pctClass(dist);

        return `
          <tr>
            <td class="symbol-cell">
              ${escapeHtml(
                row.symbol || ""
              )}
            </td>

            <td class="company-cell">
              ${escapeHtml(
                row.company || ""
              )}
            </td>

            <td>
              ${escapeHtml(
                row.exchange || ""
              )}
            </td>

            <td>
              <span class="badge ${marketCapBadgeClass(
                row.market_cap
              )}">
                ${formatMarketCap(
                  row.market_cap
                )}
              </span>
            </td>

            <td>
              <span class="badge badge-price">
                ${formatPrice(
                  row.recent_close
                )}
              </span>
            </td>

            <td>
              ${formatPrice(
                row.ma200
              )}
            </td>

            <td>
              <span class="badge badge-old-high">
                ${formatPrice(
                  row.old_3y_high
                )}
              </span>
            </td>

            <td>
              ${escapeHtml(
                row.old_3y_high_date || "-"
              )}
            </td>

            <td>
              ${escapeHtml(
                row.first_breakout_date || "-"
              )}
            </td>

            <td class="${distanceClass}">
              ${signedPct(
                row.dist_from_old_high_pct
              )}
            </td>

            <td>
              <span class="hold-badge">
                ${escapeHtml(
                  row.hold_days_met ?? "-"
                )}/${escapeHtml(
                  row.hold_days_total ?? 10
                )}
              </span>
            </td>

            <td class="dollar-volume">
              ${formatDollarVolume(
                row.avg_dollar_volume_10d
              )}
            </td>
          </tr>
        `;
      }
    )
    .join("");
}

function renderReboundRows(rows) {
  const colors = {READY: ["#dcfce7","#166534"], SETUP:["#fef3c7","#92400e"], WATCH:["#e5e7eb","#374151"], FAILED:["#fee2e2","#991b1b"]};
  const pctCell = value => `<td class="${pctClass(value)}">${signedPct(value)}</td>`;
  const metric = (value, score, max, suffix="") => {
    const v = value == null ? (score == null ? "—" : "") : escapeHtml(value + suffix);
    return `${v}${score == null ? "" : `${v ? "<br>" : ""}<small>${escapeHtml(Number(score).toFixed(1))}/${max}分</small>`}`;
  };
  return rows.map(r => {
    const color = colors[r.entry] || colors.WATCH;
    const p = r.short_score_parts || {};
    const n = r.short_score;
    const scoreColor = n >= 80 ? ["#dcfce7","#166534"] : n >= 65 ? ["#fef3c7","#92400e"] : ["#e5e7eb","#374151"];
    const overall = n == null ? (r.entry === "FAILED" ? "失效" : "待更新") : `<span class="badge" style="background:${scoreColor[0]};color:${scoreColor[1]}">${Number(n).toFixed(1)}</span>`;
    const resistance = r.resistance_status === "confirmed" ? `${formatPrice(r.resistance_price)}（+${formatPct(r.resistance_upside_pct)}）` :
      r.resistance_status === "observed_high" ? "近2年新高" : r.resistance_status === "unconfirmed" ? "阻力未確認" : r.resistance_status === "insufficient" ? "資料不足" : "—";
    const resistanceTitle = r.resistance_date ? ` title="${escapeHtml("波段高位日期：" + r.resistance_date)}"` : "";
    const rvol = r.relative_volume == null ? null : Number(r.relative_volume).toFixed(2);
    const reb = r.rebound_rs_pct == null ? null : (r.rebound_rs_pct > 0 ? "+" : "") + Number(r.rebound_rs_pct).toFixed(1);
    const atr = r.atr14_pct == null ? null : Number(r.atr14_pct).toFixed(2);
    const longRs = r.rs_1y_pct == null || r.rs_2y_pct == null ? null : ((r.rs_1y_pct + r.rs_2y_pct) / 2).toFixed(1);
    return `<tr><td class="symbol-cell">${escapeHtml(r.symbol)}</td>
      <td class="company-cell">${escapeHtml(r.company)}</td>
      <td><span class="badge ${marketCapBadgeClass(r.market_cap)}">${formatMarketCap(r.market_cap)}</span></td>
      <td class="badge-price">${formatPrice(r.recent_close)}</td>
      <td><span class="badge" style="background:${color[0]};color:${color[1]}">${escapeHtml(r.entry)}</span></td>
      <td>${overall}</td>
      <td>${metric(reb,p.rebound,25," pp")}</td>
      <td${resistanceTitle}>${metric(resistance,p.upside,25)}</td>
      <td>${metric(atr,p.atr,20,"%")}</td>
      <td>${metric(null,p.support,15)}</td>
      <td>${metric(rvol,p.volume,10,"倍")}</td>
      <td>${metric(longRs,p.long_rs,5," pp")}</td>
      <td>${r.stop_7_5_price == null ? "—" : formatPrice(r.stop_7_5_price)}</td>
      <td>${r.target_22_price == null ? "—" : formatPrice(r.target_22_price)}</td>
      <td>${escapeHtml(r.support_type)}</td><td>${formatPrice(r.support_price)}</td>
      ${pctCell(r.support_distance_pct)}
      <td>${r.support_start_date ? escapeHtml(r.support_start_date + " ～ " + r.support_end_date) : "—"}</td>
      <td>${r.platform_range_pct == null ? "—" : formatPct(r.platform_range_pct)}</td>
      <td>${escapeHtml(r.platform_breakout_date || "—")}</td><td>${escapeHtml(r.support_test_date || "—")}</td>
      <td>${r.stock_pullback_pct == null ? "—" : formatPct(r.stock_pullback_pct)}</td>
      ${pctCell(r.correction_return_pct)}${pctCell(r.correction_worst_pct)}${pctCell(r.correction_rs_pct)}
      ${pctCell(r.return_1y_pct)}${pctCell(r.rs_1y_pct)}${pctCell(r.return_2y_pct)}${pctCell(r.rs_2y_pct)}
      <td>${formatDollarVolume(r.avg_dollar_volume_10d)}</td></tr>`;
  }).join("");
}

function renderEmaRows(rows) {
  return rows.map(r=>`<tr>
    <td class="symbol-cell">${escapeHtml(r.symbol)}</td><td class="company-cell">${escapeHtml(r.company)}</td>
    <td><strong>${escapeHtml(emaSetupNames[r.setup]||r.setup)}</strong><br><span class="badge ema-${["READY","WATCH","WAIT"].includes(r.entry)?r.entry.toLowerCase():"wait"}">${escapeHtml(r.entry)}</span><small class="ema-reason">${escapeHtml(r.reason)}</small></td>
    <td class="ema-score">${Number(r.strength_score).toFixed(1)}</td><td class="ema-score">${Number(r.entry_score).toFixed(1)}</td>
    <td>${formatPrice(r.recent_close)}</td><td>${formatPrice(r.trigger_price)}</td><td>${signedPct(r.trigger_distance_pct)}</td>
    <td>${formatPrice(r.support_price)}<br><small>${escapeHtml(r.support_type)}</small></td><td>${formatPct(r.support_distance_pct)}</td>
    <td>${formatPrice(r.planned_entry_price)}</td><td>${formatPrice(r.stop_price)}</td><td>${formatPct(r.stop_distance_pct)}</td>
    <td>${Number(r.rs_percentile).toFixed(1)}</td><td>${escapeHtml(r.trend)}</td><td class="${pctClass(r.rs_20d_pct)}">${signedPct(r.rs_20d_pct)}</td><td class="${pctClass(r.rs_60d_pct)}">${signedPct(r.rs_60d_pct)}</td>
    <td>${formatPct(r.ema_spread_pct)}</td><td>${formatPct(r.recent_min_ema_spread_pct)}</td><td>${formatPct(r.atr_pct)}</td><td>${Number(r.rvol).toFixed(2)}x</td>
    <td>${formatDollarVolume(r.daily_dollar_volume)}</td><td>${formatDollarVolume(r.avg_dollar_volume_10d)}</td></tr>`).join("");
}

function renderTable(rows) {
  resultsBody.innerHTML = "";
  const hiddenCount = allRows.filter(isExcluded).length;
  const countSuffix = hiddenCount ? `（已排除 ${hiddenCount} 隻）` : "";
  emptyState.textContent = allRows.length > 0 && hiddenCount === allRows.length
    ? "符合條件股票已全部排除，可在排除名單恢復顯示。"
    : "暫時冇符合條件股票。";

  if (!rows.length) {
    if (currentMode==="ema_entry" && !Array.isArray(dataStore?.ema_entry_results)) emptyState.textContent = "EMA 入場策略尚未首次更新。";
    else if (currentMode==="ema_entry" && allRows.length && hiddenCount!==allRows.length) emptyState.textContent = "冇符合目前搜尋或形態／狀態篩選嘅訊號。";
    emptyState.classList.remove(
      "hidden"
    );

    countText.textContent =
      "顯示 0 隻" + countSuffix;

    return;
  }

  emptyState.classList.add(
    "hidden"
  );

  countText.textContent =
    currentMode==="ema_entry" ? `顯示 ${new Set(rows.map(r=>r.symbol)).size} 隻／${rows.length} 個形態` : `顯示 ${rows.length} 隻${countSuffix}`;

  resultsBody.innerHTML =
    currentMode === "ema_entry" ? renderEmaRows(rows) :
    currentMode === "rebound" ? renderReboundRows(rows) :
    currentMode === "breakout"
      ? renderBreakoutRows(rows)
      : renderMomentumRows(rows);
}

function applySearchAndSort() {
  const keyword =
    (searchInput.value || "")
      .trim()
      .toLowerCase();

  filteredRows =
    allRows.filter(
      row => {
        if (isExcluded(row)) return false;
        if (currentMode==="ema_entry" && ((emaSetupFilter.value && row.setup!==emaSetupFilter.value)||(emaStatusFilter.value && row.entry!==emaStatusFilter.value))) return false;
        if (!keyword) {
          return true;
        }

        const symbol =
          String(
            row.symbol || ""
          ).toLowerCase();

        const company =
          String(
            row.company || ""
          ).toLowerCase();

        return (
          symbol.includes(keyword) ||
          company.includes(keyword)
        );
      }
    );

  filteredRows =
    sortRows(
      filteredRows,
      currentSort
    );

  renderTable(
    filteredRows
  );
}

function updateModeUI() {
  tabs.forEach(
    tab => {
      tab.classList.toggle(
        "active",
        tab.dataset.mode === currentMode
      );
    }
  );

  emaSetupFilter.classList.toggle("hidden",currentMode!=="ema_entry");
  emaStatusFilter.classList.toggle("hidden",currentMode!=="ema_entry");
  if (currentMode === "ema_entry") {
    subtitle.textContent = "EMA 收窄突破與強勢回調｜日線訊號、強勢／入場評分";
    tableTitle.textContent = "EMA 入場候選股";
    tableHint.textContent = "按狀態及入場評分排序；正距觸發表示尚未突破；負數表示已超過觸發價。READY 僅為收市確認訊號，並非買入指令。";
  } else if (currentMode === "rebound") {
    subtitle.textContent = "抗跌反彈｜支撐確認、短炒適合度（試驗版）";
    tableTitle.textContent = "抗跌反彈候選股";
    tableHint.textContent = "READY：個股回調後反彈確認；SETUP：已測試支撐；WATCH：觀察中；FAILED：所選支撐失守。短炒評分只作候選排序，並非勝率或買賣指令。";
  } else if (
    currentMode === "breakout"
  ) {
    const rules = getRules();
    const breakoutWindow = Number(rules.breakout_window_days ?? 60);
    const holdDays = Number(rules.hold_days ?? 10);
    const holdRequired = Number(rules.hold_required_days ?? 7);
    const maDays = Number(rules.ma_days ?? 200);

    subtitle.textContent =
      `突破蓄勢｜${breakoutWindow}日內突破舊3年高位、MA${maDays}、高位企穩及成交額`;

    tableTitle.textContent =
      "突破蓄勢候選股";

    tableHint.textContent =
      `重點：最近${breakoutWindow}個交易日內至少1日收市突破舊頂，而且最近${holdDays}個交易日中至少${holdRequired}日收市企穩舊頂以上。`;

  } else {

    subtitle.textContent =
      "短炒強勢股｜市值、5日/20日跑贏 SPY、貼近 52 週高位";

    tableTitle.textContent =
      "符合條件股票";

    tableHint.textContent =
      "";
  }

  setSortOptions();

  renderSummary();

  renderRules();

  renderTableHead();

  allRows =
    getModeRows();

  applySearchAndSort();
}

async function loadData() {
  try {
    const response =
      await fetch(
        `results.json?t=${Date.now()}`,
        {
          cache: "no-store"
        }
      );

    if (!response.ok) {
      throw new Error(
        `HTTP ${response.status}`
      );
    }

    dataStore =
      await response.json();

    updateModeUI();

  } catch (error) {

    console.error(
      error
    );

    summaryCard.innerHTML = `
      <div class="summary-label">
        載入失敗
      </div>

      <div class="summary-updated">
        請稍後再試
      </div>
    `;

    rulesCard.innerHTML = `
      <div class="rules-title">
        目前條件
      </div>

      <div class="rules-extra">
        未能讀取 results.json
      </div>
    `;

    resultsBody.innerHTML =
      "";

    emptyState.classList.remove(
      "hidden"
    );

    countText.textContent =
      "顯示 0 隻";
  }
}

tabs.forEach(
  tab => {
    tab.addEventListener(
      "click",
      () => {
        currentMode =
          tab.dataset.mode;

        searchInput.value =
          "";

        updateModeUI();
      }
    );
  }
);

emaSetupFilter.addEventListener("change",applySearchAndSort);
emaStatusFilter.addEventListener("change",applySearchAndSort);

searchInput.addEventListener(
  "input",
  applySearchAndSort
);

sortSelect.addEventListener(
  "change",
  () => {
    currentSort =
      sortSelect.value;

    applySearchAndSort();
  }
);

loadData();
