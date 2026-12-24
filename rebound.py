"""Independent, close-based relative strength rebound scanner."""
import math
from statistics import fmean


def finite(value):
    try:
        return math.isfinite(float(value))
    except (ValueError, TypeError):
        return False


def pct(a, b):
    return (a / b - 1) * 100


def build_market_context(prices, rules):
    """Find most recent >= min drawdown episode; use only observed sessions."""
    prices = sorted((str(d)[:10], float(p)) for d, p in prices
                    if finite(p) and float(p) > 0)
    prices = sorted(dict(prices).items())
    context = {"status": "insufficient_history", "dates": [], "returns": {}}
    if len(prices) < 505:
        return context
    dates, closes = zip(*prices)
    context["dates"] = list(dates)
    context["returns"] = {str(n): pct(closes[-1], closes[-1-n]) for n in (63, 126, 252, 504)}
    n = int(rules["market_lookback_days"])
    minimum = float(rules["market_min_drawdown_pct"])
    start = max(0, len(closes) - n)
    peak = trough = start
    episodes = []
    for i in range(start + 1, len(closes)):
        if closes[i] >= closes[peak]:
            if pct(closes[trough], closes[peak]) <= -minimum:
                episodes.append((peak, trough))
            peak = trough = i
        elif closes[i] < closes[trough]:
            trough = i
    if pct(closes[trough], closes[peak]) <= -minimum:
        episodes.append((peak, trough))
    if not episodes:
        context["status"] = "no_correction"
        return context
    peak, trough = episodes[-1]
    context.update(status="ok", peak_date=dates[peak], trough_date=dates[trough],
                   latest_date=dates[-1], drawdown_pct=pct(closes[trough], closes[peak]),
                   recovery_pct=pct(closes[-1], closes[trough]))
    return context


def public_market_context(context):
    return {k: v for k, v in context.items() if k != "dates"}


def clamp(value, low, high):
    return max(low, min(high, value))


def atr14_pct(closes, highs, lows):
    """Wilder ATR(14), as a percentage of the last close."""
    tr = [max(highs[i] - lows[i], abs(highs[i] - closes[i-1]),
              abs(lows[i] - closes[i-1])) for i in range(1, len(closes))]
    if len(tr) < 14:
        return None
    atr = fmean(tr[:14])
    for value in tr[14:]:
        atr = (atr * 13 + value) / 14
    return 100 * atr / closes[-1]


def overhead_resistance(dates, closes, highs, lows):
    """Nearest confirmed overhead swing high in observed 505 sessions.

    A pivot needs 3 completed sessions on each side and a subsequent
    >=3% pullback within at most 10 observed sessions. Never use future bars.
    A new observed high is NOT necessarily an all-time high.
    """
    close = closes[-1]
    if len(closes) < 505:
        return "insufficient", None, None, None
    if close >= max(highs[:-1]):
        return "observed_high", None, None, None
    candidates = []
    for i in range(3, len(highs)-3):
        h = highs[i]
        if h <= close or h != max(highs[i-3:i+4]):
            continue
        if -pct(min(lows[i+1:min(i+11,len(lows))]), h) >= 3:
            candidates.append((h, i))
    if not candidates:
        return "unconfirmed", None, None, None
    level, i = min(candidates, key=lambda item: (item[0], -item[1]))
    return "confirmed", level, pct(level, close), dates[i]


def short_trade_metrics(required, closes, highs, lows, bars, market, rs, status, support_distance):
    """Independent ranking only; never changes original eligibility or Entry."""
    close = closes[-1]
    rebound_rs = pct(close, bars[market["trough_date"]][0]) - market["recovery_pct"]
    atr = atr14_pct(closes, highs, lows)
    res_status, res_price, upside, res_date = overhead_resistance(required, closes, highs, lows)
    prior_vol = fmean(bars[d][2] for d in required[-21:-1])
    rvol = bars[required[-1]][2] / prior_vol if prior_vol > 0 else None
    mean_rs = fmean([rs["252"], rs["504"]])

    a = clamp(rebound_rs * 2.5, 0, 25)
    b = clamp(upside / 22 * 25, 0, 25) if upside is not None else (20 if res_status == "observed_high" else 12.5)
    if atr is None:
        c = 10  # unavailable: neutral, not evidence of suitable volatility
    elif atr < 2:
        c = clamp((atr - 1) * 20, 0, 20)
    elif atr <= 4:
        c = 20
    else:
        c = clamp((6 - atr) * 10, 0, 20)
    proximity = clamp(6 - math.ceil(max(1, support_distance)), 0, 5) if 0 <= support_distance <= 5 else 0
    d = {"READY": 10, "SETUP": 5, "WATCH": 0, "FAILED": 0}[status] + proximity
    if rvol is None:
        e = 5
    elif rvol <= 0.8:
        e = 0
    elif rvol < 1:
        e = (rvol - 0.8) * 15
    elif rvol <= 1.2:
        e = 3 + (rvol - 1) * 15
    else:
        e = clamp(6 + (rvol - 1.2) / 0.3 * 4, 0, 10)
    f = clamp(mean_rs / 5, 0, 5)
    parts = {k: round(v, 2) for k, v in zip(
        ("rebound", "upside", "atr", "support", "volume", "long_rs"), (a,b,c,d,e,f))}
    return {
        "short_score_version": 1,
        "short_score": round(sum(parts.values()), 2) if status != "FAILED" else None,
        "short_score_parts": parts if status != "FAILED" else None,
        "rebound_rs_pct": round(rebound_rs, 2),
        "atr14_pct": round(atr, 2) if atr is not None else None,
        "relative_volume": round(rvol, 2) if rvol is not None else None,
        "resistance_status": res_status,
        "resistance_price": round(res_price, 2) if res_price is not None else None,
        "resistance_date": res_date,
        "resistance_upside_pct": round(upside, 2) if upside is not None else None,
        "stop_7_5_price": round(close * 0.925, 2),
        "target_22_price": round(close * 1.22, 2),
    }


