# Chronology identity audit (production, 2026-12-06)

Read-only. Question: which chain mentions resolve to a narrator whose lifespan contradicts the neighbouring transmitter, the failure class behind Abu Hazim (k6:3312 pos 4) and Ghundar (k6:3312, k6:12163 pos 1)? Nothing was corrected: every row below is a candidate that needs a cited reading before any identity changes.

## Method

- Pairs: adjacent live mentions in a live chain (`position` and `position + 1`, student above teacher, the rule `narrator_transmissions` uses), both `link_kind = 'person'`, both with a `narrator_id`, two different narrators. 106,246 mention pairs (93,253 Sunni, 12,081 Imami, 912 Ibadi); 50,666 have both death years (7,509 distinct narrator pairs). Years are `narrator_lifespans.death_max` / `birth_min` (curated death, else lexicon); 0 is treated as missing.
- Distribution of (student death minus teacher death): over the 50,666 dated mention pairs p1 -9, p5 15, median 42, p95 66, p99 83; over the 7,509 distinct pairs p5 0, median 40, p95 70, p99 108, p99.9 167. The chronology guard measured the same median (42, `pg_export/AGENTS.md` §Chain chronology).
- Flag, first rule that applies:
  1. `student_outlived_teacher_gt100`: student died more than 100 years after the teacher (about p98.6 of distinct pairs; a student who is 10 at the teacher's death must reach 110).
  2. `teacher_outlived_student_gt40`: teacher died more than 40 years after the student (distinct-pair p0.5 is -60 and the guard cuts at 60; 40 is tighter on purpose, since this audit only lists candidates).
  3. `student_born_after_teacher_died`: student born more than 20 years (irsal allowance) after the teacher died.
  4. `teacher_born_after_student_died`.
- Sensitivity (mentions / distinct pairs): 80 and 30 years 773 / 371; 100 and 40 (used) 356 / 181 by death years, plus 3 by birth; 120 and 60 119 / 64.
- Tabaqa: `narrator_lexicon_profiles.tabaqah_raw` has four classes (Companion, Tabi', Taba' Tabi', "3rd Century AH"), too coarse for a numeric rule, so it is a separate signal: a student whose class is earlier than his teacher's. 56,774 mention pairs carry a class on both sides; 260 mentions (144 distinct pairs, 236 hadiths) invert, and 105 of those have no usable death year on one side, so tabaqa adds coverage the years cannot.
- Blame: both ends of a flagged pair are counted, because a pair cannot say which end is wrong. `ratio` = flagged mentions over that narrator's dated-neighbour mentions; a wrong identity has a high ratio, a correct narrator beside one has a low one.

## Headline numbers

- Flagged: 359 mentions of 50,666 dated pairs (0.7%), 184 distinct narrator pairs, 292 hadiths, all Sunni (223 mentions by rule 1, 133 by rule 2, 3 by rule 3).
- 128 mentions (51 distinct pairs) are attested teacher/student in the lexicon's own lists (`narrator_teachers`); 231 are not. An attested pair is more likely a lexicon date slip than a wrong identity.
- 227 narrators are involved; 77 in 3 or more flagged mentions; 32 with ratio 0.5 or higher (19 of them in 2 or more mentions).
- 280 flagged mentions sit in `checked_by_rule` chains, 56 in `read_by_model`, 23 in `uncertain`.
- Tabaqa inversions (separate signal): 260 mentions, 144 pairs.

## Top suspects (ratio at least 0.25, at least 5 flagged mentions, by flagged mentions)

Each line: narrator id, Arabic name, lexicon death, tabaqa, flagged / dated-neighbour mentions (ratio), partners, worst partners with their death years, sample hadith ids.

- **narrator:rawi:20226** خالد بن الحارث بن عبيد, d. 106 AH, Succ. (Taba' Tabi') [8th generation]: 77 / 99 (0.78), 26 partners, 22 unattested.
  - student حميد بن مسعدة بن المبارك (d.244, 11x, student_outlived_teacher_gt100) ;; student محمد بن المثنى أبو موسى  الزمن (d.252, 10x, student_outlived_teacher_gt100) ;; teacher شعبة بن الحجاج (d.160, 8x, teacher_outlived_student_gt40) ;; student إسماعيل بن مسعود الجحدري (d.248, 7x, student_outlived_teacher_gt100)
  - hadith:k6:10614,hadith:k6:10900,hadith:k6:11333,hadith:k6:11579
- **narrator:rawi:34207** محمد بن سنان بن يزيد, d. 271 AH, 3rd Century AH [11th generation]: 18 / 18 (1.00), 3 partners, 3 unattested.
  - teacher فليح بن سليمان (d.168, 15x, student_outlived_teacher_gt100) ;; teacher همام بن يحيى بن دينار (d.165, 2x, student_outlived_teacher_gt100) ;; teacher إبراهيم بن طهمان (d.168, 1x, student_outlived_teacher_gt100)
  - hadith:k6:1298,hadith:k6:19308,hadith:k6:2051,hadith:k6:2258
- **narrator:rawi:30373** محمد بن حرب بن حرمان النشائي, d. 255 AH, 3rd Century AH [10th generation]: 16 / 27 (0.59), 2 partners, 16 unattested.
  - teacher محمد بن الوليد بن عامر الزبيدي (d.149, 15x, student_outlived_teacher_gt100) ;; student عبد الأعلى بن مسهر أبو مسهر الغساني (d.212, 1x, teacher_outlived_student_gt40)
  - hadith:k6:13226,hadith:k6:24929,hadith:k6:24939,hadith:k6:25239
- **narrator:rawi:20459** محمد بن الوليد بن عامر الزبيدي, d. 149 AH, Succ. (Taba' Tabi') [7th generation]: 15 / 48 (0.31), 1 partners, 15 unattested.
  - student محمد بن حرب بن حرمان النشائي (d.255, 15x, student_outlived_teacher_gt100)
  - hadith:k6:13226,hadith:k6:24929,hadith:k6:24939,hadith:k6:25239
- **narrator:rawi:30430** حميد بن مسعدة بن المبارك, d. 244 AH, 3rd Century AH [10th generation]: 11 / 41 (0.27), 1 partners, 11 unattested.
  - teacher خالد بن الحارث بن عبيد (d.106, 11x, student_outlived_teacher_gt100)
  - hadith:k6:10614,hadith:k6:18140,hadith:k6:20733,hadith:k6:26288
- **narrator:rawi:101** عبد الله بن عبد الأسد أبو سلمة رضي الله عنه (Abu Salamah), d. 4 AH, Comp.(RA) [1st Generation]: 10 / 19 (0.53), 1 partners, 10 unattested.
  - teacher أبو هريرة  عبد الرحمن بن صخر الدوسي   رضي الله عنه (d.59, 10x, teacher_outlived_student_gt40)
  - hadith:k6:19367,hadith:k6:21285,hadith:k6:21308,hadith:k6:21582
- **narrator:rawi:20395** عبد الرحمن بن يزيد بن جابر الأزدي, d. 154 AH, Succ. (Taba' Tabi') [7th generation]: 8 / 30 (0.27), 4 partners, 8 unattested.
  - student إبراهيم النخعي (d.96, 2x, teacher_outlived_student_gt40) ;; student عمارة بن عمير التيمي (d.100, 2x, teacher_outlived_student_gt40) ;; teacher عبد الله بن مسعود  رضي الله عنه (d.32, 2x, student_outlived_teacher_gt100) ;; teacher أبو مسعود الأنصاري البدري عقبة بن عمر  رضي الله عنه (d.40, 2x, student_outlived_teacher_gt100)
  - hadith:k6:10791,hadith:k6:10792,hadith:k6:4524,hadith:k6:4812
- **narrator:rawi:10** أبو عبيدة بن الجراح رضي الله عنه (Abu 'Ubaidah ibn al-Jarrah), d. 18 AH, Comp.(RA) [1st Generation]: 7 / 17 (0.41), 4 partners, 7 unattested.
  - student أبو إسحاق السبيعي عمرو بن عبد الله (d.129, 3x, student_outlived_teacher_gt100) ;; student خصيف بن عبد الرحمن (d.137, 2x, student_outlived_teacher_gt100) ;; student عطاء بن السائب الثقفي (d.136, 1x, student_outlived_teacher_gt100) ;; student علي بن بذيمة (d.130, 1x, student_outlived_teacher_gt100)
  - hadith:k6:16205,hadith:k6:17078,hadith:k6:20243,hadith:k6:20849
- **narrator:rawi:11716** عنبسة بن سعيد بن العاص بن سعيد, d. 100 AH, Follower(Tabi') [3rd Generation]: 6 / 6 (1.00), 1 partners, 6 unattested.
  - teacher يونس بن يزيد بن أبي النجاد (d.160, 6x, teacher_outlived_student_gt40)
  - hadith:k6:1019,hadith:k6:17021,hadith:k6:17142,hadith:k6:19205

Reading notes (observations from the table, not verified identifications):

- 20226 (Khalid b. al-Harith): lexicon death 106 AH against students who died 244 to 252 and a teacher who died 160. 77 flagged mentions over 26 partners point at one record or its death year rather than 77 separate misreadings; the highest-value single check.
- 34207: all 18 of its dated mentions are flagged (it is a student of narrators who died 165 to 168 while dying 271), so the identity standing on these mentions is probably a later namesake. Same class as the Ghundar case.
- 30373 and 20459 are two ends of one pair repeated 15 times (d.255 student of d.149), none attested in the lexicon.
- 101 (d.4 AH) appears as a student of Abu Hurayra (d.59) in 10 mentions: a kunya shared by two men is the first thing to look at.
- 11716 is flagged in 6 of 6 and 10 (d.18) as teacher of students who died 129 to 137: both look like same-name confusion.
- 20459 and 30430 are the other ends of pairs headed by 30373 and 20226; fix the primary suspect first and re-run.

No row is a verified error; each needs a rijal citation before correction.

## What this audit does not catch

- The k6:3312 Abu Hazim case itself: its neighbour Furat al-Qazzaz (pos 3) has no death year, so no dated adjacent pair exists, and Salama b. Dinar (d.133) sits chronologically fine beside Shu'ba (d.160). The case turned on place and teacher, not on a date clash. A rule across an undated link, or the lexicon's places of stay (`source_fields`), would be the next signal.
- Ghundar (rawi 20278) was not a standing identity in those two chains (the mentions are unresolved), so no pair existed.
- Mentions the chronology guard already withheld carry no `narrator_id` and are outside the list by construction.

## Reproduce

The same rule runs as a warning in `verify-data` (`reported.chronology_identity_suspects`, constant `CHRONOLOGY_SUSPECT_PAIRS_SQL` in `src/db/load/verify-data.ts`): `npx tsx src/db/load/verify-data-cli.ts --database production --confirm-production`.

