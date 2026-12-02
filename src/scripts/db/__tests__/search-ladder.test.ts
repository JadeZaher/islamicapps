/** Table-driven: free-text `--searched` entries map to distinct canonical works; fewer than 3 is shallow. */
import assert from 'node:assert/strict';
import { searchedWorks, shallowReason } from '../context-gaps/search-ladder';

const cases: Array<[string[], number]> = [
  [['Taqrib entry 4753', 'grep علي بن أبي طالب'], 1],
  [['Tahdhib al-Tahdhib entry 61', 'Tahdhib al-Kamal entry 866', 'Taqrib'], 3], // the two Tahdhibs are distinct works
  [['Wikidata SPARQL (label)', 'Wikidata SPARQL (alias)', 'Ibn Sad Tabaqat'], 2], // same work twice counts once
  [['Najashi', 'Tusi Rijal', 'Fihrist'], 3],
  [['Shammakhi Siyar', 'Darjini Tabaqat', 'Wisyani Siyar (OCR)'], 3],
  [['تهذيب الكمال', 'سير أعلام النبلاء', 'الطبقات الكبرى لابن سعد'], 3],
];
for (const [searched, expected] of cases) {
  assert.equal(searchedWorks(searched).length, expected, `${searched.join(' | ')} -> ${searchedWorks(searched).join(',')}`);
  assert.equal(shallowReason(searched) === null, expected >= 3);
}
console.log('search-ladder tests passed.');
