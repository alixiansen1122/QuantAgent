"""Optional CPU trainers have no network dependency or native imports in the app."""
from importlib.util import find_spec
import json
import math
import subprocess
import sys
import unittest
from types import SimpleNamespace
from unittest.mock import patch

import quantlab as q
from market import SafeError
from test_quantlab import sample


class BoosterBoundary(unittest.TestCase):
    def setUp(self):
        self.rows=[sample(i) for i in range(q.N)]
        self.rates=[None]*q.N
        self.p=q.settings({"count":200})
        db=patch.object(q.log,"DB",None)
        db.start()
        self.addCleanup(db.stop)

    def test_default_and_legacy_settings_do_not_launch_workers(self):
        self.assertEqual(self.p["booster"],"builtin")
        old=dict(self.p)
        old.pop("booster")
        with patch("quantlab.subprocess.run") as run:
            self.assertEqual(q.signals(self.rows,self.rates,old)["model"],
                             q.signals(self.rows,self.rates,self.p)["model"])
            run.assert_not_called()

    def test_reject_foreign_models_and_unknown_names(self):
        for p in ({"booster":"shell"},{"booster":{}},{"model":"path"},{"trees":[]}):
            with self.assertRaises(SafeError):
                q.settings(p)
        with self.assertRaises(SafeError):
            q.handle({"action":"forward","model":[0,[]]})

    def test_only_training_rows_pass_to_isolated_process(self):
        result=SimpleNamespace(returncode=0,stdout=b"[[0,[[1,0,0.01,-0.01]]],0]")
        with patch("quantlab.subprocess.run",return_value=result) as run:
            p=dict(self.p,booster="lightgbm")
            out=q.signals(self.rows,self.rates,p)
            q.audit(self.rows,self.rates,p,out)
            self.assertEqual(run.call_count,1)
            args,opts=run.call_args
            self.assertEqual(args[0][-2:],["--train","lightgbm"])
            self.assertEqual(opts["env"]["OMP_NUM_THREADS"],"1")
            self.assertNotIn("QA_GATE",opts["env"])
            samples=json.loads(opts["input"])
            cut=out["cut"]
            self.assertEqual(len(samples),(cut-21)*q.N)
            self.assertEqual(len(samples[0][0]),4)
            self.assertEqual(samples[-1][1],self.rows[-1][cut-1][4]/self.rows[-1][cut-1][1]-1)

    def test_failure_timeout_and_unsound_output_do_not_silently_fallback(self):
        for r in (SimpleNamespace(returncode=22), SimpleNamespace(returncode=1),
                  SimpleNamespace(returncode=0,stdout=b"[[0,[[5,0,0,0]]],0]")):
            with patch("quantlab.subprocess.run",return_value=r),self.assertRaisesRegex(SafeError,"内置 GBDT"):
                q.native_fit("xgboost",[([1,2,3,4],.01)])
        with patch("quantlab.subprocess.run",side_effect=subprocess.TimeoutExpired("train",25)),self.assertRaisesRegex(SafeError,"超时"):
            q.native_fit("lightgbm",[([1,2,3,4],.01)])

    def check_backend(self,name):
        before=set(sys.modules)
        p=dict(self.p,booster=name)
        report,model=q.study(self.rows,self.rates,p)
        self.assertEqual(report["model"]["booster"],name)
        self.assertEqual(report["model"]["train"],714)
        self.assertEqual(report["model"]["test"],360)
        self.assertTrue(0<len(model[1])<=18)
        self.assertTrue(math.isfinite(report["model"]["mae"]))
        self.assertNotEqual(report["model"]["mae"],report["model"]["zeroMae"])
        self.assertLess(len(json.dumps(model,allow_nan=False)),16384)
        frozen=json.loads(json.dumps(model))
        cut=int(len(self.rows[0])*.7)
        for series in self.rows:
            for bar in series[cut:]:
                bar[1:5]=[price*1.12 for price in bar[1:5]]
        check=q.signals(self.rows,self.rates,p)
        self.assertEqual(check["model"],frozen)
        with patch("quantlab.native_fit",side_effect=AssertionError("retrained")):
            cached=q.signals(self.rows,self.rates,p,model=frozen)
        self.assertEqual(cached["forecasts"],check["forecasts"])
        self.assertFalse({"numpy","lightgbm","xgboost"} & (set(sys.modules)-before))

    @unittest.skipUnless(find_spec("lightgbm"),"optional LightGBM not installed")
    def test_real_lightgbm_export_and_frozen_holdout(self):
        self.check_backend("lightgbm")

    @unittest.skipUnless(find_spec("xgboost"),"optional XGBoost not installed")
    def test_real_xgboost_export_and_frozen_holdout(self):
        self.check_backend("xgboost")
