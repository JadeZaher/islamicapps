-- Least-privilege role for context gap-fill agents (src/scripts/db/context-gaps/gapfill-cli.ts). No secrets here:
-- apply-gapfill-role.ts creates the role, sets a generated password and writes DATABASE_URL_GAPFILL to .env.local.
-- Idempotent. Never DELETE, never DDL. See src/db/AGENTS.md §Gap-fill role.

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'gapfill_writer') then
    create role gapfill_writer login nosuperuser nocreatedb nocreaterole noreplication nobypassrls connection limit 20;
  end if;
end $$;

alter role gapfill_writer set statement_timeout = '120s';
alter role gapfill_writer set idle_in_transaction_session_timeout = '60s';

-- Start from nothing on the whole schema, then grant exactly what the CLI touches.
revoke all on all tables in schema public from gapfill_writer;
revoke all on all sequences in schema public from gapfill_writer;
revoke create on schema public from gapfill_writer;
grant usage on schema public to gapfill_writer;

-- Read: everything the CLI selects (show, find-location, review, duplicate checks).
grant select on
  narrators, narrator_lexicon_profiles, dataset_versions, external_tradition_parallels,
  bibliographic_works, citations, narrator_bios, narrator_residences, narrator_locations, narrator_affiliations,
  historical_events, place_snapshots, locations, entity_external_ids,
  context_gap_outcomes, context_gap_writes, narrator_field_reviews, narrator_lifespan_estimates,
  hadiths, motif_tags, hadith_motif_tags
to gapfill_writer;

-- Write: insert-only where the CLI never updates (upserts `on conflict do update` need update too).
grant insert on bibliographic_works, locations, entity_external_ids, context_gap_writes to gapfill_writer;
grant insert, update on
  citations, narrator_bios, narrator_residences, narrator_locations, narrator_affiliations,
  historical_events, place_snapshots, context_gap_outcomes, narrator_field_reviews, narrator_lifespan_estimates
to gapfill_writer;
-- Report context (0035): `parallel` inserts external_tradition_parallels; `motif` creates vocabulary rows and tags reports; review flips review_state.
grant insert, update on external_tradition_parallels, hadith_motif_tags to gapfill_writer;
grant insert on motif_tags to gapfill_writer;

-- narrator_locations.id and hadith_motif_tags.id are identity columns.
do $$
begin
  execute format('grant usage on sequence %s to gapfill_writer', pg_get_serial_sequence('narrator_locations', 'id'));
  execute format('grant usage on sequence %s to gapfill_writer', pg_get_serial_sequence('hadith_motif_tags', 'id'));
end $$;
