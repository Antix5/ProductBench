"""Offline agreement check using only previously saved candidate outputs."""

import argparse
import json
from collections import defaultdict
from pathlib import Path
from statistics import mean

from productbench.prompts import judge_prompt


def reference(rows, per_band=20):
    votes = defaultdict(list)
    for row in rows:
        for item in row["details"]["label_augmentation"]:
            output = item["output"]
            if output and "(Error)" not in output:
                key = item["input"], item["ground_truth"], output
                votes[key].append(item["score"])
    cases = []
    for grade in (0, 0.5, 1):
        seen = set()
        for key, scores in sorted(
            votes.items(), key=lambda pair: (-len(pair[1]), pair[0])
        ):
            source, truth, output = key
            if len(scores) < 3 or set(scores) != {grade} or source in seen:
                continue
            seen.add(source)
            cases.append((judge_prompt(source, output, truth), grade))
            if len(seen) == per_band:
                break
        if len(seen) != per_band:
            raise ValueError("Insufficient independent labels for grade band")
    return cases


def agreement(cases, predictions):
    if len(cases) != len(predictions) or not all(
        type(x) in (float, int) and 0 <= x <= 1 for x in predictions
    ):
        raise ValueError("Expected one numeric grade between zero and one per prompt")
    errors = [value - case[1] for case, value in zip(cases, predictions)]
    return dict(
        count=len(errors),
        mae=mean(map(abs, errors)),
        bias=mean(errors),
        exact_fraction=mean(e == 0 for e in errors),
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--scores", type=Path)
    args = parser.parse_args()
    cases = reference(json.loads(Path("BENCHMARK_RESULTS.json").read_text()))
    if args.scores:
        print(json.dumps(agreement(cases, json.loads(args.scores.read_text()))))
    else:
        print(json.dumps([p for p, _ in cases], ensure_ascii=False))
