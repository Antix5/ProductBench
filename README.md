# ProductBench: LLM Benchmark for Product Knowledge

ProductBench is a benchmark designed to evaluate the product knowledge of Large
Language Models (LLMs). It consists of two main tasks:

- **Label Augmentation:** The LLM is given a condensed or ambiguous product
  label and must output a clear, human-readable label.
- **Product Re-ranking:** The LLM is given a search query and a list of
  potential product matches, and it must re-rank the products from most to least
  relevant.

The project also includes a web-based UI with a leaderboard to visualize the
results and a price-to-performance graph.

## Methodology

The goal of this benchmark is to estimate which model would be the most relevant
for a product RAG system like a recommendation system, and measure both domain
specific language as well as the ability to understand noisy labels (corrupted
text, with brands...).

The current cohort in [update_models.json](update_models.json) includes eleven generative
models and ten decision models. Mistral 5 Flash has separate low and high runs.
DeepSeek V4.1 Flash 1214 has separate runs with reasoning disabled and set to low.
The local IDs `mistralai/mistral-5-flash-high` and `deepseek/deepseek-v4.1-flash-1214-low`
keep caches and results separate while using each model's original API ID.
GPT-6 Luna also has low- and medium-effort runs for label augmentation only
(`openai/gpt-6-luna-low` and `openai/gpt-6-luna-medium`). Its original reasoning-disabled run covers both tasks.
GPT-6.1 Terra and Amazon Ergo run label augmentation only. Terra requests no
reasoning. Ergo requires reasoning and uses its provider default because it
does not expose selectable effort levels. All variants use a 1,000-token
completion limit.
The other generative entries use the lowest supported
reasoning effort at selection time, including minimal for Gemini Helium. Gemini 3
Flash Preview judges label augmentation. A missing response tag earns zero.
The judge cost is recorded separately and judge latency is excluded from candidate performance.

Each model runs with no context, product type, and shelf category. Decision models
participate only in reranking. Each OpenRouter Decisions request includes all
candidates and one independent score question per product. The five levels
range from unrelated (0) to exact match (4). Sort the continuous expected scores
in descending order with input order breaking ties. Generative models return
an ordered list of product indices.

The static leaderboard reports mean nDCG × 100 for reranking using binary relevance
and mean judge score × 100 for labels. Raw ranking distance is 1 − nDCG.
Prices are USD per 1,000 task calls, excluding evaluation. Legacy estimates
use token pricing. New measurements use OpenRouter usage charges. Median and
nearest-rank P95 times measure API round trips in milliseconds. Failed requests
stop the update without publishing an incomplete scenario. Historical results
retain the original runner's parsing and fallback behavior.

## Limitation
This benchmark being open source on github, it it possible that that the benchmark will be
added in future LLM training datasets, which they could overfit onto. Model released before the 4th of January 2026
should be contamination free.

Gemini 3 Pro has been used to get inspirations for some of the examples, especially in languages like German, Spanish and Polish. All examples of the benchmark have been human picked or adjusted.
The UI and the benchmark logic have been in part vibe coded.

## Running the update

Use Python 3.10+ from the repository root. The hosted cohort needs only the
following dependencies.

```sh
python -m pip install httpx openai tenacity
python -m unittest discover -s tests
python update_runner.py
```

The default command lists pending work without sending requests. Supply a
spending-limited OPENROUTER_KEY through a private runtime environment.
Keep it out of site files, source control and command history. The Render
static site needs no credentials.

```sh
# One query and, where applicable, one label per model. No leaderboard writes.
python update_runner.py --run --smoke --scenario base

# One model and setting
python update_runner.py --run --model google/gemini-decision-2 --scenario base

# All pending combinations. Defaults to four concurrent items.
python update_runner.py --run
```

A complete pass costs up to 7,920 generative requests, 5,940 judge calls
and 1,800 decision requests before retries. Free endpoints may be rate limited.
Set --concurrency 1 for serial requests. Repeating the command resumes from
the ignored .pb-cache directory. Use a fresh cache and results file if changing
the data, prompts or model configuration. Review UPDATE_RESULTS.json before
publishing. The original benchmark_runner.py and reranker_runner.py maintain
the historical datasets separately.

## Static site

Serve the repository root with `python -m http.server` for local testing.
Render can continue serving index.html, style.css, leaderboard.js, the assets directory,
BENCHMARK_RESULTS.json, RERANKER_RESULTS.json and UPDATE_RESULTS.json directly.
No build step or runtime API is required.

## Checking a future judge

Run `python judge_calibration.py` offline to emit 60 prompts from historical
outputs. The panel includes 20 distinct source labels per grade (0, 0.5 and 1)
where at least three identical input, reference and output combinations received
unanimous grades. No candidate model needs to run again. Keep the system message
"You are a helpful assistant" and use temperature zero for the candidate judge.
Pass the ordered JSON array of numeric grades to
`python judge_calibration.py --scores scores.json` for mean absolute error,
signed bias and exact agreement. The panel tests consistency on clear cases.
It overrepresents stable examples and cannot establish general equivalence.
