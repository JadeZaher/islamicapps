/**
 * The `gapfill_writer` role (src/db/ops/gapfill-writer-role.sql): the CLI's real flows work under it, and everything
 * outside them is refused by the database. Every statement runs in one rolled-back transaction, so nothing persists.
 * Needs DATABASE_URL_GAPFILL. Run: npx tsx src/scripts/db/__tests__/gapfill-role.test.ts
 */
import assert from 'node:assert/strict';
import { config } from 'dotenv';
import postgres from 'postgres';

const MIZZI = 'datasets/sources/external/openiti-0742Mizzi.TahdhibKamal/0742Mizzi.TahdhibKamal.Shamela0003722-ara1.mARkdown';
const QUOTE = 'قال أحمد بن حنبل، وعمرو بن علي، والبخاري: مات سنة ثلاث وتسعين.';
const BASRA = 'location:77bc3893c0fbc9c2d2a95ce2';
const RUN = ['--run', 'roletest', '--agent', 'test'];

class Rollback extends Error {}

async function main(): Promise<void> {
  config({ path: '.env.local', quiet: true });
  const url = process.env.DATABASE_URL_GAPFILL;
  if (!url) { console.log('gapfill-role test skipped: DATABASE_URL_GAPFILL not set'); return; }
  const { runCommand } = await import('../context-gaps/gapfill-cli');
  const db = postgres(url, { max: 1, onnotice: () => {}, ssl: new URL(url).hostname.endsWith('.railway.internal') ? false : 'require' });
  const run = async (tx: postgres.TransactionSql, ...argv: string[]) => {
    const outputs: unknown[] = [];
    await runCommand(tx, argv, (value) => outputs.push(value));
    return outputs[outputs.length - 1] as Record<string, unknown>;
  };
  const denied = async (tx: postgres.TransactionSql, statement: string) =>
    assert.rejects(tx.savepoint((sp) => sp.unsafe(statement)), /permission denied|must be owner/i, statement);
  try {
    await db.begin(async (tx) => {
      const [{ current_user: who, rolsuper }] = await tx`select current_user, (select rolsuper from pg_roles where rolname = current_user) as rolsuper`;
      assert.deepEqual([who, rolsuper], ['gapfill_writer', false]);

      // Flows the CLI runs for agents: read, write (identity sequence included), review, outcome, new place + external id.
      const [{ id: narrator }] = await tx`select n.id from narrators n where n.retired_at is null and n.id like 'narrator:rawi:%'
        and not exists (select 1 from narrator_bios b where b.narrator_id = n.id) and not exists (select 1 from narrator_residences r where r.narrator_id = n.id) limit 1`;
      await run(tx, 'show', narrator);
      await run(tx, 'bio', '--narrator', narrator, '--death', '93', '--source', MIZZI, '--quote', QUOTE, '--locator', 'role test', ...RUN);
      const residence = await run(tx, 'residence', '--narrator', narrator, '--location', BASRA, '--role', 'resided', '--source', MIZZI, '--quote', 'وأبو زرعة: بصري ثقة', ...RUN);
      await run(tx, 'link-location', '--narrator', narrator, '--location', BASRA, '--relation', 'resided', '--source', MIZZI, '--quote', 'وأبو زرعة: بصري ثقة', ...RUN); // narrator_locations identity sequence
      await run(tx, 'location', '--name', 'Roletest Placeholder', '--lat', '1.5', '--lon', '2.5', '--qid', 'Q1', '--source', MIZZI, '--quote', 'وأبو زرعة: بصري ثقة', ...RUN);
      await run(tx, 'review', '--table', 'residences', '--id', String(residence.id), '--claim-checked', ...RUN); // update citations + residences + field review
      await run(tx, 'outcome', '--subject', narrator, '--field', 'teachers_students', '--outcome', 'no_source_found', '--searched', 'role test: Taqrib; Tahdhib al-Kamal; Ibn Sad Tabaqat', ...RUN);
      const [{ n: ledger }] = await tx`select count(*)::int as n from context_gap_writes where run_id = 'roletest'`;
      assert.ok(ledger >= 5, `ledger rows: ${ledger}`);

      // Refused: delete, truncate, DDL, writes to tables the CLI never writes, and deleting even its own tables.
      for (const statement of [
        `delete from narrator_bios where narrator_id = '${narrator}'`,
        'delete from citations',
        'delete from context_gap_writes',
        'truncate citations',
        'drop table citations',
        'alter table citations add column pwned int',
        'create table gapfill_pwned (id int)',
        `update narrators set name = 'x' where id = '${narrator}'`,
        'insert into narrators (id) values (\'x\')',
        'update hadiths set text_ar = null',
        'update chains set structure_status = null',
        'update locations set name = name',
        'update bibliographic_works set title = title',
        'update context_gap_writes set action = action',
        'drop role gapfill_writer',
        'alter role gapfill_writer superuser',
      ]) await denied(tx, statement);
      throw new Rollback();
    });
  } catch (error) {
    if (!(error instanceof Rollback)) throw error;
  } finally {
    await db.end({ timeout: 5 });
  }
  console.log('gapfill-role flows ok: CLI flows pass, delete/truncate/DDL/foreign-table writes refused');
}

void main().catch((error) => { console.error(error); process.exitCode = 1; });
