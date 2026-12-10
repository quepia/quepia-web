import Image from 'next/image';
import JsonLd from './JsonLd';
import type { PhotoGroup } from '@/lib/seo/photos';

const SITE = 'https://quepia.com';

/** Galería de fotos de un cliente, con carga diferida y ImageObject para cada foto. */
export default function PhotoGallery({ group, heading, intro, headingId }: { group: PhotoGroup; heading: string; intro?: string; headingId?: string }) {
  const id = headingId || `fotos-${group.id}`;
  return <section aria-labelledby={id} className="scroll-mt-28">
    <JsonLd data={group.photos.map(photo => ({
      '@context': 'https://schema.org',
      '@type': 'ImageObject',
      contentUrl: `${SITE}${photo.src}`,
      name: `${photo.caption} · ${group.client}`,
      description: photo.alt,
      width: photo.width,
      height: photo.height,
      creator: { '@id': `${SITE}/#organization` },
      copyrightHolder: { '@id': `${SITE}/#organization` },
    }))} />
    <h2 id={id} className="font-display text-2xl text-white">{heading}</h2>
    {intro ? <p className="mt-4 max-w-3xl leading-relaxed text-[#a1a1aa]">{intro}</p> : null}
    <ul className="mt-8 grid grid-cols-2 gap-3 md:grid-cols-3 md:gap-5">
      {group.photos.map(photo => <li key={photo.src}>
        <figure className="overflow-hidden rounded-2xl border border-white/10 bg-[#101010]">
          <div className={`relative ${photo.width / photo.height > 1.6 ? 'aspect-video' : 'aspect-[3/2]'} bg-black`}>
            <Image src={photo.src} alt={photo.alt} fill loading="lazy" sizes="(min-width: 768px) 33vw, 50vw" className="object-cover" />
          </div>
          <figcaption className="p-3 text-xs text-white/70 md:text-sm">{photo.caption}</figcaption>
        </figure>
      </li>)}
    </ul>
    <p className="mt-4 text-xs text-white/55">Fotos: Quepia para {group.credit}.</p>
  </section>;
}
