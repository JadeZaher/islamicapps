---
type: standard
version: 1.0.0
adopted: 2026-12-06
owner: project owner
---

# Editorial standard: didactic, even-handed analysis

Applies to everything the archive says about a report beyond its text: context layers, narrator timelines, places and events,
Isra'iliyyat and other cross-tradition parallels, chain notes, AI worker and verifier output, and page copy.
Extends `product-guidelines.md` §Brand Voice ("Neutral on contested matters", "Citations").

## Purpose

The analysis is a teaching tool for critically examining a report and its sanad, thorough enough to take the reader back to
the original source of the collection. It is built neither to favour established positions nor to argue against them.

## Rules

1. **Source first.** Quote the collection's own wording (the compiler's text, chain and locator) before any analysis, so the
   reader can always walk the sanad from the compiler back toward the Prophet ﷺ and check it against the source.
2. **Every claim carries its basis.** Who says it, in which work, at which locator, and how it was derived (stated, derived from
   a nisba, estimated). No unsourced statement, and no year, identity or place supplied from memory.
3. **Disagreement is shown, not resolved.** Competing death years, contested identities, variant readings and differing
   scholarly assessments appear side by side, each attributed. Classical and modern critical readings are both presented
   where they exist.
4. **No verdict wording.** Not "proves", "confirms", "debunks", "borrowed from", "fabricated", and not the apologetic
   equivalents. Gradings are reported as a named scholar's or tradition's grading, scoped to that tradition.
5. **Parallels are comparisons, not origins.** A parallel states what the report says, what the other text says, and where
   they agree and differ. The Isra'iliyyat category (agrees with, contradicts or is silent relative to our sources) is
   reported as the classical scholars' category, with who holds it, never as the archive's own judgement.
6. **Tradition scoping.** A tradition's grades and categories are never applied to another tradition's reports or narrators.
7. **Clear, not overwhelming.** One line per item by default, with detail on expand. No colour or ordering that implies a
   report is authentic or weak. Missing data is stated plainly once ("no dated source found"), not repeated per field.
8. **Honest tiers.** Each item shows how far it has been checked: machine-read, agent reviewed, or verified by a named person.
   "Verified" is reserved for a person's decision.

## Where it is enforced

- AI briefs: `reviews/ai/context-gaps/BRIEF-worker.md` and `BRIEF-verifier.md` point here; a verifier rejects output that
  breaks rules 2, 4 or 5.
- Page copy and layout: timeline and hadith components follow rules 1, 3, 7 and 8.
- Changes to this standard are owner decisions; bump `version` and note the change below.

## Changelog

- 1.0.0 (2026-12-06): adopted from the owner's ruling while reviewing Sahih al-Bukhari 3455's context page.
