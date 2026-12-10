import JsonLd from './JsonLd';
import type { Reel, ReelGroup } from '@/lib/seo/reels';

const SITE = 'https://quepia.com';

function isoDuration(seconds: number) {
  return `PT${Math.floor(seconds / 60)}M${seconds % 60}S`;
}

/**
 * Galería de reels alojados en el sitio. Sin autoplay: cada video carga solo su póster
 * (preload="none") y se descarga cuando alguien le da play.
 */
export default function ReelGallery({ group, heading, intro, headingId }: { group: ReelGroup; heading: string; intro?: string; headingId?: string }) {
  const id = headingId || `reels-${group.id}`;
  return <section aria-labelledby={id} className="scroll-mt-28">
    <JsonLd data={group.reels.map((reel: Reel) => ({
      '@context': 'https://schema.org',
      '@type': 'VideoObject',
      name: reel.caption,
      description: reel.description,
      thumbnailUrl: `${SITE}/reels/${reel.code}.webp`,
      contentUrl: `${SITE}/reels/${reel.code}.mp4`,
      uploadDate: reel.date,
      duration: isoDuration(reel.seconds),
      inLanguage: 'es-AR',
      creator: { '@id': `${SITE}/#organization` },
    }))} />
    <h2 id={id} className="font-display text-2xl text-white">{heading}</h2>
    {intro ? <p className="mt-4 max-w-3xl leading-relaxed text-[#a1a1aa]">{intro}</p> : null}
    <ul className={`-mx-6 mt-8 flex snap-x snap-mandatory gap-5 overflow-x-auto px-6 pb-4 md:mx-0 md:grid md:overflow-visible ${group.reels.length === 4 ? 'md:grid-cols-2 lg:grid-cols-4' : 'md:grid-cols-3'} md:px-0 md:pb-0`}>
      {group.reels.map(reel => <li key={reel.code} className="w-[68vw] max-w-[300px] shrink-0 snap-start md:w-auto md:max-w-none">
        <figure className="overflow-hidden rounded-3xl border border-white/10 bg-[#101010]">
          <div className="aspect-[9/16] bg-black">
            <video
              controls
              playsInline
              muted
              preload="none"
              poster={`/reels/${reel.code}.webp`}
              aria-label={`${reel.description}${reel.silent ? '. Sin audio.' : ''}`}
              className="h-full w-full object-contain"
            >
              <source src={`/reels/${reel.code}.mp4`} type="video/mp4" />
              Tu navegador no permite reproducir este video.
            </video>
          </div>
          <figcaption className="p-4 text-sm">
            <p className="font-medium text-white">{reel.caption}</p>
            <p className="mt-1 text-xs text-white/55">{group.credit}{reel.silent ? ' · Sin audio' : ''}</p>
            {reel.instagram === false ? null : <a href={`https://www.instagram.com/reel/${reel.code}/`} target="_blank" rel="noopener noreferrer" className="mt-3 inline-flex min-h-11 items-center text-[#2ae7e4] underline underline-offset-4">
              Ver en Instagram<span className="sr-only"> (se abre en una pestaña nueva): {reel.caption}</span>
            </a>}
          </figcaption>
        </figure>
      </li>)}
    </ul>
  </section>;
}
