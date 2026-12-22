import json
import os
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import patch

import httpx
import update_runner as runner


class UpdateTests(unittest.IsolatedAsyncioTestCase):
    def test_cohort(self):
        decisions = [m for m in runner.MODELS.values() if m["effort"] is None]
        self.assertEqual(len(decisions), 10)
        self.assertEqual(len(runner.MODELS), 25)
        base = "mistralai/mistral-5-flash"
        high = runner.chat(base + "-high", "", "")
        self.assertEqual(high["model"], base)
        self.assertEqual(high["reasoning"]["effort"], "high")
        self.assertEqual(runner.chat(base, "", "")["reasoning"]["effort"], "low")
        self.assertLessEqual(max(m["input"] for m in decisions), 0.1)
        self.assertEqual(
            runner.chat("google/gemini-helium", "", "")["reasoning"]["effort"],
            "minimal",
        )

    def test_terra_and_ergo_labels_only(self):
        terra = "openai/gpt-6.1-terra"
        ergo = "amazon/ergo-1.0"
        for model in (terra, ergo):
            self.assertTrue(runner.MODELS[model]["label_only"])
        self.assertEqual(runner.chat(terra, "", "")["reasoning"]["effort"], "none")
        self.assertEqual(runner.chat(ergo, "", "")["reasoning"], {"exclude": True})

    def test_deepseek_effort(self):
        base = "deepseek/deepseek-v4.1-flash-1214"
        low = runner.chat(base + "-low", "", "")
        self.assertEqual(low["model"], base)
        self.assertEqual(low["reasoning"]["effort"], "low")
        self.assertEqual(runner.chat(base, "", "")["reasoning"]["effort"], "none")

    def test_luna_medium(self):
        model = "openai/gpt-6-luna-medium"
        self.assertTrue(runner.MODELS[model]["label_only"])
        payload = runner.chat(model, "", "")
        self.assertEqual(payload["model"], "openai/gpt-6-luna")
        self.assertEqual(payload["reasoning"]["effort"], "medium")

    async def test_luna_low_labels_only(self):
        model = "openai/gpt-6-luna-low"
        payload = runner.chat(model, "", "")
        self.assertEqual(payload["model"], "openai/gpt-6-luna")
        self.assertEqual(payload["reasoning"]["effort"], "low")
        args = SimpleNamespace(
            model=[model], scenario=["base"], run=True, smoke=False, concurrency=1
        )
        with TemporaryDirectory() as folder, patch.multiple(
            runner, CACHE=Path(folder), RESULTS=Path(folder) / "results.json"
        ), patch.dict(
            os.environ, OPENROUTER_KEY="private-test-value"
        ), patch.object(runner, "LABELS", runner.LABELS[:1]), patch.object(
            runner, "evaluate", return_value={"score": 1, "ms": 100, "cost": 0.001}
        ) as evaluate:
            runner.RESULTS.write_text("[]")
            await runner.run(args)
            await runner.run(args)
            evaluate.assert_awaited_once()
            self.assertEqual(evaluate.await_args.args[2], runner.LABELS[0])
            (row,) = json.loads(runner.RESULTS.read_text())
            self.assertEqual(row["aug_score"], 1)
            self.assertNotIn("rerank_dist", row)
            self.assertEqual(row["details"]["product_reranking"], [])

    def test_invalid_or_missing_scores(self):
        for score in (-1, 5, None, float("nan")):
            with self.assertRaises(ValueError):
                runner.rank_scores({"p0": {"score": score}}, 1)
        with self.assertRaises(KeyError):
            runner.rank_scores({}, 1)

    async def test_decisions(self):
        model = "google/gemini-decision-2"
        item = runner.QUERIES[0]

        def handler(req):
            self.assertEqual(req.url.path, "/decisions")
            body = json.loads(req.content)
            self.assertEqual(len(body["questions"]), 4)
            self.assertNotIn("ground_truth", body["state"])
            self.assertIn(item["shelf_category"], body["state"])
            return httpx.Response(
                200,
                json=dict(
                    answers={
                        f"p{i}": {"score": x} for i, x in enumerate([1, 3.3, 1, 4])
                    },
                    usage={"cost": 0.001},
                ),
            )

        async with httpx.AsyncClient(
            base_url="https://test", transport=httpx.MockTransport(handler)
        ) as client:
            result = await runner.evaluate(client, model, item, "shelf_category")
        self.assertEqual(result["reranked_indices"], [3, 1, 0, 2])
        row = runner.summarize(model, "shelf_category", [], [result])
        self.assertNotIn("aug_score", row)
        self.assertEqual(row["rerank_dist"], 0)

    async def test_judge_excluded_from_cost(self):
        outputs = iter(["<response>candy</response>", "0.9"])

        def handler(req):
            return httpx.Response(
                200,
                json={
                    "usage": {"cost": 0.002},
                    "choices": [{"message": {"content": next(outputs)}}],
                },
            )

        async with httpx.AsyncClient(
            base_url="https://test", transport=httpx.MockTransport(handler)
        ) as client:
            result = await runner.evaluate(
                client, "openai/gpt-6-luna", runner.LABELS[0], "base"
            )
        self.assertEqual(result["score"], 0.9)
        self.assertEqual(result["cost"], 0.002)

    def test_key_guard(self):
        with TemporaryDirectory() as folder, patch.dict(
            os.environ, OPENROUTER_KEY="private-test-value"
        ):
            path = Path(folder) / "result.json"
            with self.assertRaises(ValueError):
                runner.save(path, {"output": "private-test-value"})
            self.assertFalse(path.exists())

    async def test_throttled_judge_keeps_label(self):
        calls = []

        def handler(req):
            calls.append(json.loads(req.content)["model"])
            if len(calls) == 2:
                return httpx.Response(429)
            output = "<response>candy</response>" if len(calls) == 1 else "1"
            return httpx.Response(
                200,
                json={
                    "usage": {"cost": 0.001},
                    "choices": [{"message": {"content": output}}],
                },
            )

        async with httpx.AsyncClient(
            base_url="https://test", transport=httpx.MockTransport(handler)
        ) as client:
            with patch("update_runner.asyncio.sleep") as wait:
                result = await runner.evaluate(
                    client, "openai/gpt-6-luna", runner.LABELS[0], "base"
                )
                wait.assert_awaited_once()
        self.assertEqual(
            calls, ["openai/gpt-6-luna", runner.EVAL_MODEL, runner.EVAL_MODEL]
        )
        self.assertEqual(result["score"], 1)
