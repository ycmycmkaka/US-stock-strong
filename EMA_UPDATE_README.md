# US Stock Strong — EMA Entry Scanner V1

Base repository: `ycmycmkaka/US-stock-strong`, snapshot commit `6ff15fc7d2197e0bd4bdddabc9f52eb70c1eb55f` (2026-12-29).

## Installation

The seven source files in this ZIP are complete replacements or additions, not snippets.
Upload them together into the repository root (not a subfolder):
- Replace `config.json`, `update_data.py`, `index.html`, `script.js`, `style.css`.
- Add `ema_entry.py` and `test_ema_entry.py`.
- This README is documentation only; uploading it is optional.

Do not replace `results.json`, `rebound.py`, `requirements.txt`, or the existing workflows. The existing **Update stock monitor** action already invokes `python update_data.py`. Run it manually once after deploying all seven files and check the EMA entry count and benchmark date in the logs; GitHub Pages will use the newly generated results.json.

If the repository has changed since the base commit, compare the files first instead of overwriting newer work.

## New rules

- New EMA mode only: last completed daily close × volume >= USD 100M. Existing 10-day average threshold on breakout/rebound is untouched. Daily dollar volume is an estimate using close × volume.
- All eligible stocks with valid 253-session history and exact benchmark dates are ranked before setup selection. Weighted relative price returns: 40% 63-day, and 20% each 126/189/252-day. Keep RS percentile >= 80 and nonnegative 20/60-session relative return. No new market-cap threshold.
- Compression: past 10 completed days before signal day minimum 9/21/50 EMA spread <=3%, previous 20 sessions high/low range <=12%, rising short EMAs, nonnegative 50 EMA slope; trigger is previous 20-session high; support is previous 20-session low; READY requires close above trigger and RVOL >=1.5.
- Pullback: 9>21>50 EMA and rising 50 EMA; previous 5 sessions test 9/21 EMA within 1.5%, closes stay within 2% below 21 EMA, pullback from prior 20-day peak >=3%; trigger is prior 3-session high; support is prior 5-session low; READY requires close above trigger and RVOL >=1.0. Lower pullback volume improves the score, not a hard gate.
- Stop reference = structural support minus 0.25 Wilder ATR(14). Planned entry reference = max(signal close, trigger). Risk distance calculated from planned entry; >7.5% produces WAIT. More than 3% above trigger also produces WAIT. WATCH includes within 3% below trigger or already above trigger without volume confirmation.
- Separate strength and entry scores (0–100) are experimental rankings, not probabilities.
- Market context is SPY 50 EMA direction and position, not a hard gate. If run before 16:00 New York, the new EMA mode excludes the current date from benchmark history. It requires stock rows matching the benchmark sessions; it reports the actual signal date, but cannot guarantee that the vendor has already published the most recent completed session.

## Checks

Run `python -m unittest -v test_ema_entry.py` and `node --check script.js`. Eight synthetic-data unit tests passed, as did Python compilation and mocked DOM tests for four tabs, filtering and exclusion. Actual browser rendering was not checked in the executor because the Chromium binary was unavailable. Live Yahoo historical download, full market run, GitHub deployment, and historical profitability backtest have not been performed.

No earnings-gap setup or auto-order submission is in this version. The thresholds are proposed research defaults, not verified Martin Luk parameters or trading guarantees.