def build_rebound_row(symbol, info, records, rules, market):
    if market.get("status") != "ok":
        return None
    cap = info.get("marketCap")
    if not finite(cap) or float(cap) < rules["market_cap_min"]:
        return None
    # Use exactly the benchmark's trading dates; do not forward-fill missing bars.
    bars = {}
    for r in records:
        d = str(r.get("date"))[:10]
        c, low, volume, high = r.get("close"), r.get("low"), r.get("volume"), r.get("high")
        if all(finite(x) for x in (c, low, volume, high)) and 0 < float(low) <= float(c) <= float(high) and float(volume) >= 0:
            bars[d] = (float(c), float(low), float(volume), float(high))
    dates = market["dates"]
    required = dates[-505:]
    if any(d not in bars for d in required):
        return None
    closes = [bars[d][0] for d in required]
    lows = [bars[d][1] for d in required]
    highs = [bars[d][3] for d in required]
    close = closes[-1]
    returns = {str(n): pct(close, closes[-1-n]) for n in (63, 126, 252, 504)}
    rs = {k: v - market["returns"][k] for k, v in returns.items()}
    if rs["252"] < rules["long_rs_min_pct"] or rs["504"] < rules["long_rs_min_pct"]:
        return None
    peak, trough = market["peak_date"], market["trough_date"]
    interval = [d for d in dates if peak <= d <= trough]
    if any(d not in bars for d in interval):
        return None
    base = bars[peak][0]
    correction = pct(bars[trough][0], base)
    worst = min(0.0, min(pct(bars[d][0], base) for d in interval))
    if worst < market["drawdown_pct"] * rules["max_drawdown_ratio"]:
        return None
    ma = {n: fmean(closes[-n:]) for n in (10, 50, 100, 200)}
    if ma[200] <= fmean(closes[-220:-20]):
        return None
    dv = fmean(bars[d][0] * bars[d][2] for d in required[-10:])
    if dv < rules["avg_dollar_volume_min"]:
        return None

    # Require a recent individual-stock pullback from a prior high, not merely
    # relative outperformance during the market correction.
    lookback = int(rules.get("stock_pullback_lookback_days", 20))
    pullback_min = float(rules.get("stock_pullback_min_pct", 3))
    lookback_start = len(closes) - lookback
    touch_start = len(closes) - 7
    pullbacks = []
    for i in range(touch_start, len(closes)):
        peak_idx = max(range(lookback_start, i), key=lambda j: highs[j])
        pullback = -pct(lows[i], highs[peak_idx])
        if pullback >= pullback_min:
            pullbacks.append((i, peak_idx, pullback))
    if not pullbacks:
        return None

    # Horizontal support and a prior consolidation breakout are distinct.
    pivots = [(i, lows[i]) for i in range(len(lows)-80, touch_start)
              if lows[i] == min(lows[i-3:i+4])]
    supports = [{"label": f"MA{n}", "level": ma[n]} for n in (50, 100, 200)]
    for j, (i, level) in enumerate(pivots):
        similar = [(k, v) for k, v in pivots[:j]
                   if i-k >= 5 and abs(pct(v, level)) <= 2]
        if similar:
            points = similar + [(i, level)]
            supports.append({"label": "水平支撐", "level": fmean(v for k,v in points),
                             "start": required[points[0][0]], "end": required[i],
                             "formed_idx": i})
    platform_days = int(rules.get("platform_days", 15))
    max_range = float(rules.get("platform_range_max_pct", 8))
    flat_max = float(rules.get("platform_flat_max_pct", 2))
    breakout_min = float(rules.get("platform_breakout_min_pct", 1))
    for end in range(len(closes)-80+platform_days, touch_start):
        start = end - platform_days
        bottom, top = min(lows[start:end]), max(highs[start:end])
        width = pct(top, bottom)
        if width > max_range:
            continue
        if abs(pct(fmean(closes[end-5:end]), fmean(closes[start:start+5]))) > flat_max:
            continue
        # Two separated local troughs near the platform floor (within 2%).
        points = [(i,v) for i,v in pivots if start <= i < end and pct(v,bottom) <= 2]
        if not any(j-i >= 5 and abs(pct(v2,v1)) <= 2
                   for i,v1 in points for j,v2 in points if j > i):
            continue
        breakout = next((i for i in range(end, touch_start)
                         if pct(closes[i], top) >= breakout_min), None)
        if breakout is None:
            continue
        supports.append({"label": "前期整固平台", "level": top,
                         "start": required[start], "end": required[end-1],
                         "range_pct": round(width,2), "breakout_date": required[breakout],
                         "formed_idx": breakout})

    possible = []
    touch = rules["support_touch_pct"]
    for support in supports:
        label, level = support["label"], support["level"]
        distance = pct(close, level)
        if distance < -rules["failed_distance_pct"] or distance > rules["watch_distance_pct"]:
            continue
        touches = []
        for i, peak_idx, pullback in pullbacks:
            # The support must already exist before the stock retreats to it.
            if peak_idx < support.get("formed_idx", -1):
                continue
            day_level = fmean(closes[i+1-int(label[2:]):i+1]) if label.startswith("MA") else level
            offset = pct(lows[i], day_level)
            if (-rules["failed_distance_pct"] <= offset <= touch
                    and pct(highs[peak_idx], day_level) >= pullback_min):
                touches.append((i, pullback))
        # For a prior breakout platform, require proof of a post-breakout retest.
        if label == "前期整固平台" and not touches:
            continue
        touch_idx = min(touches, key=lambda p: (lows[p[0]], -p[0]))[0] if touches else None
        tested_pullback = next((p for i,p in touches if i == touch_idx), None)
        broken = distance < -touch
        if broken:
            if touch_idx is None:
                continue
            status = "FAILED"
        elif distance < 0 or touch_idx is None or distance > rules["support_distance_pct"]:
            status = "WATCH"
        elif (touch_idx < len(closes)-1
              and close > ma[10] and close > max(closes[-4:-1])
              and min(lows[touch_idx:]) >= lows[touch_idx]
              and pct(close, lows[touch_idx]) >= rules.get("rebound_min_pct", 1)
              and market["recovery_pct"] >= rules["market_rebound_min_pct"]):
            status = "READY"
        else:
            status = "SETUP"
        possible.append((status, support, distance, touch_idx, tested_pullback))
    if not possible:
        return None
    priorities = {"READY": 0, "SETUP": 1, "WATCH": 2, "FAILED": 3}
    # Prefer equivalent verified platform levels, then nearest support.
    status, support, distance, touch_idx, tested_pullback = min(
        possible, key=lambda v: (priorities[v[0]], 0 if v[1]["label"] == "前期整固平台" else 1,
                                 abs(v[2])))
    label, level = support["label"], support["level"]
    return {
        **short_trade_metrics(required, closes, highs, lows, bars, market, rs, status, distance),
        "symbol": symbol, "company": info.get("shortName") or info.get("longName") or symbol,
        "exchange": info.get("exchangeName") or info.get("fullExchangeName") or "",
        "market_cap": float(cap), "recent_close": round(close, 2),
        "entry": status, "support_type": label, "support_price": round(level, 2),
        "support_distance_pct": round(distance, 2),
        "support_start_date": support.get("start"), "support_end_date": support.get("end"),
        "platform_range_pct": support.get("range_pct"), "platform_breakout_date": support.get("breakout_date"),
        "support_test_date": required[touch_idx] if touch_idx is not None else None,
        "stock_pullback_pct": round(tested_pullback if tested_pullback is not None else max(p for i,j,p in pullbacks), 2),
        "correction_return_pct": round(correction, 2),
        "correction_worst_pct": round(worst, 2),
        "correction_rs_pct": round(correction-market["drawdown_pct"], 2),
        "return_1y_pct": round(returns["252"], 2),
        "return_2y_pct": round(returns["504"], 2),
        "rs_1y_pct": round(rs["252"], 2), "rs_2y_pct": round(rs["504"], 2),
        "ma200": round(ma[200], 2), "avg_dollar_volume_10d": round(dv, 2)
    }
