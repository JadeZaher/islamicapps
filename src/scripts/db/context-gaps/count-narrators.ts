/**
 * Read-only narrator census for sizing the gap-fill run: live/public by authority, placeholders, collective or
 * anonymous names, non-narrator entities, and duplicate-person candidates (never merged). Prints JSON.
 * Usage: npx tsx src/scripts/db/context-gaps/count-narrators.ts --database production --confirm-production
 */
import postgres from 'postgres';
import { connectionOptions } from '../../../db/connection-options';
import { resolveTargetDatabase } from '../../../db/target-database';

/** Collective/anonymous surfaces not caught by placeholder_reason ("a man", "some of his companions", ...). */
export const ANONYMOUS_AR = `^(رجل|امرأة|بعض|شيخ|فلان|غير واحد|عدة|جماعة|أصحابنا|بعض أصحابنا|من سمع|أبيه|أبي|عمه|جده)( |$)`;
export const NON_NARRATOR_AR = `^(الله|جبريل|جبرائيل|ميكائيل|إبليس)( |$)`;

/** CTE body shared with export-packets: every live narrator with public flag and exclusion class. */
export const NARRATOR_SCOPE_SQL = `
  pub as (select distinct narrator_id from public_chain_links where narrator_id is not null),
  scope as (
    select n.id, n.authority::text as authority, n.name_ar, coalesce(n.name_en, n.name_latin, n.name) as name_en,
           nullif(regexp_replace(coalesce(n.name_ar_normalized, ''), '\\s+', ' ', 'g'), '') as norm_ar,
           (pub.narrator_id is not null) as is_public, n.placeholder_reason::text as placeholder,
           case
             when n.placeholder_reason is not null then 'placeholder:' || n.placeholder_reason::text
             when coalesce(n.name_ar_normalized, n.name_ar, '') ~ '${NON_NARRATOR_AR}' then 'non_narrator_entity'
             when coalesce(n.name_ar_normalized, n.name_ar, '') ~ '${ANONYMOUS_AR}'
               or coalesce(n.name_en, n.name, '') ~* '^(a man|a woman|someone|unknown|anonymous|some of)' then 'collective_or_anonymous'
             else null
           end as excluded
    from narrators n left join pub on pub.narrator_id = n.id
    where n.retired_at is null
  )`;

async function main(): Promise<void> {
  const target = resolveTargetDatabase(process.argv.slice(2), { required: true });
  const db = postgres(target.url, { ...connectionOptions(target.url, 1), onnotice: () => {} });
  try {
    const rows = await db.begin('read only', async (tx) => {
      const byAuthority = await tx.unsafe(`with ${NARRATOR_SCOPE_SQL}
        select authority, count(*)::int as live, count(*) filter (where is_public)::int as public from scope group by 1 order by 2 desc`);
      const exclusions = await tx.unsafe(`with ${NARRATOR_SCOPE_SQL}
        select coalesce(excluded, 'kept') as class, count(*)::int as live, count(*) filter (where is_public)::int as public from scope group by 1 order by 2 desc`);
      // Same normalised Arabic name held by records of DIFFERENT authorities: the strongest duplicate-person signal.
      const crossAuthority = await tx.unsafe(`with ${NARRATOR_SCOPE_SQL},
        kept as (select * from scope where excluded is null and norm_ar is not null and length(norm_ar) >= 8),
        groups as (select norm_ar, count(*) as n, count(distinct authority) as auths, count(*) filter (where is_public) as pub
                   from kept group by norm_ar having count(distinct authority) > 1)
        select count(*)::int as groups, coalesce(sum(n - 1), 0)::int as excess_live,
               coalesce(sum(greatest(pub - 1, 0)), 0)::int as excess_public from groups`);
      const sameAuthority = await tx.unsafe(`with ${NARRATOR_SCOPE_SQL},
        kept as (select * from scope where excluded is null and norm_ar is not null and length(norm_ar) >= 8),
        groups as (select norm_ar, authority, count(*) as n, count(*) filter (where is_public) as pub from kept group by 1, 2 having count(*) > 1)
        select count(*)::int as groups, coalesce(sum(n - 1), 0)::int as excess_live, coalesce(sum(greatest(pub - 1, 0)), 0)::int as excess_public from groups`);
      const linkCandidates = await tx`select count(distinct external_narrator_id)::int as external_with_candidate,
          count(*)::int as candidates from narrator_link_candidates where retired_at is null`;
      const examples = await tx.unsafe(`with ${NARRATOR_SCOPE_SQL},
        kept as (select * from scope where excluded is null and norm_ar is not null and length(norm_ar) >= 8)
        select norm_ar, array_agg(id order by authority, id) as ids, array_agg(distinct authority) as authorities
        from kept where is_public group by norm_ar having count(distinct authority) > 1 order by count(*) desc, norm_ar limit 15`);
      const jabir = await tx.unsafe(`with ${NARRATOR_SCOPE_SQL} select id, authority, is_public, excluded from scope where id in ('narrator:work:jabir-ibn-zayd-al-azdi', 'narrator:rawi:11271')`);
      const [totals] = await tx.unsafe(`with ${NARRATOR_SCOPE_SQL}
        select count(*)::int as live, count(*) filter (where is_public)::int as public,
               count(*) filter (where excluded is null)::int as kept_live, count(*) filter (where excluded is null and is_public)::int as kept_public from scope`);
      return { totals, byAuthority, exclusions, crossAuthority: crossAuthority[0], sameAuthority: sameAuthority[0], linkCandidates: linkCandidates[0], examples, jabir };
    });
    console.log(JSON.stringify(rows, null, 1));
  } finally {
    await db.end({ timeout: 5 });
  }
}

if (process.argv[1] && /count-narrators\.ts$/.test(process.argv[1])) void main();
