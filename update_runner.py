"""Run only the new cohort. No network access without --run."""

import argparse
import asyncio
import json
import math
import os
import re
import statistics
import time
from pathlib import Path

import httpx

from benchmark_runner import EVAL_MODEL
from productbench.prompts import judge_prompt, label_prompt, ranking_prompt
from productbench.product_reranking.main import calculate_ranking_distance

MODELS = json.loads(Path("update_models.json").read_text())
RESULTS = Path("UPDATE_RESULTS.json")
CACHE = Path(".pb-cache")
SCENARIOS = ("base", "product_type", "shelf_category")
LABELS, QUERIES = [
    json.loads(Path(f"productbench/data/{task}.json").read_text())
    for task in ("label_augmentation", "product_reranking")
]
RUBRIC = [
    "Unrelated",
    "Related category but wrong product",
    "Partial match with significant differences",
    "Good match with minor differences",
    "Exact match",
]
NORMALIZER = (
    "You are an expert E-commerce Query Normalizer. Your task is to extract "
    "the core product category and technical specifications from a label, "
    "removing specific commercial branding."
)


def decision_request(model, item, context):
    return dict(
        model=model,
        state=json.dumps(
            {
                "query": item["query"],
                "context": context,
                "products": dict(enumerate(item["products"])),
            },
            ensure_ascii=False,
        ),
        questions={
            f"p{i}": dict(
                type="score",
                criteria=RUBRIC,
                instructions=f"Rate product {i} independently for relevance to the search query, using the supplied context.",
            )
            for i in range(len(item["products"]))
        },
    )


def rank_scores(answers, n):
    scores = [answers[f"p{i}"]["score"] for i in range(n)]
    if not all(type(x) in (float, int) and 0 <= x <= 4 for x in scores):
        raise ValueError("Invalid relevance scores")
    return sorted(range(n), key=scores.__getitem__, reverse=True), scores


def chat(model, system, prompt, temperature=0):
    body = dict(
        model=MODELS.get(model, {}).get("openrouter_id", model),
        messages=[
            dict(role="system", content=system),
            dict(role="user", content=prompt),
        ],
        temperature=temperature,
        max_tokens=10 if model == EVAL_MODEL else 1000,
    )
    if model != EVAL_MODEL:
        body["reasoning"] = {"exclude": True}
        if MODELS[model]["effort"] != "default":
            body["reasoning"]["effort"] = MODELS[model]["effort"]
    return body


async def request(client, body):
    decisions = "questions" in body
    # Retry only the throttled request, especially when grading an already paid label.
    for attempt in range(5):
        start = time.monotonic()
        response = await client.post(
            "decisions" if decisions else "chat/completions", json=body
        )
        if response.status_code != 429 or attempt == 4:
            response.raise_for_status()
            break
        delay = response.headers.get("retry-after", "")
        await asyncio.sleep(
            max(2 ** (attempt + 1), int(delay) if delay.isdigit() else 0)
        )
    data = response.json()
    value = data["answers"] if decisions else data["choices"][0]["message"]["content"]
    if (
        not decisions
        and value is None
        and data["choices"][0].get("finish_reason") == "length"
    ):
        # A model that used all its output tokens without a label gets zero.
        value = ""
    usage = data["usage"]
    cost = float(usage["cost"])
    if not math.isfinite(cost) or cost < 0:
        raise ValueError("Invalid usage")
    return value, dict(
        cost=cost,
        ms=round(1000 * (time.monotonic() - start), 1),
        input_tokens=usage.get("prompt_tokens", usage.get("input_tokens")),
        output_tokens=usage.get("completion_tokens", usage.get("output_tokens")),
    )


async def evaluate(client, model, item, scenario):
    context = item.get(scenario)
    truth = item["ground_truth"]
    if "label" in item:
        label = item["label"]
        raw, metrics = await request(
            client, chat(model, NORMALIZER, label_prompt(label, context), 0.3)
        )
        match = re.search(r"<response>(.*?)</response>", raw, re.S)
        output = match[1].strip() if match else ""
        score, judge_cost = 0, 0
        if output:
            result, usage = await request(
                client,
                chat(
                    EVAL_MODEL,
                    "You are a helpful assistant",
                    judge_prompt(label, output, truth),
                ),
            )
            score, judge_cost = float(result), usage["cost"]
            if not 0 <= score <= 1:
                raise ValueError("Invalid grade")
        return dict(
            input=label,
            output=output,
            score=score,
            judge_cost=judge_cost,
            ground_truth=truth,
            context=context,
            **metrics,
        )

    products = item["products"]
    scores = None
    if MODELS[model]["effort"] is None:
        answers, metrics = await request(client, decision_request(model, item, context))
        order, scores = rank_scores(answers, len(products))
    else:
        raw, metrics = await request(
            client,
            chat(
                model,
                "You are a helpful assistant that ranks products.",
                ranking_prompt(item["query"], products, context),
            ),
        )
        order = json.loads(raw[raw.index("[") : raw.rindex("]") + 1])
        if not all(type(i) is int for i in order) or sorted(order) != list(
            range(len(products))
        ):
            raise ValueError("Invalid ranking")
    return dict(
        query=item["query"],
        products=products,
        reranked_indices=order,
        scores=scores,
        distance=calculate_ranking_distance(order, truth),
        ground_truth=truth,
        context=context,
        **metrics,
    )


