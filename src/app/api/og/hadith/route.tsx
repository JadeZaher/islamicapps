import { ImageResponse } from 'next/og';
import { getPublicHadith } from '@/db/queries/hadith';

export const dynamic = 'force-dynamic';

const SIZE = { width: 1200, height: 630 };

/**
 * Link-preview image for /hadith pages (`?id=hadith:k6:3312`): reference and the opening of the English text.
 * Public reports only. Latin text only: the default font has no Arabic glyphs.
 */
export async function GET(request: Request) {
  const id = new URL(request.url).searchParams.get('id') ?? '';
  const hadith = id.startsWith('hadith:') ? await getPublicHadith(id).catch(() => null) : null;
  const reference = hadith ? [hadith.source, hadith.hadith_no].filter(Boolean).join(' ') : 'Hadith archive';
  const english = (hadith?.text_en ?? hadith?.text_english ?? '').replace(/\s+/g, ' ').replace(/^Narrated [^:]{1,80}:\s*/i, '').trim();
  const excerpt = english.length > 260 ? `${english.slice(0, english.lastIndexOf(' ', 260))}…` : english;
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', padding: 72, background: '#f7f4ee', color: '#1c1a17' }}>
        <div style={{ display: 'flex', fontSize: 30, color: '#6b6358' }}>Shura wa Istehsan · hadith archive</div>
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <div style={{ display: 'flex', fontSize: 64, fontWeight: 700 }}>{reference}</div>
          {excerpt && <div style={{ display: 'flex', fontSize: 34, lineHeight: 1.35, marginTop: 28 }}>{excerpt}</div>}
        </div>
        <div style={{ display: 'flex', fontSize: 26, color: '#6b6358' }}>Text, chain of narrators and their historical context</div>
      </div>
    ),
    { ...SIZE, headers: { 'Cache-Control': 'public, max-age=3600' } },
  );
}
