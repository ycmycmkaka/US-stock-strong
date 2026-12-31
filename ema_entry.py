"""Experimental daily EMA entry scanner. Signals use completed sessions only."""
import math
import pandas as pd

DEFAULTS = {
    "strategy_version": 1,
    "daily_dollar_volume_min": 100_000_000,
    "rs_percentile_min": 80,
    "compression_max_pct": 3.0,
    "compression_lookback": 10,
    "base_days": 20,
    "base_range_max_pct": 12.0,
    "breakout_rvol_min": 1.5,
    "pullback_rvol_min": 1.0,
    "pullback_min_pct": 3.0,
    "pullback_touch_pct": 1.5,
    "watch_trigger_distance_pct": 3.0,
    "max_extension_pct": 3.0,
    "max_stop_distance_pct": 7.5,
    "atr_stop_buffer": 0.25,
}
ORDER = {"READY": 0, "WATCH": 1, "WAIT": 2}


def pct(a, b):
    return (a / b - 1) * 100


def clip(x):
    return max(0.0, min(1.0, float(x)))


def config_rules(rules):
    return {**DEFAULTS, **(rules or {})}


def benchmark_context(history):
    df = history.copy()
    if not {"date", "close"}.issubset(df.columns):
        raise ValueError("Benchmark lacks date/close")
    df["date"] = pd.to_datetime(df["date"], utc=True).dt.strftime("%Y-%m-%d")
    df["close"] = pd.to_numeric(df["close"], errors="coerce")
    df = df.dropna(subset=["date", "close"]).query("close > 0").drop_duplicates("date", keep="last").sort_values("date")
    if len(df) < 253:
        raise ValueError("Benchmark needs 253 completed sessions")
    c = df.close
    ema = c.ewm(span=50, adjust=False).mean()
    above = c.iloc[-1] > ema.iloc[-1]
    rising = ema.iloc[-1] > ema.iloc[-6]
    return {"status": "ok", "latest_date": df.date.iloc[-1],
            "dates": df.date.tolist(), "closes": c.tolist(),
            "trend": "BULLISH" if above and rising else "BEARISH" if not above and not rising else "NEUTRAL",
            "ema50": round(float(ema.iloc[-1]), 2)}


def public_context(ctx):
    return {k: v for k, v in ctx.items() if k not in ("dates", "closes")}


