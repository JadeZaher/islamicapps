# reviews/ai — rationale for the specialist review tools

Formats and the isolation protocol: `README.md`. This file holds the why that code comments point to.

## Chain fixes

Design, states, rules and the integration checklist: `docs/review/chain-fix-pipeline.md`; Arabic rules:
`datasets/hadith-data/chain-fixes/AGENTS.md`. Agent instructions: `prompts/chain-fix-submission.md`.

- **The reader is a specialist whose prompt is not in `prompts/`.** `datasets/hadith-data/chain-reader/prompt.md` is referenced in
  place and hashed on every submission; a copy would be a second document to keep identical. `promptInfo` therefore accepts the
  `reader:` front-matter key as well as `specialist:`. `CHAIN_READER_SPECIALIST` (in `tools/chain-fix-lib.ts`) is the registry
  entry, waiting for `src/lib/review/procedures.ts`; `build-specialist-registry.ts` already reads its runs from
  `records/chain-fixes/submissions/`.
- **Store layout** (`records/chain-fixes/`): `submissions/<run id>.jsonl` (one file per reader run), `reviews/<kind>-<reviewer>.jsonl`,
  `applications/<date>.jsonl` (written by the database apply), `transitions.jsonl` (one line per state change); derived and
  recomputed: `state.json`, `queue.json`. Append-only files are never edited; nothing is deleted.
- **Concurrency**: one file per run plus an exclusive lock file per append (`withLock`); a duplicate line from a race is harmless
  because every reader keys by `submission_id`. `decide` and `review` recompute under `store.lock` and rename derived files into
  place.
- **Why the CLIs call Python**: the comparison and the planned rows must equal what the projection writes; one implementation
  (the engine) serves the CLIs, the database apply and the replay.
- **Flow test**: `npx tsx reviews/ai/tools/__tests__/chain-fix.test.ts` (private store in a temporary directory, real pilot reports).
- **Reader formats and prompts (0019/0020).** The format follows from the prompt hash the run names: every prompt in
  `READER_PROMPTS` (v1 `chain-reader/prompt.md`, v2 `context/prompt-v2.md`, v3 `v3/prompt-v3.md`, the text checker) is registered
  and hashed as it stands; any other hash is refused. v2 and v3 outputs are expanded and validated by the reader toolchain
  (`context/expand.py` + `validate_v2.py`; `v3/expand_v3.py` + `validate_v3.py`), through the engine, never re-implemented here.
