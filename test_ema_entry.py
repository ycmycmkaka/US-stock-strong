import unittest
import copy
import json
import numpy as np
import pandas as pd
from ema_entry import benchmark_context, candidate, rank_candidates

DATES=pd.bdate_range("2024-01-01",periods=300)
MARKET=benchmark_context(pd.DataFrame({"date":DATES,"close":np.linspace(100,105,300)}))

def bars(closes, latest_volume=4e6):
    c=np.asarray(closes,float)
    vol=np.full(len(c),2e6);vol[-1]=latest_volume
    return pd.DataFrame({"date":DATES,"open":c,"high":c*1.005,"low":c*.995,"close":c,"volume":vol})

def compression(last=103,volume=4e6):
    return bars(np.r_[np.linspace(70,100,230),np.linspace(100,101,69),last],volume)

def classify(data, rules=None):
    return candidate("TEST",{"quoteType":"EQUITY"},data,rules or {},MARKET)

class EntryTests(unittest.TestCase):
    def test_confirmed_compression(self):
        a=classify(compression())
        r=a["setups"][0]
        self.assertEqual((r["setup"],r["entry"]),("EMA_COMPRESSION","READY"))
        self.assertAlmostEqual(r["trigger_price"],101.5,places=2)
        self.assertGreater(r["stop_distance_pct"],0)
        self.assertLess(r["stop_price"],r["support_price"])

    def test_volume_missing_confirmation(self):
        r=classify(compression(volume=2e6))["setups"][0]
        self.assertEqual(r["entry"],"WATCH")
        self.assertIn("成交量",r["reason"])

    def test_near_trigger(self):
        r=classify(compression(last=101.3))["setups"][0]
        self.assertEqual(r["entry"],"WATCH")
        self.assertGreater(r["trigger_distance_pct"],0)

    def test_extension_and_risk(self):
        r=classify(compression(last=106))["setups"][0]
        self.assertEqual(r["entry"],"WAIT")
        r=classify(compression(),{"max_stop_distance_pct":1})["setups"][0]
        self.assertEqual(r["entry"],"WAIT")

    def test_exact_liquidity(self):
        b=compression()
        b.loc[b.index[-1],"volume"]=100000000/103
        self.assertIsNotNone(classify(b))
        b.loc[b.index[-1],"volume"]-=1
        self.assertIsNone(classify(b))

    def test_no_stale_or_etf_or_missing(self):
        b=compression()
        self.assertIsNone(classify(b.iloc[:-1]))
        self.assertIsNone(classify(b.drop(index=290)))
        self.assertIsNone(candidate("ETF",{"quoteType":"ETF"},b,{},MARKET))
        b.loc[299,"low"]=np.nan
        self.assertIsNone(classify(b))

    def test_pullback_without_compression(self):
        c=np.r_[np.linspace(50,100,280),[101,102,103,104,105,106,107,108,109,110,111,112,111,110,109,108,107,108,109,111]]
        r=classify(bars(c,2e6))
        self.assertGreater(r["recent_min_ema_spread_pct"],3)
        self.assertIn(("TREND_PULLBACK","READY"),[(x["setup"],x["entry"]) for x in r["setups"]])

    def test_rank_full_pool_and_json(self):
        top=classify(compression())
        rows=[]
        for i in range(1,5):
            other=copy.deepcopy(top);other["rs_raw"]-=i;other["symbol"]=f"B{i}";other["setups"]=[]
            rows.append(other)
        ranked=rank_candidates([top,*rows],{})
        self.assertEqual(ranked[0]["rs_percentile"],100)
        self.assertEqual(ranked[0]["symbol"],"TEST")
        json.dumps(ranked,allow_nan=False)
        top["rs_20d_raw"]=-.001
        self.assertEqual(rank_candidates([top,*rows],{}),[])

if __name__=="__main__":
    unittest.main()