def candidate(symbol, info, history, rules, market):
    """Build metrics for every liquid eligible stock before percentile ranking."""
    r = config_rules(rules)
    if market.get("status") != "ok" or info.get("quoteType") not in (None, "", "EQUITY"):
        return None
    cols = ["open", "high", "low", "close", "volume"]
    if not {"date", *cols}.issubset(history.columns):
        return None
    df = history[["date", *cols]].copy()
    df["date"] = pd.to_datetime(df["date"], utc=True).dt.strftime("%Y-%m-%d")
    df = df.drop_duplicates("date", keep="last").set_index("date").sort_index()
    # Same completed market sessions for every stock. Missing recent bars
    # invalidate the signal; do not forward-fill or compare mismatched dates.
    df = df.reindex(market["dates"])
    df = df[cols].apply(pd.to_numeric, errors="coerce")
    valid = (df.notna().all(axis=1) & df["low"].gt(0) &
             df["high"].ge(df[["open", "close", "low"]].max(axis=1)) &
             df["low"].le(df[["open", "close"]].min(axis=1)) & df.volume.ge(0))
    if len(df) < 253 or not valid.iloc[-253:].all():
        return None
    # Discard any early incomplete span before initializing EMA.
    last_bad = (~valid).to_numpy().nonzero()[0]
    if len(last_bad):
        df = df.iloc[last_bad[-1]+1:]
    c, h, l, v = (df[k] for k in ("close", "high", "low", "volume"))
    p = float(c.iloc[-1])
    dv = p * float(v.iloc[-1])
    if not math.isfinite(dv) or dv < r["daily_dollar_volume_min"]:
        return None
    avg_dv = float((c*v).iloc[-10:].mean())
    base_vol = float(v.iloc[-21:-1].mean())
    if base_vol <= 0:
        return None
    rvol = float(v.iloc[-1])/base_vol
    e = pd.DataFrame({n: c.ewm(span=n, adjust=False).mean() for n in (9,21,50,150)})
    now = e.iloc[-1]
    slope = {n: pct(now[n], e[n].iloc[-6]) for n in e.columns}
    spread = (e[[9,21,50]].max(axis=1)/e[[9,21,50]].min(axis=1)-1)*100
    min_spread = float(spread.iloc[-r["compression_lookback"]-1:-1].min())
    true_range = pd.concat([h-l, (h-c.shift()).abs(), (l-c.shift()).abs()], axis=1).max(axis=1)
    tr = true_range.iloc[1:]
    atr = float(tr.iloc[:14].mean())
    for x in tr.iloc[14:]:
        atr = (13*atr + float(x))/14
    if not math.isfinite(atr) or atr <= 0:
        return None
    b = market["closes"]
    rs = {n: pct(p,float(c.iloc[-n-1]))-pct(b[-1],b[-n-1]) for n in (20,60,63,126,189,252)}
    rs_raw = sum(w*rs[n] for n,w in ((63,.4),(126,.2),(189,.2),(252,.2)))
    high_distance = (1-p/float(h.iloc[-252:].max()))*100
    # Trend tiers are descriptive, independent of the entry shape.
    if p>now[50]>now[150] and slope[50]>0 and slope[150]>0:
        tier = "PILLAR" if now[9]>now[21]>now[50] and high_distance<=10 else "LEADING"
    elif p>now[150] and slope[50]>=0:
        tier = "EMERGING"
    else:
        tier = "LAGGING"

    def make_setup(kind, trigger, support, support_type, volume_min, shape, valid_structure=True):
        # Confirmation is a daily CLOSE above a previously observable high.
        # A WATCH signal has not crossed the trigger. READY is not a trade.
        planned = max(p, trigger)
        stop = support - r["atr_stop_buffer"]*atr
        if stop <= 0 or stop >= planned or support >= planned:
            return None
        to_trigger = pct(trigger,p)
        extension = max(0.0,pct(p,trigger))
        risk = (1-stop/planned)*100
        touched = p>trigger
        structure = valid_structure and float(l.iloc[-1])>=support and p>support
        risk_ok = risk <= r["max_stop_distance_pct"]
        extended = extension > r["max_extension_pct"]
        if not structure:
            status, reason = "WAIT", "結構支撐失守"
        elif not risk_ok:
            status, reason = "WAIT", "結構止蝕距離過大"
        elif extended:
            status, reason = "WAIT", "突破後延伸過大"
        elif touched and rvol>=volume_min:
            status, reason = "READY", "收市突破＋成交量確認"
        elif touched:
            status, reason = "WATCH", "已突破但成交量未確認"
        elif to_trigger<=r["watch_trigger_distance_pct"]:
            status, reason = "WATCH", "接近突破觸發價"
        else:
            status, reason = "WAIT", "距離突破觸發價較遠"
        parts = {
            "shape": 30*clip(shape),
            "risk": 25*clip(1-risk/(2*r["max_stop_distance_pct"])),
            "confirmation": 20 if touched and structure else 10*clip(1-max(0,to_trigger)/r["watch_trigger_distance_pct"]),
            "volume": 15*clip(rvol/volume_min),
            "extension": 10*clip(1-extension/r["max_extension_pct"]),
        }
        return {"setup": kind,"entry":status,"reason":reason,
                "entry_score":round(sum(parts.values()),1),
                "entry_score_parts":{k:round(x,1) for k,x in parts.items()},
                "trigger_price":round(trigger,2),"planned_entry_price":round(planned,2),
                "support_price":round(support,2),"support_type":support_type,
                "support_distance_pct":round(pct(p,support),2),
                "trigger_distance_pct":round(to_trigger,2),
                "stop_price":round(stop,2),"stop_distance_pct":round(risk,2),
                "extension_pct":round(extension,2)}

    setups = []
    base = df.iloc[-r["base_days"]-1:-1]
    base_range = pct(float(base.high.max()),float(base.low.min()))
    if (min_spread<=r["compression_max_pct"] and base_range<=r["base_range_max_pct"]
        and slope[9]>0 and slope[21]>0 and slope[50]>=0 and p>max(now[9],now[21])):
        support = float(base.low.min())
        setup = make_setup("EMA_COMPRESSION",float(base.high.max()),support,"整固區低位",
                           r["breakout_rvol_min"], .5+.25*clip(1-min_spread/r["compression_max_pct"])+.25*clip(1-base_range/r["base_range_max_pct"]))
        if setup: setups.append(setup)
    # Prior 5 complete days must touch a rising short EMA and pull back
    # from a prior 20-day high; today's bar cannot define its own trigger.
    recent = df.iloc[-6:-1]
    peak = float(h.iloc[-21:-1].max())
    support = float(recent.low.min())
    drawdown = (1-support/peak)*100
    low_touch = any(abs(pct(float(l.loc[d]),float(e.loc[d,n])))<=r["pullback_touch_pct"]
                    for d in recent.index for n in (9,21))
    held = bool((recent.close>=e[21].loc[recent.index]*.98).all())
    dry = float(recent.volume.mean()) <= float(v.iloc[-26:-6].mean())
    if (now[9]>now[21]>now[50] and slope[50]>0 and p>now[21] and low_touch and held
            and drawdown>=r["pullback_min_pct"] and support>float(e[50].iloc[-1])):
        setup = make_setup("TREND_PULLBACK",float(recent.high.iloc[-3:].max()),support,"最近5日回調低位",
                           r["pullback_rvol_min"], .75+.25*float(dry))
        if setup: setups.append(setup)

    return {"symbol":symbol,"company":info.get("shortName") or info.get("longName") or symbol,
            "recent_close":round(p,2),"date":market["latest_date"],"daily_dollar_volume":round(dv,0),
            "avg_dollar_volume_10d":round(avg_dv,0),"rs_20d_pct":round(rs[20],2),"rs_60d_pct":round(rs[60],2),
            "rs_raw":rs_raw,"rs_20d_raw":rs[20],"rs_60d_raw":rs[60],"trend":tier,"high_distance_pct":round(high_distance,2),
            "ema9":round(float(now[9]),2),"ema21":round(float(now[21]),2),"ema50":round(float(now[50]),2),"ema150":round(float(now[150]),2),
            "ema_spread_pct":round(float(spread.iloc[-1]),2),"recent_min_ema_spread_pct":round(min_spread,2),
            "atr_pct":round(100*atr/p,2),"rvol":round(rvol,2),"setups":setups}


