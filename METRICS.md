# Scoring and denominators

The observation is one case in one trial of a fixed model, backend and prompt condition. Let **T** be the number of planned case–trial observations (`attempted`) and **N** the number of schema-valid predictions. Every ratio with a zero denominator is undefined (JSON `null`, empty CSV field or “n/a”). The implementation is in [metrics.mjs](lib/metrics.mjs) and [protocol.mjs](lib/protocol.mjs).

## Request failures and retries

One observation can require two CLI calls. The first pass is preserved in each arm's `manifest.json` and `transcript.jsonl`. A separate [retry pass](retry.mjs) can repeat a failed CLI request once, in case order, with the same prompt. A returned answer, including invalid JSON or an incorrect verdict, is never replaced. The retry log and its metadata are stored in `retry.jsonl` and `retry.json`. [Replay](lib/experiment.mjs) verifies the original prompts and outputs, the retry log hash, the original manifest hash and the identity of every retried case and trial.

The final status of a retried observation comes from its second call. The first error remains in `initial_error` in the scored CSV. The `requests` object counts calls separately. Total calls = T + retried. Failed calls = initial_errors + retry_errors. The completed, error and invalid counts in the final metrics refer to observations after recovery. A retry never increases T.

## Eligibility

Each attempt has exactly one status. `ERROR` covers failed requests, missing responses, provider identity drift or rejected CLI activity. `INVALID_JSON` means the returned text failed JSON parsing. `INVALID_SCHEMA` means a parsed value failed structural or domain validation. `COMPLETED` means the response is scorable. Invalid output and provider failures retain distinct counts. Only an explicit `INSUFFICIENT_EVIDENCE` in a valid prediction counts as an abstention.

JSON validity records parse success. Schema validity then checks exact keys, label membership, nonempty strings, nested citation types, positive integer pages, four-digit years and finite nonnegative quantities within the supported numeric range. A well-typed wrong value is a citation error. An empty citation array is structurally valid. Verdict and citation scoring are independent for valid answers. Semantic review is a separate qualitative annotation. Historical review status is retained, and new records start unreviewed.

## Verdict metrics

Write **Mᵢⱼ** for the count of scored observations with reference class i and predicted class j. Rows are expected labels, columns predictions, ordered supported (S), contradicted (C), insufficient evidence (I). Let **rᵢ = Σⱼ Mᵢⱼ**, **pᵢ = Σⱼ Mⱼᵢ** and **tᵢ = Mᵢᵢ**.

| Measure | Formula |
| --- | --- |
| Coverage | N / T, where N = Σᵢ rᵢ |
| Verdict accuracy | Σᵢ tᵢ / N |
| Class precision | tᵢ / pᵢ |
| Class recall | tᵢ / rᵢ |
| Class F1 | 2tᵢ / (rᵢ + pᵢ) |
| Macro F1 | (F1_S + F1_C + F1_I) / 3. Undefined if any class has neither reference nor predicted instances. |
| Unsupported conclusion rate | (M_IS + M_IC) / r_I |
| Erroneous abstention rate | (M_SI + M_CI) / (r_S + r_C) |
| Accuracy within a category, provenance or trial | Correct valid predictions in the group / valid predictions in that group. Attempted and scored counts accompany each group. |

A wrong assertion on an answerable case contributes to the confusion matrix and accuracy. The unsupported conclusion rate specifically measures assertions when evidence is insufficient. High accuracy at low coverage can reflect selective failures. Check status counts first.

## Citations

For each scored response i, let **Cᵢ** be the list of returned citations, **Gᵢ** the set of distinct visible source IDs with at least one exact citation, and **Rᵢ** the set of required visible sources. A match requires the ID, document, edition year, page, metric, reporting year, numeric value, printed unit and URL or synthetic URN. Required sources are explicitly labeled. In the original pilot every visible row is required.

- **Citation correctness** = Σᵢ |Gᵢ| / Σᵢ |Cᵢ|. Duplicate entries enlarge the denominator and receive credit at most once per ID. A correctly quoted distractor counts as a metadata match.
- **Citation completeness** = Σᵢ |Gᵢ ∩ Rᵢ| / Σᵢ |Rᵢ|. An empty list covers zero required sources.
- A row passes correctness if it returns at least one citation and every entry matches a distinct visible row. It passes completeness if Rᵢ is a subset of Gᵢ. `fully_cited_cases` counts rows passing both. These checks cannot detect unsupported claims in free text.

## Matched contrasts

Each declared removal edge links a reduced case to its full anchor in the **same trial**. Let P contain the edges for which both predictions are valid. Removal consistency = the number of edges in P with a correct full verdict and an insufficient reduced verdict / |P|. Planned counts include reduced cases with an absent or failed anchor. Shared anchors contribute once per edge.

For order, distractor and numeric-value contrasts, joint accuracy = edges with both endpoints correct / eligible edges of that type. Observed and expected switches count eligible edges with different predicted and reference verdicts respectively. A constant predictor can be invariant while wrong on both endpoints.

## Comparing conditions

Runs must agree on backend and backend version, suite and dataset fingerprint, evaluation engine fingerprint, prompt protocol, ordered case IDs, trial count and concurrency settings. Either the prompt or the model must differ. Two requested aliases resolving to the same recorded model are excluded. Legacy runs use a distinct engine tag. Codex identity is the requested model. Each comparison uses the intersection J of schema-valid (trial, case) keys. An empty intersection yields no comparison.

Each arm's matched accuracy is its correct count on J divided by |J|. The difference is right minus left, with baseline on the left and strict on the right for prompt comparisons. Discordant counts show how often only one arm was correct. A comparison reports |J| together with the planned count. Trial numbers identify replicates, without implying shared random seeds. Shared rows, repeated claims and repeated trials violate independence assumptions. The project reports descriptive counts and differences only.
