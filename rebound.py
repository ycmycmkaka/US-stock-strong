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
        c, low, volume = r.get("close"), r.get("low"), r.get("volume")
        if all(finite(x) for x in (c, low, volume)) and 0 < float(low) <= float(c) and float(volume) >= 0:
            bars[d] = (float(c), float(low), float(volume))
    dates = market["dates"]
    required = dates[-505:]
    if any(d not in bars for d in required):
        return None
    closes = [bars[d][0] for d in required]
    lows = [bars[d][1] for d in required]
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

    # Prior horizontal support: at least two separated swing lows near one another.
    pivots = [(i, lows[i]) for i in range(len(lows)-80, len(lows)-7)
              if lows[i] == min(lows[i-3:i+4])]
    supports = [(f"MA{n}", ma[n]) for n in (50, 100, 200)]
    for j, (i, level) in enumerate(pivots):
        similar = [v for k, v in pivots[:j] if i-k >= 5 and abs(pct(v, level)) <= 2]
        if similar:
            supports.append(("前期平台", fmean([level] + similar)))
    possible = []
    touch = rules["support_touch_pct"]
    for label, level in supports:
        distance = pct(close, level)
        if distance < -rules["failed_distance_pct"] or distance > rules["watch_distance_pct"]:
            continue
        # MA touch uses its value at each historical session, not today's MA.
        recent_low_offsets = []
        for offset in range(0, 7):
            end = len(closes)-offset
            day_level = fmean(closes[end-int(label[2:]):end]) if label.startswith("MA") else level
            recent_low_offsets.append(pct(lows[end-1], day_level))
        touched = any(-rules["failed_distance_pct"] <= x <= touch for x in recent_low_offsets)
        broken = distance < -touch
        if broken:
            if not touched:
                continue
            status = "FAILED"
        elif distance < 0:
            status = "WATCH"
        elif not touched or distance > rules["support_distance_pct"]:
            status = "WATCH"
        elif (close > ma[10] and close > max(closes[-4:-1])
              and min(lows[-3:]) >= min(lows[-7:-3])
              and market["recovery_pct"] >= rules["market_rebound_min_pct"]):
            status = "READY"
        else:
            status = "SETUP"
        possible.append((status, label, level, distance))
    if not possible:
        return None
    # Prefer confirmed support, then nearest; flag failed only if no intact support.
    priorities = {"READY": 0, "SETUP": 1, "WATCH": 2, "FAILED": 3}
    status, label, level, distance = min(possible, key=lambda v: (priorities[v[0]], abs(v[3])))
    return {
        "symbol": symbol, "company": info.get("shortName") or info.get("longName") or symbol,
        "exchange": info.get("exchangeName") or info.get("fullExchangeName") or "",
        "market_cap": float(cap), "recent_close": round(close, 2),
        "entry": status, "support_type": label, "support_price": round(level, 2),
        "support_distance_pct": round(distance, 2),
        "correction_return_pct": round(correction, 2),
        "correction_worst_pct": round(worst, 2),
        "correction_rs_pct": round(correction-market["drawdown_pct"], 2),
        "return_1y_pct": round(returns["252"], 2),
        "return_2y_pct": round(returns["504"], 2),
        "rs_1y_pct": round(rs["252"], 2), "rs_2y_pct": round(rs["504"], 2),
        "ma200": round(ma[200], 2), "avg_dollar_volume_10d": round(dv, 2)
    }
