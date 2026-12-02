/**
 * Search-ladder rule for `no_source_found` (owner ruling 2026-12-01): an outcome may say "nothing found" only after at
 * least MIN_WORKS distinct works were searched. Free-text `--searched` entries are mapped to canonical works here; the
 * CLI refuses a shallow outcome and check-run.ts counts one as missing. See ./AGENTS.md §"No gaps".
 */

export const MIN_WORKS = 3;

/** Canonical work key -> pattern over a searched-source string (Latin or Arabic). Most specific first. */
const WORKS: Array<[string, RegExp]> = [
  ['tahdhib_tahdhib', /tahdh[iī]b\s+al-?tahdh[iī]b|تهذيب التهذيب/i],
  ['tahdhib_kamal', /tahdh[iī]b\s+al-?kam[aā]l|\bmizzi\b|تهذيب الكمال/i],
  ['taqrib', /taqr[iī]b|تقريب/i],
  ['siyar_dhahabi', /siyar\s+a.?l[aā]m|siyar.*dhahab|dhahab.*siyar|سير أعلام/i],
  ['mizan', /m[iī]z[aā]n|ميزان/i],
  ['ibn_sad', /ibn\s+sa.?d|tabaq[aā]t\s+al-?kub|ابن سعد|الطبقات الكبرى/i],
  ['tarikh_baghdad', /t[aā]r[iī]kh\s+baghd[aā]d|تاريخ بغداد/i],
  ['tarikh_dimashq', /t[aā]r[iī]kh\s+dimashq|ibn\s+.as[aā]kir|تاريخ دمشق/i],
  ['najashi', /naj[aā]sh[iī]|النجاشي/i],
  ['tusi_fihrist', /fihrist|الفهرست/i],
  ['tusi_rijal', /t[uū]s[iī].*rij[aā]l|rij[aā]l.*t[uū]s[iī]|رجال الطوسي/i],
  ['kashshi', /kashsh?[iī]|ikhtiy[aā]r ma.?rifat|الكشي/i],
  ['shammakhi', /shamm[aā]kh[iī]|الشماخي/i],
  ['darjini', /darj[iī]n[iī]|الدرجيني/i],
  ['wisyani', /wisy[aā]n[iī]|الوسياني/i],
  ['izkawi', /izkaw[iī]|kashf al-?ghumma|الإزكوي/i],
  ['salimi', /s[aā]lim[iī]|tuhfat|تحفة الأعيان/i],
  ['rabi', /rab[iī].?\s*(ibn|b\.)\s*hab[iī]b|j[aā]mi.?\s+sah[iī]h|الربيع بن حبيب/i],
  ['masabih', /mas[aā]b[iī]h|المصابيح/i],
  ['ifada', /if[aā]da|الإفادة/i],
  ['yaqut', /y[aā]q[uū]t|mu.?jam\s+al-?buld[aā]n|معجم البلدان/i],
  ['bakri', /bakr[iī]|ma\s+ista.?jam|معجم ما استعجم/i],
  ['hamdani', /hamd[aā]n[iī]|sifat\s+jaz[iī]rat|صفة جزيرة/i],
  ['tabari', /tabar[iī].*t[aā]r[iī]kh|t[aā]r[iī]kh.*tabar[iī]|\btabari\b|تاريخ الطبري/i],
  ['baladhuri', /bal[aā]dhur[iī]|fut[uū]h\s+al-?buld[aā]n|ans[aā]b\s+al-?ashr[aā]f|البلاذري/i],
  ['yaqubi', /ya.?q[uū]b[iī]|اليعقوبي/i],
  ['khalifa', /khal[iī]fa|ibn\s+khayy[aā]t|خليفة بن خياط/i],
  ['wikidata', /wikidata|sparql|\bQ\d+\b/i],
  ['wikipedia', /wikipedia/i],
  ['wikishia', /wikishia/i],
  ['usul_ai', /usul\.ai|maws[uū].?at rij[aā]l/i],
  ['tourath', /tourath|mu.?jam a.?l[aā]m al-?ib[aā]d/i],
  ['azraqi', /azraq[iī]/i],
  ['fakihi', /f[aā]kih[iī]/i],
  ['ibn_shabba', /ibn\s+shabba|شبة/i],
  ['samhudi', /samh[uū]d[iī]|waf[aā].? al-?waf[aā]/i],
  ['musannaf_abd_razzaq', /.abd\s+al-?razz[aā]q|عبد الرزاق/i],
  ['musannaf_ibn_abi_shayba', /ibn\s+ab[iī]\s+shayba|ابن أبي شيبة/i],
  ['aghani', /agh[aā]n[iī]|الأغاني/i],
  ['iqd', /.iqd\s+al-?far[iī]d|العقد الفريد/i],
  ['jahiz', /j[aā]hi[zẓ]|الجاحظ/i],
  ['ibn_qutayba', /ibn\s+qutayba|.uy[uū]n\s+al-?akhb[aā]r|ابن قتيبة/i],
  ['amwal', /amw[aā]l|الأموال/i],
  ['kharaj', /khar[aā]j|الخراج/i],
  ['muqaddasi', /muqaddas[iī]|ahsan\s+al-?taq[aā]s[iī]m/i],
  ['istakhri', /istakhr[iī]/i],
  ['ibn_hawqal', /ibn\s+hawqal|s[uū]rat\s+al-?ard/i],
  ['ibn_khurradadhbih', /khurr?(a|ā)?d(a|ā)dhbih|khurdadhbih/i],
  ['tarikh_sana', /t[aā]r[iī]kh\s+san.?a/i],
  ['mujawir', /muj[aā]wir|mustabsir/i],
  ['thurayya', /thurayy?a/i],
];

/** Distinct canonical works named in the `--searched` entries. */
export function searchedWorks(searched: readonly string[]): string[] {
  const found = new Set<string>();
  for (const entry of searched) {
    let rest = entry;
    for (const [key, pattern] of WORKS) {
      if (pattern.test(rest)) {
        found.add(key);
        rest = rest.replace(pattern, ' ');
      }
    }
  }
  return [...found];
}

/** Why a `no_source_found` outcome is too shallow, or null when it meets the ladder. */
export function shallowReason(searched: readonly string[]): string | null {
  const works = searchedWorks(searched);
  return works.length >= MIN_WORKS ? null : `searched ${works.length} distinct work(s) (${works.join(', ') || 'none recognised'}); need at least ${MIN_WORKS} from SOURCES.md`;
}

/** Fields a famous figure (Companion, Imam, register figure) may never close as no_source_found. */
export const FAMOUS_REQUIRED_FIELDS = ['dates', 'residences', 'locations'];