def rank_candidates(candidates, rules):
    """Rank against all eligible liquid names, not just matching setups."""
    r = config_rules(rules)
    if not candidates:
        return []
    ranks = pd.Series([x["rs_raw"] for x in candidates]).rank(method="average",pct=True)*100
    out = []
    for x,rank in zip(candidates,ranks):
        if rank<r["rs_percentile_min"] or x["rs_20d_raw"]<0 or x["rs_60d_raw"]<0 or x["trend"]=="LAGGING":
            continue
        strength = (rank*.35 + 10*clip(x["rs_20d_raw"]/10) + 10*clip(x["rs_60d_raw"]/20)
                    + {"PILLAR":20,"LEADING":17,"EMERGING":10}[x["trend"]]
                    + 15*clip(1-x["high_distance_pct"]/30) + 10*clip(x["daily_dollar_volume"]/500_000_000))
        base = {k:v for k,v in x.items() if k not in ("rs_raw","rs_20d_raw","rs_60d_raw","setups")}
        for s in x["setups"]:
            out.append({**base,**s,"rs_percentile":round(rank,1),"strength_score":round(strength,1)})
    return sorted(out,key=lambda x:(ORDER[x["entry"]],-x["entry_score"],-x["strength_score"],x["symbol"],x["setup"]))
