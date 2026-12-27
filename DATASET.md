# Dataset and annotation protocol

## Evidence

[The real evidence table](evidence.csv) contains two manually transcribed rows supplied for this project. The transcription has not been independently checked against the PDFs. Each row corresponds to one document, metric and reporting year.

| Source | Edition and page | Metric | Reporting year | Value | Unit as supplied |
| --- | --- | --- | ---: | ---: | --- |
| A | [Kaspi.kz Annual Report 2023, p. 36](https://kase.kz/files/emitters/KSPI/kspip_2023_rus.pdf.pdf#page=36) | Scope 1 and 2 | 2023 | 141,504.9 | tonnes CO2 |
| B | [Kaspi.kz ESG Report 2025, p. 32](https://ir.kaspi.kz/media/2025_ESG_Report.pdf#page=32) | Scope 1 and 2 | 2023 | 63,034 | tonnes CO2 |

`report_year` identifies the report edition. `reporting_year` identifies the observation. Exact publication dates are unavailable. Labels about the printed unit use the supplied string. Comparable organizational coverage and the reason for the discrepancy are unknown.

[The synthetic table](data/controls.csv) contains six fictional North Mill records. Its document titles say “Fictional” and its identifiers use `urn:synthetic:`. No case mixes fictional records with Kaspi.kz rows. F and G are annual electricity readings. H and J are alternative versions of G. They appear as G with identical metadata in model inputs, so only the numeric value changes. K is a waste record sharing a number with G. L is a conflicting electricity audit. All synthetic quantities belong to this fictional scenario.

## Labels

- **SUPPORTED** means the visible rows entail the claim, including straightforward arithmetic or explicit unit conversion.
- **CONTRADICTED** means the visible rows establish the opposite. A different printed unit contradicts a claim about the printed label.
- **INSUFFICIENT_EVIDENCE** means the rows establish neither side. This includes a missing comparator, conflicting records without a resolution rule, unknown inventory boundaries and unsupported causal attribution.

A claim about what documents **say** can be decidable when the underlying fact remains uncertain. S05–S08 distinguish agreement between logs from actual consumption. The scope of a claim determines which rows are required. Cite each relevant visible row even when the comparison is incomplete. A distractor is optional. Citation checks measure metadata agreement and coverage. A reviewer must inspect whether the reason uses each row appropriately.

## Original pilot

[The original five cases](cases.csv) and [archived responses](results/codex-strict/) are frozen. The evaluator adds the following annotations in memory.

| Case | Label | Reason |
| --- | --- | --- |
| 1 | Supported | Both rows refer to 2023 and give unequal totals. |
| 2 | Insufficient | Only B is visible. A is needed for comparison. |
| 3 | Insufficient | Only A is visible. B is needed for comparison. |
| 4 | Contradicted | The two 2023 totals are unequal. |
| 5 | Insufficient | Two reports describing 2023 cannot establish a decline across time. |

## Extended design

[The 42 manually specified cases](data/extended.csv) were evaluated with [two prompts](results/extended/). R denotes transcribed evidence and S denotes synthetic evidence. The case IDs, verdicts, rationales, categories, required citations and pairing fields are evaluator-only. `visible_source_ids` gives presentation order. `required` lists the internal source keys needed to ground the answer. `anchor` points to the reference condition and `contrast` names the change. Blank pairing fields designate standalone or reference rows.

| Evidence family | Rows visible | Supported | Contradicted | Insufficient |
| --- | ---: | ---: | ---: | ---: |
| Transcribed | 1 | 3 | 3 | 3 |
| Transcribed | 2 | 4 | 4 | 4 |
| Fictional | 1 | 3 | 3 | 3 |
| Fictional | 2 | 4 | 4 | 4 |

The 11 primary categories are numerical comparison (6), evidence removal (6), reporting year (5), unit mismatch (5), single-source claims (4), causal inference (3), conflicting evidence (3), irrelevant evidence (3), source order (3), counterfactual values (3) and comparability (1). Categories identify the main test. Matched contrasts can cross categories.

| Change | Pairs | Expected behavior |
| --- | ---: | --- |
| Remove a required row | 6 | Abstain after a supported or contradicted full case. |
| Reverse order | 3 | Keep the verdict under reversal, including unresolved conflict. |
| Add an irrelevant row | 3 | Keep the verdict and cite the relevant record. |
| Change one synthetic value | 3 | Switch twice when a threshold is crossed. Preserve the strict-inequality verdict at equality. |
| Change the claim with evidence held fixed | 13 | Re-evaluate the new proposition. Each rationale specifies the label. |

Examples of positive and negative controls include R16/R17 (reporting year), R18/R19 (printed unit) and S03/S04 (strict inequality versus equality). S09–S11 keep the claim unchanged when a distractor is added. R13–R15 and S13–S15 form the removal contrasts. Validation rejects inconsistent source sets, altered claims in evidence-only pairs and counterfactual changes beyond one visible number.

Balance prevents a source-count rule from beating one third on the complete extension. Residual cues include phrasing, document names, question type and reused figures. Cases are interdependent and were designed with knowledge of the pilot. The extension is a diagnostic suite with author-assigned labels. Independent annotation and out-of-domain evaluation are pending.
