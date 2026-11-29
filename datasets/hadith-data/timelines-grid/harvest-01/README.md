# harvest-01

First contact-grid batch. 2026-11-29 re-backing: rows that cited the Ibn Sa'd Wikisource v7 file (a ~4.5 KB table of contents, now in `datasets/sources/external/_retired/`) were re-cited to the full OpenITI Ibn Sa'd (`openiti-0230IbnSacd.TabaqatKubra/`) or al-Mizzi, *Tahdhib al-Kamal*. Every quote is verified against its entry by `tools/rebuild-ibnsad.mjs`.

- `_orig-2026-11-29/`: original jsonl plus `retired-db-rows.jsonl` (production rows deleted because no source backed them: Malik legal-school affiliation, Sufyan al-Thawri "studied in Kufa", Baghdad 145-230 AH snapshot, the old TOC citation). Done by `tools/retire-unbacked.ts`.
- Relabelled to what the text says: al-Hasan's "anti-Qadari" tendency became "devout ascetic scholar"; Ibn Sirin's draper row lost "in Basra".
- Residence year ranges are the original estimates; the sources back place and role, not the years.
