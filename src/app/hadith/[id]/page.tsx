export const dynamic = 'force-dynamic';

import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { getPublicParallelsForHadith } from '@/db/queries/comparative';
import type { HadithDetail } from '@/db/queries/contracts';
import { getChainGraph } from '@/db/queries/isnad';
import { requestVisibility } from '@/lib/auth/visibility';
import { hadithPath } from '@/lib/hadith-address';
import { siteOrigin } from '@/lib/site-url';
import { ChainFamilyTimelineSection, loadChainFamilyTimeline } from '@/components/timeline/ChainFamilyTimelineSection';
import { HadithClientPage } from './client-page';
import { loadFamily, loadHadith } from './data';
import type { HadithNode, ParallelRecord } from './types';

interface PageProps {
    params: Promise<{
        id: string;
    }>;
}

/** Adapts the section 9.4 detail contract to the client's HadithNode keys. No grade is defaulted. */
function toHadithNode(hadith: HadithDetail): HadithNode {
    return {
        ...hadith,
        display_grade: null,
        auto_calculated_grade: null,
        transmission_type: null,
        hadith_id: hadith.record_id,
        variations: hadith.variations,
        assessments: hadith.assessments,
    };
}

/** The English text as one line, without the "Narrated X:" lead, cut at a word near 200 characters. */
function shareDescription(english: string | null | undefined): string | undefined {
    const text = (english ?? '').replace(/\s+/g, ' ').replace(/^Narrated [^:]{1,80}:\s*/i, '').trim();
    if (!text) return undefined;
    if (text.length <= 200) return text;
    const cut = text.slice(0, 200);
    return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), 120))}…`;
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
    const { id } = await params;
    const hadith = await loadHadith(id).catch(() => null);
    if (!hadith) return { title: 'Hadith not found' };
    const reference = [hadith.source, hadith.hadith_no].filter(Boolean).join(' ');
    // The canonical address is built from SITE_URL (never a request header in production): src/lib/site-origin.ts.
    const url = `${await siteOrigin()}${hadithPath(hadith.id)}`;
    const title = reference || hadith.title?.trim() || 'Hadith';
    const description = shareDescription(hadith.text_en ?? hadith.text_english);
    // Link previews (X, WhatsApp, Slack) read Open Graph / Twitter tags. The image is a plain API route
    // (src/app/api/og/hadith/route.tsx): a segment-level opengraph-image would get the legacy address the proxy redirects.
    const image = `${await siteOrigin()}/api/og/hadith?id=${encodeURIComponent(hadith.id)}`;
    return {
        title,
        description,
        alternates: { canonical: url },
        openGraph: { type: 'article', url, title, description, siteName: 'Shura wa Istehsan', images: [{ url: image, width: 1200, height: 630, alt: title }] },
        twitter: { card: 'summary_large_image', title, description, images: [image] },
    };
}

export default async function HadithPage({ params }: PageProps) {
    const rawId = (await params).id;
    const id = decodeURIComponent(rawId);
    const visibility = await requestVisibility();

    const [hadith, graph, parallels, family] = await Promise.all([
        loadHadith(rawId),
        getChainGraph(id, visibility).catch((err) => {
            console.error('Error fetching chain graph:', err);
            return null;
        }),
        getPublicParallelsForHadith(id).catch(() => []),
        loadFamily(rawId).catch((err) => {
            console.error('Error fetching report family:', err);
            return null;
        }),
    ]);

    if (!hadith) notFound();

    // One read feeds both the context (before the chain) and the axis (after it).
    const relatedHadithIds = (family?.tellings ?? []).filter((telling) => !telling.is_focal).map((telling) => telling.hadith_id);
    const familyPromise = loadChainFamilyTimeline(id, relatedHadithIds, visibility);

    return (
        <HadithClientPage
            hadith={toHadithNode(hadith)}
            chain={graph}
            parallels={parallels as unknown as ParallelRecord[]}
            family={family}
            context={<ChainFamilyTimelineSection hadithId={id} familyPromise={familyPromise} part="context" />}
            timeline={<ChainFamilyTimelineSection hadithId={id} familyPromise={familyPromise} part="chains-only" />}
        />
    );
}