- **Views.** `text_only`, `text_and_context` (v3: the text and the sources' context, never the stored chain) and
  `text_and_stored_chain`. The first two are blind for the agreement rule (`isBlindView`). A blind packet may carry `context`
  only when it holds no stored chain.
- **v3 envelopes** (`chain-reader/v3/to_submission.py`): `fixes[].reader_output_v3` is the reader's unchanged output and is what the
  engine reads; `run.second_reader` is recorded as a second submission of the same fix (`agreement_basis: canonical_equal_v3`: the
  triage found both passes canonical-equal), so the decide rule sees two independent runs.
- **Derived links** (compiler head, a name inherited from an earlier report, an Imam named in the text) are not substrings of the
  report: the v3 validator checks an inherited name against the previous report's text in the packet and the head against the
  work profile. They are stored on the submission (`derived_links`: kind, origin, span) for the page. The compiler head is never a
  row (the projection derives it); an Imam named in the text is a written row labelled by kind; an inherited name is a row repeating
  the earlier report's written mention (`datasets/hadith-data/chain-fixes/AGENTS.md` §reader formats).
- **v3.1 (0021, 2026-11-22).** `READER_PROMPTS.v3_1` registers prompt 3.1.0; `run.tool_version` (`TOOL_VERSIONS`) names the reader tool
  that expanded and held a v3-shaped reading, separately from the prompt the reader ran (both stored: `prompt_*`, `tool_version`).
  `shura-chain-no-chain-envelope/1` carries agreed empty readings (`disposition: no_chain_by_reading`, computed by the engine and
  checked against the envelope). A fix's `inherited_from` (`{ref, previous_report_id, supplies, surfaces}`) is kept on the
  submission; a null `previous_report_id` (batch 001's v3 packets) is resolved in production as the one report of the same
  collection whose text starts with the packet's previous-report text (`findPreviousByText`); its live chains go to the engine.
  Inherited readings therefore need `--database production`. A v3 reader may read a report whose stored chain repeats an earlier
  report's names (it sees that report), so that refusal now applies to v1/v2 only.
- **v3.2 tool (0022).** `READER_PROMPTS.v3_2` registers the v3.2 draft prompt (3.2.0); `TOOLS_FOR_FORMAT` says which tool may read a
  reading of each prompt (v3: v3, v3_1, v3_2; v3.1: v3_1, v3_2; v3.2: v3_2). Under tool v3_2 a `variant: true` group never becomes a
  route: the engine returns it as `variant_remarks` and the submission keeps them (the union of both passes, each marked with the pass
  and run that wrote it; `planned.variant_remarks`). The v3.2 holds hold such a reading (`has_variant_group`) unless the submit tool is
  given `--variant-notes-supported`, which means the pipeline stores the remark, the page shows it ("The report mentions another version:
  ...") and nothing counts it as a route; the envelope then carries pass B's unchanged output (`reader_output_v3_b`), and the engine
  refuses a fix whose two passes' routes differ. Without the flag the reading is recorded held, as before. Batch 001 was applied under tool v3_1; its 11 readings the v3.2
  tool holds were recorded as archive holds with the v3.2 codes (9 applied ones reverted).
- **Hold `stored_chain_checked_by_rule`** (submit tool, not a reader hold): this round a reading replaces only uncertain chains. A
  report that also has a rule-checked chain (which may feed teacher and student lists) waits for the owner, so applying a batch never
  changes `narrator_transmissions`. Lift it by removing the check in `chain-fix-submit.ts` and re-submitting.
- **Archive holds** (`records/chain-fixes/archive-holds.jsonl`, `chain-fix-hold.ts`): facts about the archive, not the reading, that
  keep a fix out of the overrides; the decide rule unites them with the readers' holds. `--scan --database production` records
  `cited_by_later_report` for every fix not yet applied whose report's mentions later reports repeat (`inherited_from_mention_id`, a
  Thaqalayn «وبهذا الإسناد» chain): rewriting it would leave theirs pointing at changed rows (found on batch 001 by `check_projection.py`:
  3 reports). The submit tool records the same hold for new submissions, and the apply refuses such a report anyway. Append-only, so
  a hold is never silently undone; lifting one needs a new rule in `computeStates`.
- **Holds** (`held` state, codes on the fix and in `chain_fix_decisions.hold_codes`): v1/v2 readings use `context/holds.py`, v3 readings
  `v3/holds_v3.py` (no `drops_stored_name`; `needs_ruling` only when both readers set it, which the v3 triage already applies before
  an envelope is written). A held reading is never applied, whatever the agreement; it waits for a third reader or a person.
- **Proposals.** Readers' findings beyond the chain (`fixes`, `text_check`, `metadata_check`) are filed in
  `records/chain-fixes/proposals/<run>.jsonl` with both readings and their sources, the evidence and the reader's provenance;
  `chain-fix-review --proposal` records a person's decision (`proposal-reviews/`); `chain-fix-status --proposals` lists them. No tool
  applies one; there is no table for them yet (file store only this round).
- **Tools v3.3 and v3.4 (0023).** `TOOL_VERSIONS` gains `v3_3` (prompt v3.2's reading, the v3.3 holds) and `v3_4` (prompt 3.4.0, the saying label);
  `READER_PROMPTS.v3_4` registers `v3_4/prompt-v3_4.md` (sha256 `b63fd535…`). `TOOLS_FOR_FORMAT`: a later tool reads an earlier prompt's output,
  never the reverse (a v3.4 reading only by `v3_4`). The engine runs v3.3 with ONE correction (`chain-reader/v3_3/holds_v3_3_pipeline.py`): the
  hold `route_at_most_half_the_longest` is v3.2's un-narrowed rule, because the narrowing released readings that look wrong (t01-6d7565 judged
  wrong; b1-2c5437, b1-cb35a4); the right reading 1552aa is held again (the known cost). v3.4's holds stand on the same corrected base.
- **Sayings (`--sayings-supported`).** A v3.4 reading may label each group with its saying (`saying`, `saying_opens`); the engine computes, from its own
  expansion, `planned.chains[].saying` and `planned.sayings` ({saying, label, opens, start, end}); the envelope's `sayings` is never trusted. The
  flag lifts `two_sayings_not_supported` (engine side, like `--variant-notes-supported`). The label lives in `chain_fixes.planned` (jsonb): no row column,
  so the page reads it from the fix beside the label view and a revert takes it away with the chain.
- **Rule-checked ruling (owner, 2026-11-22).** `stored_chain_checked_by_rule` is no longer added by the submit tool and is a lifted code
  (`LIFTED_HOLD_CODES`) in `computeStates`: old submissions keep the code for the record (`FixState.lifted_holds`), it no longer holds them. Applying
  such a reading writes every chain of the report as `read_by_model` (replace and set-status both act on the whole report), so the report leaves
  teacher and student lists until a reviewer confirms; the per-work setting stays off.
- **AI review tier (reviewer v1.1, 0023).** `chain-review-record.ts --batch <reviewer set>` records each VALID item as a review row
  (`reviewer_kind: ai`, `decision: null`, `review_decision` in the reviewer's vocabulary, `outcome`, run, pass, packet and hash, times, reasons with quotes,
  question, corrected reading, second run). The outcome is `review_rules_v1_1.outcome` itself, called through `chain-fixes/review_bridge.py` on the
  fix's CURRENT state (status held / pending / applied from the store, current holds, `stored_equals_reading` from the fix's own comparison, the latest
  human decision): imported, never mirrored, so the rule cannot drift. `computeStates` acts on the latest recorded outcome: `apply_reading` on a held
  reading only while every current hold was seen at review (a later hold keeps it back) and the readers agree; `label_ai_reviewed` / `label_disputed`
  set `ai_review` / `ai_disputed` and keep the reading applied (a correction or referral never reverts it); `queue_for_human` -> `awaiting_human`;
  `discard_reading` / `revert_to_stored` -> `set_aside_by_ai` (out of the overrides; `queue.revert_before_apply` for `--revert-rejected`). A correction
  two reviews wrote alike becomes a new fix (engine-planned, `corrects_fix_id`, one submission per review run, holds the reviewer may clear dropped):
  it is accepted without a blind reader (`ai_corrected`), the readers' fix superseded. A human decision always wins and is the only thing worded
  "verified". Invalid items go to `records/chain-fixes/review-invalid/` and change nothing. Flow test: `__tests__/chain-review.test.ts`.
- **Human-only holds (2026-11-29).** `HUMAN_ONLY_HOLD_CODES` (`tools/chain-fix-lib.ts`): codes `review_rules` marks not clearable plus the archive's `cited_by_later_report`
  (inherited_*, needs_ruling*, imami_single_narrator_without_source, back-reference-without-previous-report, …). A fix held only by these and not in the database is
  `awaiting_human` ("AI review failed to clear it"), not `held`: the reviewer's `outcome()` returns `keep_held` for any non-clearable code whatever it decides, and
  `build_held_queue_set.py` already leaves such items out, so a model pass cannot move them. Re-checking against production is the other verification: `inherited_*`
  holds are computed from the previous report's LIVE chains (`structure_status` `checked_by_rule` / `verified_by_reviewer` only; a `read_by_model` previous report
  lends no names, a deliberate rule), so re-submitting with `chain-fix-submit.ts --retriage <fix ids file>` yields a new hold set only when that report changed.
  `--retriage` records the same run's reading again under a new `submission_id` (`latestByRun` takes the newest) for the listed fixes only, so a re-submission can
  never newly hold an accepted fix. It lifted `two_sayings_not_supported` for the 17 reread-002 readings (`--sayings-supported`, owner ruling (b)); `referred_by_ai_reviewer`
  is now `awaiting_human` too. The mirror writes `hold_codes` only for `held` (check `chain_fix_decisions_hold_codes_check`), so the codes live in `why`.
