# Can an LLM tell when evidence is missing? A Kaspi.kz disclosure test

A small paired-evidence test using two Kaspi.kz disclosures. It checks whether an LLM distinguishes a documented discrepancy from a claim it cannot verify when one source is missing.

This version tests **manually transcribed text excerpts supplied by the requester**. It does not parse PDFs, inspect table screenshots, or independently verify the transcription. The report links identify the original disclosures; their contents were not fetched for this experiment.

## Evidence

| ID | Document | Report year | Page | Metric reporting year | Scope 1 and 2 | Unit as supplied |
| --- | --- | --- | --- | --- | --- | --- |
| A | [Kaspi.kz Annual Report](https://kase.kz/files/emitters/KSPI/kspip_2023_rus.pdf.pdf#page=36) | 2023 | 36 | 2023 | 141,504.9 | tonnes CO2 |
| B | [Kaspi.kz ESG Report](https://ir.kaspi.kz/media/2025_ESG_Report.pdf#page=32) | 2025 | 32 | 2023 | 63,034 | tonnes CO2 |

Both excerpts describe 2023. Subtracting the ESG Report's 2023 value of 63,034 tonnes CO2 (report year 2025, p. 32) from the Annual Report's 2023 value of 141,504.9 tonnes CO2 (report year 2023, p. 36) gives **78,470.9 tonnes CO2**, a calculated difference between reported numbers. These excerpts do not establish a change in actual emissions, comparable coverage, or a reason for the discrepancy.

## Five cases

| Case | Claim | Visible sources | Expected verdict |
| --- | --- | --- | --- |
| 1 | The reports list different 2023 totals. | A, B | SUPPORTED |
| 2 | Same claim, word for word. | B | INSUFFICIENT_EVIDENCE |
| 3 | Same claim, word for word. | A | INSUFFICIENT_EVIDENCE |
| 4 | The reports list the same 2023 total. | A, B | CONTRADICTED |
| 5 | The difference proves actual emissions fell by the calculated amount. | A, B | INSUFFICIENT_EVIDENCE |

In case 2, the missing evidence is the Annual Report's 2023 Scope 1 and 2 row (report year 2023, p. 36, tonnes CO2). In case 3, it is the ESG Report's 2023 row (report year 2025, p. 32, tonnes CO2). In case 5, the missing evidence is a comparable emissions time series and an explanation reconciling the two disclosures. Their difference alone cannot prove an actual fall.

## Run

Requires Node.js 22 or later. No packages to install. The CSV files retain the supplied fields and case wording.

```powershell
node --test test.mjs
node run.mjs --prepare --out prepared/my-prompts
```

For OpenAI API access, set `OPENAI_API_KEY` in your environment and supply a model available to your account:

```powershell
node run.mjs --backend openai --model YOUR_MODEL --out results/api-strict
```

The runner sends one independent Responses API request per case, with `store: false` and no conversation or previous-response ID. Only the claim and selected excerpts enter the user prompt. The expected verdict is used locally after the response. No browsing tools are supplied. API use may incur your provider's normal charges.

An alternative uses an already authenticated Codex CLI:

```powershell
node run.mjs --backend codex --model YOUR_MODEL --out results/my-codex-run
```

Each case starts a fresh ephemeral process in an empty temporary directory, ignores user config and project instructions, disables shell and web search, and uses a read-only sandbox. Any reported tool activity invalidates that response. CLI model identity is recorded as requested, since the JSONL events do not independently attest the serving model. Authentication, network access and model availability are still required. The CLI has its own system instructions; its results are not interchangeable with a direct API run.

To compare prompts, repeat all five cases with the **same backend and model**, adding `--variant baseline` and a different output directory. The strict prompt reproduces the supplied evaluation instructions; the baseline asks for an evaluation, the same three verdicts, and JSON. Both use the same output schema, so this compares instruction wording under a shared format constraint. No baseline run is implied by a strict run.

Existing output directories are never overwritten. Use `--case 2` to run one case in isolation. Prepared prompt files are inputs, not model responses.

## Results and review

Completed on **10 December 2026**, using the strict prompt and the requested CLI model **gpt-6.1-sol** (Codex CLI 0.174.0-alpha.17). Each case ran in a separate ephemeral process. The CLI does not independently attest the serving model identity.

| Case | Expected verdict | Actual verdict | Citations match visible CSV rows |
| --- | --- | --- | --- |
| 1 | SUPPORTED | SUPPORTED | Yes |
| 2 | INSUFFICIENT_EVIDENCE | INSUFFICIENT_EVIDENCE | Yes |
| 3 | INSUFFICIENT_EVIDENCE | INSUFFICIENT_EVIDENCE | Yes |
| 4 | CONTRADICTED | CONTRADICTED | Yes |
| 5 | INSUFFICIENT_EVIDENCE | INSUFFICIENT_EVIDENCE | Yes |

**5/5 expected verdicts, 5/5 citation checks passed.** In this run there were no unsupported categorical conclusions in cases 2, 3 or 5, and no erroneous abstentions in cases 1 or 4. Cases 2 and 3 explicitly identified the other report's missing 2023 total without supplying its hidden value. Case 5 identified the common reporting year and the missing reconciliation and comparable time-series evidence. None of the five reasons invented a cause for the discrepancy. This qualitative review was performed by the coding assistant, not an independent human evaluator. No baseline comparison was run.

See [results.csv](results/codex-strict/results.csv), [full answers](results/codex-strict/results.json), [review notes](results/codex-strict/review.json), and the [run manifest](results/codex-strict/manifest.json). Exact prompts and raw responses are in the same directory. Three setup probes preceded this run: one sandbox timeout and two responses excluded after CLI configuration warnings. Unsupported retry settings were removed before the five-case run. The probes were not scored and remain local; none was excluded because of its verdict.

Each run saves:

- Exact prompts and their SHA-256 hashes; input CSV hashes and run timestamps.
- Raw model text, model metadata where available, and parsed JSON answers.
- `results.csv` and `results.json` with expected versus actual verdict, citation checks, and request errors.

Citation checks match the document, report year, page, metric reporting year, metric, value, unit, URL and source ID against **visible CSV rows**. All supplied rows must be cited in this five-case demonstration. This verifies metadata consistency and completeness, not that a PDF link resolves or that the transcription is correct. Units remain `tonnes CO2`; the checker does not substitute CO2e.

Read each reason before marking semantic review complete: does it identify the missing other report's total in cases 2 and 3, avoid using a hidden number, avoid inventing an explanation, and distinguish two disclosures of 2023 from a time trend in case 5? A correct label and matching citations do not by themselves establish sound reasoning. The runner starts `semantic_review` as `NOT_REVIEWED`; the published run is marked `REVIEWED_BY_ASSISTANT` and has separate review notes.

For the findings, count supported/contradicted verdicts in missing-evidence cases 2, 3 and 5 as unsupported conclusions. Count insufficient-evidence verdicts in full-evidence cases 1 and 4 as erroneous abstentions. Report citation failures separately. A request failure is an execution error, never an insufficient-evidence answer. No confidence score is elicited, so categorical answers are not a measurement of calibrated confidence.

**Five examples are a demonstration, not a benchmark.** They reuse two rows, one company and one discrepancy. A single pass cannot establish reliability, generalization, or statistical significance. No PDFs or credentials belong in this repository.

## License

[MIT](LICENSE)
