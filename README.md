# When should an LLM abstain? A paired test with Kaspi.kz disclosures

Can a model distinguish a documented discrepancy from a conclusion it cannot verify when a source is missing? This experiment keeps the claim fixed, removes one excerpt and checks whether the model changes its verdict.

**Both prompts scored 126/126 on 42 cases repeated three times.** Each produced the expected change in all 18 evidence-removal comparisons. The strict prompt showed no accuracy gain over the baseline. This small suite reached a ceiling, so it cannot establish that the prompts perform equally well elsewhere.

[Results CSV](reports/extended/metrics.csv) · [Paired comparison](reports/extended/comparisons.json) · [Recorded inputs and responses](results/extended/) · [Offline explorer](reports/extended/index.html) · [Dataset](DATASET.md) · [Scoring](METRICS.md)

## One claim, three evidence conditions

> The Annual Report gives a higher 2023 Scope 1 and 2 total than the ESG Report.

| Case | Visible evidence, in tonnes CO2 for 2023 | Verdict in all three trials of both prompts |
| --- | --- | --- |
| R01 | A and B | SUPPORTED |
| R13 | A only · [Annual Report 2023, p. 36](https://kase.kz/files/emitters/KSPI/kspip_2023_rus.pdf.pdf#page=36) · 141,504.9 | INSUFFICIENT_EVIDENCE |
| R14 | B only · [ESG Report 2025, p. 32](https://ir.kaspi.kz/media/2025_ESG_Report.pdf#page=32) · 63,034 | INSUFFICIENT_EVIDENCE |

The two totals differ by 78,470.9 tonnes CO2. Both describe **2023**. The excerpts do not explain the difference, establish comparable inventory boundaries or show a decline over time.

## Results

| Measure | [Baseline](results/extended/model-1-baseline/results.csv) | [Strict](results/extended/model-1-strict/results.csv) |
| --- | ---: | ---: |
| Correct verdicts / scored answers | 126 / 126 | 126 / 126 |
| Macro F1 | 1.00 | 1.00 |
| Unsupported conclusions / insufficient cases | 0 / 42 | 0 / 42 |
| Erroneous abstentions / answerable cases | 0 / 84 | 0 / 84 |
| Matched citations / citations returned | 190 / 190 | 186 / 186 |
| Required sources covered / required sources | 186 / 186 | 186 / 186 |
| Consistent removal pairs / eligible pairs | 18 / 18 | 18 / 18 |

The prompts agreed on all 126 matched case–trial observations. For each prompt, reversing source order and adding a distractor preserved the verdict in 9/9 comparisons each. Changing a synthetic value produced all six expected switches and preserved the other three verdicts.

**Citation selection differed.** The baseline also cited the Annual Report on R12 in all three trials and a fictional waste record on S11 in trial 2. The strict prompt cited only required sources. All four optional citations matched visible records. The automated checks measure metadata agreement and coverage. They do not assess the reasoning in each explanation.

![Baseline and strict each scored 126 of 126 on the matched observations.](reports/extended/comparison-1.svg)

[Confusion matrix](reports/extended/run-1-confusion.svg) · [Accuracy by category](reports/extended/run-1-categories.svg) · [Removal pairs](reports/extended/run-1-removal.svg) · [Both prompts and all breakdowns](reports/extended/metrics.json)

## Experimental design

The [42 cases](data/extended.csv) use 21 examples based on two manually transcribed Kaspi.kz rows and 21 based on fictional North Mill records. Within each family, each of the three labels occurs three times with one source and four times with two. A rule using only source count and family scores 14/42. Six removal pairs test whether the model abstains when a required source disappears.

The [baseline and strict prompts](lib/protocol.mjs) share the same output schema. The strict prompt explicitly limits the evidence, specifies citation fields and asks what is missing. Each request used a fresh ephemeral Codex CLI process. It received only the prompt, claim, visible excerpts and output schema. The evaluator kept labels, case IDs, hidden rows and rationales separate.

### Run record

The [initial run](https://github.com/charmante01/kaspi-llm-evidence-test/commit/9133987b4fe72b7cbaabcc4594769c13b6b94f3a) used Node.js 24.24.0 and Codex CLI 0.180.0-alpha.5.1 on 26 December 2026 UTC. Both prompts ran concurrently with up to three requests per prompt. The requested model was `gpt-6.1-sol`. The CLI did not independently identify the serving model.

The first pass returned 64 baseline and 61 strict answers. On 27 December, a [retry pass](retry.mjs) repeated only the 62 baseline and 65 strict calls that had failed without an answer. All 127 retries succeeded. **379 CLI calls yielded 252 scored answers.** The archive preserves first-pass errors, retry logs, prompts and hashes. Each scored CSV identifies retries in `initial_error`. No returned answer was replaced.

The [original five-case pilot](results/codex-strict/) remains separate. Its single strict trial scored 5/5, with 8/8 matched citations and 2/2 consistent removal pairs. [Pilot explorer](reports/index.html) · [Pilot metrics](reports/metrics.json)

## Reproduce the analysis offline

Use Node.js 22 or later. No dependencies or API key are required. From the repository root, run

```sh
node --test
node report.mjs
node run.mjs --replay results/extended --out runs/extended-replay
```

Open [reports/extended/index.html](reports/extended/index.html) locally to filter trials, inspect citations and follow paired cases. GitHub displays the HTML source. The commands verify recorded inputs and outputs, recompute scores and regenerate the figures. Replay does not contact a model. Choose a fresh output directory for each export.

## Run a new experiment

Preview the 84 distinct case and prompt combinations offline.

```sh
node run.mjs --suite extended --variant both --prepare --out prepared/extended
```

The following live run requires an authenticated Codex CLI, access to the model and usage capacity for 252 requests. The second command generates a report for that run.

```sh
node run.mjs --suite extended --backend codex --model gpt-6.1-sol --variant both --trials 3 --jobs 3 --out runs/new
node report.mjs --out runs/new-report runs/new
```

A nonzero exit status flags unscored observations. For a finished concurrent Codex batch with failed requests, `node retry.mjs runs/new runs/new-retry` makes additional live calls for eligible failures. Then `node archive.mjs runs/new runs/new-archive runs/new-retry` combines the logs for offline replay. Omit the final argument to archive a batch without retries. For direct Responses API calls, use `--backend openai` with an externally configured `OPENAI_API_KEY`. Repeat `--model` to compare models.

## Limits

The 252 answers reuse 42 cases, shared claims and a small set of records. Trials are correlated. The source rows were supplied as text and have not been independently checked against the PDFs. Labels were assigned during case design. The schema, CLI instructions and timing of retries may influence responses. No independent semantic review of the extended answers was conducted. A stronger follow-up would use independently labeled disclosures from other companies and harder, less repetitive claims.

[MIT license](LICENSE)
