/**
 * Flow test for the hadith-level context derived from the chain's narrators (chain-context.ts, ChainContext.tsx):
 * events are attributed by `relationToLife` (the life-relation rule, never an invented year), in compiler-to-Prophet order, and an
 * undated narrator says so in one line. Also pins the page order: context slot before the isnad in client-page.tsx.
 *
 * Run: npx tsx src/components/timeline/__tests__/chain-context.test.ts
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ChainFamilyTimeline, ChainTransmitter, EventEntry, Lifespan } from '@/db/queries/timeline-contracts';

const require = createRequire(import.meta.url);
const Module = require('node:module') as { _load: (request: string, parent: unknown, isMain: boolean) => unknown };
const cssProxy: Record<string, string> = new Proxy({}, { get: (_t, prop) => (typeof prop === 'string' ? prop : '') });
const originalLoad = Module._load;
Module._load = function (request: string, parent: unknown, isMain: boolean) {
  if (request.endsWith('.css')) return { __esModule: true, default: cssProxy };
  return originalLoad.call(this, request, parent, isMain);
};

const { buildChainContext } = require('../chain-context') as typeof import('../chain-context');
const { ChainContext } = require('../ChainContext') as typeof import('../ChainContext');

const failures: string[] = [];
function check(name: string, run: () => void): void {
  try {
    run();
    console.log(`ok   ${name}`);
  } catch (error) {
    failures.push(name);
    console.error(`FAIL ${name}\n     ${error instanceof Error ? error.message : String(error)}`);
  }
}

const life = (birth: number | null, death: number | null): Lifespan => ({
  birth: birth === null ? null : { min: birth, max: birth },
  death: death === null ? null : { min: death, max: death },
  claims: [],
  competing: false,
});

function transmitter(position: number, narratorId: string | null, name: string, lifespan: Lifespan): ChainTransmitter {
  return {
    mention_id: `m${position}`, position, surface_ar: name, identity: narratorId ? 'verified' : 'unidentified', identity_bases: [],
    narrator_id: narratorId, name_en: narratorId ? name : null, name_ar: null, candidate_names: [], lifespan, generation: [], places: [],
  };
}

function event(id: string, start: number, end: number | null): EventEntry {
  return {
    kind: 'event', id, name: id, name_arabic: null, start, end, start_latest: null, end_earliest: null, boundary_note: null,
    basis: 'reviewed_cited', category: 'political', location_name: null, location_id: null, description: null, track_category: 'political',
  };
}

// Data is earliest first: Companion (b. 10, d. 60), Follower (d. 110 only), undated, compiler (b. 150, d. 200).
const family: ChainFamilyTimeline = {
  audience: 'public', hadith_ids: ['h1'], traditions: {}, source_works: {}, span: { min: 10, max: 200 }, epochs: [], epochs_available: true,
  events: [event('e-40', 40, 40), event('e-110', 100, 120), event('e-120', 120, 125), event('e-180', 180, 181), event('e-300', 300, 300)],
  chains: [{
    chain_id: 'c1', hadith_id: 'h1', branch: 0, span: null, gaps: [],
    transmitters: [
      transmitter(0, 'n-companion', 'Companion', life(10, 60)),
      transmitter(1, 'n-follower', 'Follower', life(null, 110)),
      transmitter(2, null, 'Unnamed', life(null, null)),
      transmitter(3, 'n-compiler', 'Compiler', life(150, 200)),
    ],
  }],
};

check('events are attributed by relationToLife, per narrator, in compiler-to-Prophet order', () => {
  const context = buildChainContext(family);
  const byName = Object.fromEntries(context.narrators.map((n) => [n.name, n.events.map((e) => `${e.event.id}:${e.relation}`)]));
  assert.deepEqual(byName, {
    Companion: ['e-40:during_lifetime'],
    Follower: ['e-110:at_death'], // death-only: the interval must contain the death year; e-120 starts after it
    Unnamed: [],
    Compiler: ['e-180:during_lifetime'],
  });
  assert.deepEqual(context.events.map((e) => e.id), ['e-180', 'e-110', 'e-40']); // e-300 belongs to nobody
  assert.deepEqual(context.attributions['e-110'], ['Follower']);
});

check('the composition walks from the compiler back to the earliest narrator', () => {
  assert.deepEqual(buildChainContext(family).narrators.map((n) => n.name), ['Compiler', 'Unnamed', 'Follower', 'Companion']);
});

check('competing death years are listed side by side with their basis', () => {
  const competing = life(null, 196);
  competing.competing = true;
  competing.claims = [
    { event: 'death', range: { min: 196, max: 196 }, basis: 'lexicon_uncited', as_recorded: '196', usable: true },
    { event: 'death', range: { min: 198, max: 198 }, basis: 'bio_cited', as_recorded: '198', usable: true },
  ];
  const one = { ...family, chains: [{ ...family.chains[0], transmitters: [transmitter(0, 'n-s', 'Sufyan', competing)] }] };
  const [narrator] = buildChainContext(one).narrators;
  assert.equal(narrator.competing, true);
  assert.equal(narrator.dateClaims.length, 2);
  assert.ok(narrator.dateClaims[0].includes('196') && narrator.dateClaims[1].includes('198'));
});

check('a narrator with no dated window is named once in a single line, not per field', () => {
  const html = renderToStaticMarkup(React.createElement(ChainContext, { family }));
  assert.equal((html.match(/No dated lifetime/g) ?? []).length, 1);
  assert.ok(html.includes('Unnamed'));
  assert.ok(html.includes('10–60 AH') && html.includes('d. 110 AH'));
});

check('the context section renders before the isnad section on the hadith page', () => {
  const source = readFileSync(path.resolve(process.cwd(), 'src/app/hadith/[id]/client-page.tsx'), 'utf8');
  const context = source.indexOf('{context && (');
  const isnad = source.indexOf('aria-labelledby="isnad-heading"');
  const matn = source.indexOf('aria-labelledby="matn-heading"');
  assert.ok(matn > 0 && matn < context && context < isnad, 'order must be text, context, isnad');
});

if (failures.length > 0) {
  console.error(`\n${failures.length} check(s) failed.`);
  process.exit(1);
}
console.log('\nAll chain-context checks passed.');
