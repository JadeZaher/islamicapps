/**
 * Flow test for the context gap-fill CLI against the real database seam: every command runs inside ONE transaction
 * that is rolled back at the end, so nothing persists. Needs DATABASE_URL_PRODUCTION (the only database; no dev DB).
 * Run: npx tsx src/scripts/db/__tests__/gapfill-cli.test.ts
 */
import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { config } from 'dotenv';
import postgres from 'postgres';

const SCRATCH = `.omc/test-web-captures-${process.pid}`;
process.env.GAPFILL_WEB_CAPTURE_DIR = SCRATCH; // set before sources.ts loads

const MIZZI = 'datasets/sources/external/openiti-0742Mizzi.TahdhibKamal/0742Mizzi.TahdhibKamal.Shamela0003722-ara1.mARkdown';
const JABIR = 'narrator:rawi:11271';
const BASRA = 'location:77bc3893c0fbc9c2d2a95ce2';
const RUN = ['--run', 'flowtest', '--agent', 'test'];

class Rollback extends Error {}

async function main(): Promise<void> {
  config({ path: '.env.local', quiet: true });
  const url = process.env.DATABASE_URL_PRODUCTION;
  if (!url) { console.log('gapfill-cli flow test skipped: DATABASE_URL_PRODUCTION not set'); return; }
  const { runCommand } = await import('../context-gaps/gapfill-cli');
  const { REPO_ROOT } = await import('../context-gaps/sources');
  const db = postgres(url, { max: 1, onnotice: () => {} });
  const run = async (tx: postgres.TransactionSql, ...argv: string[]) => {
    const outputs: unknown[] = [];
    await runCommand(tx, argv, (value) => outputs.push(value));
    return outputs[outputs.length - 1] as Record<string, unknown>;
  };
  const refuses = async (tx: postgres.TransactionSql, pattern: RegExp, ...argv: string[]) =>
    assert.rejects(tx.savepoint((sp) => runCommand(sp, argv, () => {})), pattern);
  try {
    await db.begin(async (tx) => {
      // Clean slate for the test narrator inside the (rolled-back) transaction: real runs may already have filled him.
      for (const table of ['narrator_bios', 'narrator_residences', 'narrator_locations', 'narrator_affiliations', 'narrator_field_reviews', 'narrator_lifespan_estimates']) {
        await tx.unsafe(`delete from ${table} where narrator_id = $1`, [JABIR]);
      }
      await tx`delete from context_gap_outcomes where subject_id = ${JABIR}`;

      // Flow 1: an agent fills Jabir ibn Zayd's death year and Basra residence from al-Mizzi.
      const before = await run(tx, 'show', JABIR);
      assert.equal(before.bio, null);
      const deathQuote = 'قال أحمد بن حنبل، وعمرو بن علي، والبخاري: مات سنة ثلاث وتسعين.';
      const bio = await run(tx, 'bio', '--narrator', JABIR, '--death', '93', '--source', MIZZI, '--quote', deathQuote,
        '--locator', 'Tahdhib al-Kamal, entry 866', '--confidence', 'conflict', '--tradition', 'Sunni', ...RUN);
      const [bioRow] = await tx`select b.death_year_hijri, b.status::text, c.review_state::text as cstate, c.source_file, c.claim_meta->>'confidence' as confidence
        from narrator_bios b join citations c on c.id = b.citation_id where b.narrator_id = ${JABIR}`;
      assert.deepEqual({ ...bioRow }, { death_year_hijri: 93, status: 'proposed', cstate: 'candidate_only', source_file: MIZZI, confidence: 'conflict' });
      // Idempotent: the same write reuses the citation and does not add a second one.
      const again = await run(tx, 'bio', '--narrator', JABIR, '--death', '93', '--source', MIZZI, '--quote', deathQuote, ...RUN);
      assert.equal(again.citation_id, bio.citation_id);

      const residence = await run(tx, 'residence', '--narrator', JABIR, '--location', BASRA, '--role', 'resided',
        '--source', MIZZI, '--quote', 'وأبو زرعة: بصري ثقة', '--locator', 'entry 866', ...RUN);
      assert.equal(residence.created, true);

      // Unhappy path: a quote that is not in the file writes nothing at all.
      await refuses(tx, /quote not found/, 'affiliation', '--narrator', JABIR, '--kind', 'tribe', '--label', 'Azd',
        '--source', MIZZI, '--quote', 'هذا نص غير موجود في الكتاب أصلا', ...RUN);
      const [{ n: affiliations }] = await tx`select count(*)::int as n from narrator_affiliations where narrator_id = ${JABIR} and retired_at is null`;
      assert.equal(affiliations, 0);
      // A phrase many entries repeat cannot anchor this narrator's entry (it would share one citation at the first hit).
      await refuses(tx, /occurs 23 times/, 'affiliation', '--narrator', JABIR, '--kind', 'tribe', '--label', 'Azd',
        '--source', MIZZI, '--quote', 'بصري ثقة', ...RUN);
      await refuses(tx, /not in any manifest/, 'bio', '--narrator', JABIR, '--death', '93', '--source', 'package.json', '--quote', '"name": "islamicapps"', ...RUN);

      // Flow 2: verifier reviews -> row + citation agent_reviewed, narrator field flagged; the row is then frozen.
      await refuses(tx, /--claim-checked/, 'review', '--table', 'residences', '--id', String(residence.id), ...RUN);
      await run(tx, 'review', '--table', 'residences', '--id', String(residence.id), '--claim-checked', ...RUN);
      await run(tx, 'review', '--table', 'bios', '--id', JABIR, '--claim-checked', ...RUN);
      const [reviewed] = await tx`select r.review_state::text as rstate, c.review_state::text as cstate from narrator_residences r join citations c on c.id = r.citation_id where r.id = ${String(residence.id)}`;
      assert.deepEqual({ ...reviewed }, { rstate: 'agent_reviewed', cstate: 'agent_reviewed' });
      const fields = (await tx`select field from narrator_field_reviews where narrator_id = ${JABIR} and retired_at is null order by field`).map((row) => row.field);
      assert.deepEqual(fields, ['dates', 'residences']);
      await refuses(tx, /never overwritten/, 'residence', '--narrator', JABIR, '--location', BASRA, '--role', 'resided',
        '--source', MIZZI, '--quote', 'وأبو زرعة: بصري ثقة', ...RUN);

      // Flow 3: a web citation (agent-saved page) -> event at Basra -> reviewed event is visible through the public view.
      const page = join(REPO_ROOT, SCRATCH, 'saved.html');
      mkdirSync(join(REPO_ROOT, SCRATCH), { recursive: true });
      writeFileSync(page, '<html><body><script>ignore()</script><p>In 75 AH al-Hajjaj ibn Yusuf was appointed governor of Iraq, including Basra.</p></body></html>');
      const pageUrl = 'https://en.wikipedia.org/wiki/Al-Hajjaj_ibn_Yusuf';
      const captured = await run(tx, 'capture', '--url', pageUrl, '--saved-file', page);
      assert.match(String(captured.localPath), new RegExp(`^${SCRATCH}/en.wikipedia.org/[0-9a-f]{64}\\.txt$`));
      const event = await run(tx, 'event', '--key', 'hajjaj-governor-iraq', '--title', 'al-Hajjaj appointed governor of Iraq', '--start', '75',
        '--track', 'political', '--location', BASRA, '--url', pageUrl, '--quote', 'al-Hajjaj ibn Yusuf was appointed governor of Iraq',
        '--source-work', 'Wikipedia (en): Al-Hajjaj ibn Yusuf', ...RUN);
      const published = async () => (await tx`select count(*)::int as n from published_historical_events where id = ${String(event.id)}`)[0].n;
      assert.equal(await published(), 0);
      await run(tx, 'review', '--table', 'events', '--id', String(event.id), '--claim-checked', ...RUN);
      assert.equal(await published(), 1);
      await refuses(tx, /blocks AI crawlers/, 'capture', '--url', 'https://shamela.ws/book/1');
      await refuses(tx, /sparql only/, 'capture', '--url', 'https://www.wikidata.org/wiki/Q1');

      // Flow 4: every field ends in an outcome; no_source_found must list what was searched.
      await refuses(tx, /--searched/, 'outcome', '--subject', `narrator:${JABIR}`, '--field', 'teachers_students', '--outcome', 'no_source_found', ...RUN);
      await run(tx, 'outcome', '--subject', `narrator:${JABIR}`, '--field', 'teachers_students', '--outcome', 'no_source_found',
        '--searched', 'Tahdhib al-Kamal entry 866 (no rawa an list read); Tahdhib al-Tahdhib entry 61; Siyar (Dhahabi) vol. 4', ...RUN);
      // Search ladder (2026-12-01): two works are not enough for a negative, and a Companion's dates never end in one.
      await refuses(tx, /need at least 3/, 'outcome', '--subject', JABIR, '--field', 'identity', '--outcome', 'no_source_found',
        '--searched', 'Taqrib entry 865; Wikidata SPARQL label search', ...RUN);
      await refuses(tx, /Companion\/Imam\/register figure/, 'outcome', '--subject', 'narrator:imam:1', '--field', 'residences', '--outcome', 'no_source_found',
        '--searched', 'Taqrib; Tahdhib al-Kamal; Ibn Sad Tabaqat', ...RUN);
      const shown = await run(tx, 'show', JABIR);
      assert.equal((shown.outcomes as unknown[]).length, 1);
      const [{ n: ledgerRows }] = await tx`select count(*)::int as n from context_gap_writes where run_id = 'flowtest'`;
      assert.ok(ledgerRows >= 6, `ledger rows: ${ledgerRows}`);

      // Flow 6: a nisba-derived place link stores its citation on the link (0033), reviews, and explains itself on the page.
      const link = await run(tx, 'link-location', '--narrator', JABIR, '--location', BASRA, '--relation', 'resided', '--source', MIZZI,
        '--quote', 'الجوفي، البصري', '--inference', 'derived_from_nisba', '--confidence', 'medium', ...RUN);
      const [linkRow] = await tx`select citation_id from narrator_locations where id = ${Number(link.id)}`;
      assert.equal(linkRow.citation_id, link.citation_id);
      await run(tx, 'review', '--narrator', JABIR, '--field', 'locations', '--claim-checked', ...RUN);
      const [placeRow] = await tx`select nl.id::text as id, nl.relation::text as role, nl.location_id, l.name as place_name, l.name_arabic as place_name_ar,
          l.latitude, l.longitude, null::text as qid, null::text as label, null::int as year_min, null::int as year_max, 'agent_reviewed' as review_state,
          c.id as c_id, c.quote_ar, c.quote_en, c.locator as c_locator, c.volume as c_volume, c.page as c_page, c.url as c_url, c.review_state::text as c_state,
          c.claim_meta, w.title as work_title, w.title_ar as work_title_ar, w.author as work_author, null::text as edition
        from narrator_locations nl join locations l on l.id = nl.location_id join citations c on c.id = nl.citation_id join bibliographic_works w on w.id = c.work_id
        where nl.id = ${Number(link.id)}`;
      // CSS modules are a bundler feature: pre-seed the require cache so the component module loads under plain Node.
      const cssPath = join(REPO_ROOT, 'src/components/timeline/timeline.module.css');
      const classNames = new Proxy({}, { get: (_target, key) => String(key) });
      (require.cache as Record<string, unknown>)[cssPath] = { id: cssPath, filename: cssPath, loaded: true, exports: { __esModule: true, default: classNames } };
      const { toItem } = await import('../../../db/queries/narrator-places-rules');
      const { NarratorPlaces, explainerRows } = await import('../../../app/narrator/[id]/components/NarratorPlaces');
      const { renderToStaticMarkup } = await import('react-dom/server');
      const { createElement } = await import('react');
      // The explainer facts the page shows for this link (CitationLink itself is rendered by the timeline tests).
      const item = toItem('link', placeRow);
      assert.equal(item.place_name, 'Basra');
      assert.equal(item.explainer?.quote_ar, 'الجوفي، البصري');
      const facts = Object.fromEntries(explainerRows(item.explainer!, item.review_state));
      assert.deepEqual(facts, { Derived: 'Inferred from the nisba (name)', Confidence: 'medium', 'Work date': 'Author died 742 AH' });
      assert.equal(item.explainer?.citation.review_state, 'agent_reviewed'); // CitationLink renders it as the "Agent reviewed" tag
      const empty = renderToStaticMarkup(createElement(NarratorPlaces, { places: { items: [], searched: [{ field: 'residences', sources: ['Taqrib', 'Tahdhib al-Kamal'] }] } }));
      assert.match(empty, /No place is recorded yet\.[\s\S]*Taqrib; Tahdhib al-Kamal/);

      // Flow 7: an estimated start bound (widest window) rests on the cited death year; reviewed, it opens the window.
      await refuses(tx, /cited death year/, 'lifespan', '--narrator', JABIR, '--bound', 'end', '--year', '100', '--basis', 'typical_lifespan',
        '--reasoning', 'x', '--citations', String(bio.citation_id), ...RUN);
      await refuses(tx, /needs evidence/, 'lifespan', '--narrator', JABIR, '--bound', 'start', '--year', '13', '--basis', 'tabaqa', '--reasoning', 'x', ...RUN);
      // A teacher/student bound with only one quote is refused at write time (relation + that person's death year).
      await refuses(tx, /needs two citations/, 'lifespan', '--narrator', JABIR, '--bound', 'start', '--year', '13', '--basis', 'teacher_death',
        '--reasoning', 'x', '--citations', String(bio.citation_id), ...RUN);
      const estimate = await run(tx, 'lifespan', '--narrator', JABIR, '--bound', 'start', '--year', '13', '--basis', 'typical_lifespan',
        '--reasoning', 'died 93; start = 93 - 80 = 13 (widest defensible)', '--citations', String(bio.citation_id), ...RUN);
      await run(tx, 'outcome', '--subject', JABIR, '--field', 'lifespan', '--outcome', 'filled', '--rows', String(estimate.id), ...RUN);
      await run(tx, 'review', '--table', 'lifespans', '--id', String(estimate.id), '--claim-checked', ...RUN);
      const [estimateRow] = await tx`select year_hijri, review_state::text as state from narrator_lifespan_estimates where id = ${String(estimate.id)}`;
      assert.deepEqual({ ...estimateRow }, { year_hijri: 13, state: 'agent_reviewed' });
      // A rejected row reopens the outcome that listed it, so a resumed run researches the field again.
      const tribe = await run(tx, 'affiliation', '--narrator', JABIR, '--kind', 'tribe', '--label', 'Azd', '--source', MIZZI, '--quote', '866 - ع: جابر بن زيد الأزدي', ...RUN);
      await run(tx, 'outcome', '--subject', JABIR, '--field', 'affiliations', '--outcome', 'filled', '--rows', String(tribe.id), ...RUN);
      await run(tx, 'review', '--table', 'affiliations', '--id', String(tribe.id), '--reject', '--reason', 'test', ...RUN);
      const open = await tx`select 1 from context_gap_outcomes where subject_id = ${JABIR} and field = 'affiliations' and retired_at is null`;
      assert.equal(open.length, 0);

      // Flow 8: report context (0035). A motif is tagged from a clause of the report; a clause not in the Arabic is refused;
      // the writer cannot review its own row; a second agent's review publishes it (agent_reviewed).
      const REPORT = 'hadith:k6:3312'; // Sahih al-Bukhari 3455: «كانت بنو إسرائيل تسوسهم الأنبياء ... لا نبي بعدي ... فوا ببيعة الأول فالأول»
      // Clean slate (rolled back): the real pilot rows for this report already exist and are reviewed, hence frozen.
      await tx`delete from hadith_motif_tags where hadith_id = ${REPORT}`;
      await tx`delete from external_tradition_parallels where hadith_id = ${REPORT} and id like 'etp:gf:%'`;
      const WRITER = ['--run', 'flowtest', '--agent', 'writer'];
      const VERIFIER = ['--run', 'flowtest', '--agent', 'verifier'];
      await refuses(tx, /does not occur in the Arabic/, 'motif', '--hadith', REPORT, '--tag', 'bay-a', '--quote', 'جملة ليست في هذا الحديث', ...WRITER);
      await refuses(tx, /--tag must be one of/, 'motif', '--hadith', REPORT, '--tag', 'not-in-vocabulary', '--quote', 'لا نبي بعدي', ...WRITER);
      const motif = await run(tx, 'motif', '--hadith', REPORT, '--tag', 'prophethood-finality', '--quote', 'وإنه لا نبي بعدي', ...WRITER);
      assert.equal(motif.created, true);
      assert.equal((await run(tx, 'motif', '--hadith', REPORT, '--tag', 'prophethood-finality', '--quote', 'وإنه لا نبي بعدي', ...WRITER)).id, motif.id); // idempotent
      const [tagRow] = await tx`select t.name, t.origin::text as origin, m.review_state::text as state, length(m.bound_arabic_sha256) as sha_len
        from hadith_motif_tags m join motif_tags t on t.id = m.motif_tag_id where m.id = ${Number(motif.id)}`;
      assert.deepEqual({ ...tagRow }, { name: 'Finality of prophethood', origin: 'ai_research', state: 'candidate_only', sha_len: 64 });
      await refuses(tx, /a different --agent must review/, 'review', '--table', 'motifs', '--id', String(motif.id), '--claim-checked', ...WRITER);
      await run(tx, 'review', '--table', 'motifs', '--id', String(motif.id), '--claim-checked', ...VERIFIER);
      const [motifAfter] = await tx`select review_state::text as state from hadith_motif_tags where id = ${Number(motif.id)}`;
      assert.equal(motifAfter.state, 'agent_reviewed');
      await refuses(tx, /never overwritten/, 'motif', '--hadith', REPORT, '--tag', 'prophethood-finality', '--quote', 'لا نبي بعدي', ...WRITER);

      // Flow 9: a cited parallel. The external text is an agent-saved Sefaria page (captured under the allowlisted host); the report clause is
      // verified against hadiths.text_ar; "agrees" needs a scholar who holds the category and a quote of OUR text; verdict language is refused.
      const sefariaPage = join(REPO_ROOT, SCRATCH, 'sefaria.json');
      writeFileSync(sefariaPage, JSON.stringify({ ref: 'I Samuel 8:4-7', versions: [{ versionTitle: 'The Holy Scriptures: A New Translation (JPS 1917)', license: 'Public Domain',
        text: ['And the LORD said unto Samuel: Hearken unto the voice of the people in all that they say unto thee'] }] }));
      const sefariaUrl = 'https://www.sefaria.org/api/v3/texts/I_Samuel.8.7?version=english';
      await run(tx, 'capture', '--url', sefariaUrl, '--saved-file', sefariaPage);
      const evenHanded = 'The report, in the collection\'s wording, says Banu Isra\'il were led by prophets, one succeeding another. The passage in 1 Samuel 8 has the elders asking Samuel for a king while he is judge; '
        + 'it speaks of a judge-prophet and a request for a king, where the report speaks of prophets and of caliphs after the Prophet. Classical commentators and critical scholars read the relation differently.';
      const parallelArgs = ['parallel', '--hadith', REPORT, '--tradition', 'jewish', '--relation', 'structural_parallel', '--isra-iliyyat', 'silent',
        '--hadith-quote', 'كانت بنو إسرائيل تسوسهم الأنبياء', '--url', sefariaUrl, '--quote', 'Hearken unto the voice of the people in all that they say unto thee',
        '--source-work', 'The Holy Scriptures: A New Translation (JPS 1917) (via Sefaria)', '--locator', '1 Samuel 8:7', '--analysis', evenHanded];
      await refuses(tx, /verdict language/, ...parallelArgs.map((arg) => (arg === evenHanded ? `${evenHanded} This proves the report was borrowed from it.` : arg)), ...WRITER);
      await refuses(tx, /does not occur in the Arabic/, ...parallelArgs.map((arg) => (arg === 'كانت بنو إسرائيل تسوسهم الأنبياء' ? 'كانت بنو إسرائيل تسوسهم الملوك' : arg)), ...WRITER);
      await refuses(tx, /needs --held-by/, ...parallelArgs.map((arg) => (arg === 'silent' ? 'agrees' : arg)), ...WRITER);
      const parallel = await run(tx, ...parallelArgs, '--tradition', 'jewish', ...WRITER);
      const [parallelRow] = await tx`select p.tradition_source, p.isra_iliyyat_status::text as status, p.review_state::text as state, p.hadith_quote_ar, p.note, c.claim_meta->>'tradition' as claim_tradition, c.claim_meta->>'license' as licence
        from external_tradition_parallels p join citations c on c.id = p.citation_id where p.id = ${String(parallel.id)}`;
      assert.equal(parallelRow.tradition_source, 'biblical');
      assert.equal(parallelRow.status, 'MASKUT_ANHU');
      assert.equal(parallelRow.state, 'candidate_only');
      assert.equal(parallelRow.claim_tradition, 'jewish');
      assert.match(String(parallelRow.note), /Report, in the collection's wording: «كانت بنو إسرائيل تسوسهم الأنبياء»/);
      assert.equal((await run(tx, ...parallelArgs, ...WRITER)).id, parallel.id); // idempotent on (report, citation)
      await refuses(tx, /a different --agent must review/, 'review', '--table', 'parallels', '--id', String(parallel.id), '--claim-checked', ...WRITER);
      await run(tx, 'review', '--table', 'parallels', '--id', String(parallel.id), '--claim-checked', ...VERIFIER);
      const [parallelAfter] = await tx`select p.review_state::text as state, c.review_state::text as cstate from external_tradition_parallels p join citations c on c.id = p.citation_id where p.id = ${String(parallel.id)}`;
      assert.deepEqual({ ...parallelAfter }, { state: 'agent_reviewed', cstate: 'agent_reviewed' });
      // A reviewed parallel is never overwritten; "agrees" is a second row (other quote) with our side quoted and attributed: the Qur'an text (Tanzil) is the file the parallel is compared with.
      const agreeing = await run(tx, ...parallelArgs.map((arg) => (arg === 'silent' ? 'agrees' : arg.startsWith('Hearken unto') ? 'And the LORD said unto Samuel' : arg)), '--held-by', 'classical tripartite rule (Ibn Kathir, introduction to the Tafsir)',
        '--our-source', 'datasets/sources/external/quran-tanzil/quran-simple-clean.txt', '--our-quote', 'ابعث لنا ملكا نقاتل في سبيل الله',
        '--locator', '1 Samuel 8:7 (agrees variant)', ...WRITER);
      const [agreeRow] = await tx`select isra_iliyyat_status::text as status, note from external_tradition_parallels where id = ${String(agreeing.id)}`;
      assert.equal(agreeRow.status, 'MUWAFIQ');
      assert.match(String(agreeRow.note), /as applied by classical tripartite rule[\s\S]*Compared with: «ابعث لنا ملكا نقاتل في سبيل الله»/);

      // Flow 5: --dry-run validates and leaves nothing behind.
      await run(tx, 'affiliation', '--narrator', JABIR, '--kind', 'tribe', '--label', 'Azd (dry)', '--source', MIZZI, '--quote', '866 - ع: جابر بن زيد الأزدي', '--dry-run', ...RUN);
      const [{ n: dry }] = await tx`select count(*)::int as n from narrator_affiliations where narrator_id = ${JABIR} and label = 'Azd (dry)'`;
      assert.equal(dry, 0);
      throw new Rollback();
    });
  } catch (error) {
    if (!(error instanceof Rollback)) throw error;
  } finally {
    rmSync(join(REPO_ROOT, SCRATCH), { recursive: true, force: true });
    await db.end({ timeout: 5 });
  }
  console.log('gapfill-cli flow tests passed (transaction rolled back).');
}

void main().catch((error) => { console.error(error); process.exitCode = 1; });
