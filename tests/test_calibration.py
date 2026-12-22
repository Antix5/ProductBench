import json
import unittest
from pathlib import Path

from judge_calibration import agreement, reference


class CalibrationTests(unittest.TestCase):
    def test_reference(self):
        cases = reference(json.loads(Path("BENCHMARK_RESULTS.json").read_text()))
        self.assertEqual(len(cases), 60)
        self.assertEqual(len(set(prompt for prompt, _ in cases)), 60)
        expected = [0] * 20 + [0.5] * 20 + [1] * 20
        self.assertEqual(agreement(cases, expected)["mae"], 0)
        self.assertAlmostEqual(agreement(cases, [1] * 60)["bias"], 0.5)
        with self.assertRaises(ValueError):
            agreement(cases, expected[:-1])
