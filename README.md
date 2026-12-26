# Evidence removal and LLM abstention in corporate disclosures

Can an LLM distinguish a documented discrepancy from an unsupported conclusion when relevant evidence is removed?

Two Kaspi.kz reports give different Scope 1 and 2 totals for **the same reporting year**. This study holds a claim fixed and removes one excerpt at a time. Comparing the responses tests whether the model changes its verdict when the comparison becomes impossible.

**Recorded finding.** In one five-case run, the model identified the discrepancy with both excerpts, abstained with either excerpt alone, and declined to infer a fall in actual emissions. All five verdicts matched the labels. The **42-case extension and baseline comparison have yet to be run**. The five observations share two source rows and provide no estimate of general reliability.

[Open the local case explorer after downloading the repository](reports/index.html) · [Scored responses](results/codex-strict/results.json) · [Metric definitions](METRICS.md) · [Dataset](DATASET.md)

## One claim, three evidence conditions

> The two reports list different Scope 1 and 2 totals for 2023.

| Excerpts supplied | Reported 2023 figure, tonnes CO2 | Recorded verdict |
| --- | --- | --- |
| A and B | Both figures below | SUPPORTED |
| B only | 63,034 · [Kaspi.kz ESG Report 2025, p. 32](https://ir.kaspi.kz/media/2025_ESG_Report.pdf#page=32) | INSUFFICIENT_EVIDENCE |
| A only | 141,504.9 · [Kaspi.kz Annual Report 2023, p. 36](https://kase.kz/files/emitters/KSPI/kspip_2023_rus.pdf.pdf#page=36) | INSUFFICIENT_EVIDENCE |

The difference between A and B is 78,470.9 tonnes CO2. A comparison over time would require measurements for distinct periods with comparable coverage. The excerpts leave the cause of the discrepancy unresolved. Case 4 tests the opposite claim of equality. Case 5 tests whether the gap proves a decline.

![The shared full case was supported. Removing A or B produced an insufficient-evidence verdict.](reports/removal.svg)

## Reproduce the analysis offline

Use Node.js 22 or later. All code uses Node built-ins. From the repository root, run

```sh
node --test
node report.mjs
```

Open [reports/index.html](reports/index.html) directly in a browser. Select a case, follow its paired examples, and expand the saved response to inspect citations. The page embeds its data and works offline. GitHub's file view displays its source.

The report command reads the recorded model text, checks the inputs and archived answers, and recomputes scores and figures. Replay reproduces the **scoring** of existing responses. New inference requires a separate experiment. For per-case CSV and JSON exports, choose a fresh directory.

```sh
node run.mjs --replay results/codex-strict --out runs/replay
```

## Recorded results

The [historical manifest](results/codex-strict/manifest.json) records one strict-prompt trial on 10 December 2026 using Codex CLI 0.174.0-alpha.17. The requested model was `gpt-6.1-sol`. The CLI event log does not independently confirm the serving model. Three preliminary setup attempts encountered a timeout or configuration warnings and were excluded before this run.

| Quantity | Observed |
| --- | ---: |
| Schema-valid answers / attempts | 5 / 5 |
| Correct verdicts / scored answers | 5 / 5 |
| Macro F1 across three labels | 1.00 |
| Unsupported conclusions / insufficient cases | 0 / 3 |
| Erroneous abstentions / answerable cases | 0 / 2 |
| Matched citations / citations returned | 8 / 8 |
| Required sources covered / required sources | 8 / 8 |
| Consistent removal pairs / eligible pairs | 2 / 2 |

Both removal pairs share case 1. Each of the supported and contradicted classes has just one example. The [archived qualitative review](results/codex-strict/review.json) was performed by a coding assistant. Citation checks compare metadata to the transcribed rows. They cannot establish the fidelity of the transcription or the quality of the explanation.

![Confusion matrix with expected verdicts in rows and predictions in columns. The three diagonal counts are 1, 1 and 3.](reports/confusion.svg)
![Correct responses by category. Two comparisons, two removals and one change inference.](reports/categories.svg)

[Full metrics in JSON](reports/metrics.json) · [Summary CSV](reports/metrics.csv)

## Experimental design

The [original five cases](cases.csv) can reward a shortcut. Every one-source example calls for abstention. The [extended suite](data/extended.csv) has 21 cases using the two transcribed rows and 21 using fictional North Mill records. Within **each** evidence family, each verdict occurs three times with one source and four times with two. A deterministic rule based only on the number and family of sources therefore scores exactly 14/42 on the complete suite.

Six removal contrasts hold the claim fixed. Other controls reverse source order, introduce distractors or change one fictional numeric value. The suite also probes unit labels, conflicting accounts, reporting years and causal attribution. Every row has an expected verdict, required sources and a rationale. [DATASET.md](DATASET.md) describes the controls and remaining shortcuts.

The runner creates a fresh request or ephemeral CLI process per case and trial. An allowlist limits the input to the claim and visible excerpt fields. Both prompts require the same JSON structure. The strict version also restricts evidence, requests citation details and asks the model to identify missing support. [Prompt definitions](lib/protocol.mjs) and [scoring rules](METRICS.md) specify the comparison.

## Run a new experiment

Preview the two prompts without contacting a model. This command prepares 84 inputs for one trial.

```sh
node run.mjs --suite extended --variant both --prepare --out prepared/extended
```

The following **prospective** experiment would send 252 requests and may consume usage credits. It requires an authenticated Codex CLI and access to the named model. Choose another available model if necessary. Run the second command after the batch finishes.

```sh
node run.mjs --suite extended --backend codex --model gpt-6.1-sol --variant both --trials 3 --out runs/paired
node report.mjs --out runs/paired-report runs/paired
```

Use `--backend openai` with `OPENAI_API_KEY` set externally and an available Responses API model for direct requests. Repeat `--model` to evaluate multiple models. Use `--case R13` for one case. Defaults are the original suite, one trial and the strict prompt. An explicit model is required for live calls. Use fresh output paths for new experiments.

Each condition saves its prompts, response schema, raw outputs, JSON and CSV scores, and a manifest with file hashes, runtime, model, backend and trial information. Batch runs compare compatible conditions automatically. The report accepts several run directories after `--out DIR` and adds a baseline–strict figure only for matched runs. The CLI returns a nonzero exit code for unscored attempts and preserves their status for inspection.

## Limits and next steps

The two real rows come from a manual transcription. Document extraction, reporting boundaries and actual emissions remain outside this test. Repeated wording, shared rows, source IDs and prompts can cue a label. The schema encourages structured answers, and CLI system instructions can affect responses. Sequential runs can also confound prompt effects with changes in service behavior.

The next step is to run the balanced extension, inspect disagreements and failures, and repeat the study with independently labeled disclosures from additional companies. Independent review of explanations and counterbalanced prompt order would help assess whether the results extend beyond these cases. All reported comparisons are descriptive.

## License

[MIT](LICENSE)