def summarize(model, scenario, labels, ranks):
    config = MODELS[model]
    row = dict(
        id=model,
        scenario=scenario,
        type="llm" if labels else "decision",
        details=dict(label_augmentation=labels, product_reranking=ranks),
        **config,
    )
    for prefix, items, metric in (
        ("aug", labels, "score"),
        ("rerank", ranks, "distance"),
    ):
        if items:
            latencies = sorted(x["ms"] for x in items)
            row["aug_score" if prefix == "aug" else "rerank_dist"] = statistics.mean(
                x[metric] for x in items
            )
            row[f"avg_{prefix}_cost"] = statistics.mean(x["cost"] for x in items)
            row[f"{prefix}_p50"] = statistics.median(latencies)
            row[f"{prefix}_p95"] = latencies[math.ceil(0.95 * len(items)) - 1]
    return row


def save(path, data):
    text = json.dumps(data, ensure_ascii=False, allow_nan=False, indent=2)
    if os.environ["OPENROUTER_KEY"] in text or "sk-or-" in text:
        raise ValueError("Secret detected")
    temp = path.with_suffix(".tmp")
    temp.write_text(text + "\n")
    temp.replace(path)


async def run(args):
    rows = json.loads(RESULTS.read_text())
    done = {(r["id"], r["scenario"]) for r in rows}
    jobs = [
        (m, s)
        for m in dict.fromkeys(args.model or MODELS)
        for s in dict.fromkeys(args.scenario or SCENARIOS)
        if (m, s) not in done
    ]
    print(len(jobs), "pending model/scenario combinations")
    if not args.run:
        return
    key = os.environ.get("OPENROUTER_KEY")
    if not key:
        raise SystemExit("Set OPENROUTER_KEY privately.")
    async with httpx.AsyncClient(
        base_url="https://openrouter.ai/api/v1/",
        timeout=90,
        headers={"Authorization": f"Bearer {key}"},
    ) as client:
        for model, scenario in jobs:
            print(model, scenario, flush=True)
            folder = CACHE / model / scenario
            folder.mkdir(parents=True, exist_ok=True)

            async def batch(items, name):
                async def one(i, item):
                    path = folder / f"{name}-{i}.json"
                    if not path.exists():
                        save(path, await evaluate(client, model, item, scenario))
                    return json.loads(path.read_text())

                results = []
                for start in range(0, len(items), args.concurrency):
                    chunk = items[start : start + args.concurrency]
                    responses = await asyncio.gather(
                        *(one(i, item) for i, item in enumerate(chunk, start)),
                        return_exceptions=True,
                    )
                    for result in responses:
                        if isinstance(result, Exception):
                            raise result
                        results.append(result)
                return results

            limit = 1 if args.smoke else None
            try:
                ranks = (
                    []
                    if MODELS[model].get("label_only")
                    else await batch(QUERIES[:limit], "rank")
                )
                labels = (
                    await batch(LABELS[:limit], "label")
                    if MODELS[model]["effort"]
                    else []
                )
                if not args.smoke:
                    rows.append(summarize(model, scenario, labels, ranks))
                    save(RESULTS, rows)
            except Exception as exc:
                status = (
                    exc.response.status_code
                    if isinstance(exc, httpx.HTTPStatusError)
                    else ""
                )
                raise SystemExit(
                    f"Stopped at {model} {scenario}: {type(exc).__name__} {status}"
                ) from None


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", choices=MODELS, action="append")
    parser.add_argument("--scenario", choices=SCENARIOS, action="append")
    parser.add_argument("--concurrency", type=int, choices=range(1, 21), default=4)
    parser.add_argument("--run", action="store_true")
    parser.add_argument("--smoke", action="store_true")
    asyncio.run(run(parser.parse_args()))
