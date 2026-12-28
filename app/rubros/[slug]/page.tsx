import type { Metadata } from 'next';
import Link from 'next/link';
import JsonLd from '@/components/seo/JsonLd';
import { notFound } from 'next/navigation';
import { industries, normalizedName } from '@/lib/seo/landing-pages';
import { services } from '@/lib/seo/services';
import { getPublicProjects } from '@/lib/seo/projects';
import { PublicShell, ContentSection, ContactCta, ProjectCards, Faq } from '@/components/seo/PublicContent';
import ReelGallery from '@/components/seo/ReelGallery';
import PhotoGallery from '@/components/seo/PhotoGallery';
import { carinaPhotos, riberaPhotos } from '@/lib/seo/photos';
import { silvestreReels, propiedadesReels, egresadosReels, riberaReels } from '@/lib/seo/reels';
export const revalidate = 300;
export function generateStaticParams() { return industries.map(({ slug }) => ({ slug })); }
export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const item = industries.find(item => item.slug === slug);
  if (!item) notFound();
  // El H1 conserva item.title; seoTitle (opcional) acorta el title de búsqueda a ~60 caracteres (SEO-34).
  const { seoTitle } = item as { seoTitle?: string };
  const searchTitle = seoTitle || item.title;
  const socialTitle = `${searchTitle} | Quepia`;
  const images = [{ url: '/og-image.jpg', alt: `${item.title} - Quepia` }];
  return {
    title: searchTitle,
    description: item.description,
    alternates: { canonical: `/rubros/${slug}` },
    openGraph: { type: 'website', locale: 'es_AR', siteName: 'Quepia - Consultora Creativa', title: socialTitle, description: item.description, url: `/rubros/${slug}`, images },
    twitter: { card: 'summary_large_image', title: socialTitle, description: item.description, images },
  };
}
export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const item = industries.find(item => item.slug === slug);
  if (!item) notFound();
  const projects = (await getPublicProjects()).filter(project => item.names.some(name => normalizedName(project.titulo).includes(normalizedName(name))));
  return <PublicShell title={item.title} path={`/rubros/${slug}`} intro={item.summary}>
    <JsonLd data={{ '@context': 'https://schema.org', '@type': 'WebPage', '@id': `https://quepia.com/rubros/${slug}#webpage`, url: `https://quepia.com/rubros/${slug}`, name: item.title, description: item.summary, isPartOf: { '@id': 'https://quepia.com/#website' }, about: { '@id': 'https://quepia.com/#organization' }, mainEntity: { '@id': `https://quepia.com/rubros/${slug}#services` }, inLanguage: 'es-AR' }} />
    <JsonLd data={{ '@context': 'https://schema.org', '@type': 'Service', '@id': `https://quepia.com/rubros/${slug}#services`, name: item.title, description: item.summary, url: `https://quepia.com/rubros/${slug}`, provider: { '@id': 'https://quepia.com/#organization' }, areaServed: { '@type': 'AdministrativeArea', name: 'Provincia de Córdoba, Argentina' }, audience: { '@type': 'BusinessAudience', audienceType: item.audience }, serviceType: services.map(service => service.name) }} />
    {item.sections.map(section => <ContentSection key={section.title} title={section.title}><p>{section.text}</p></ContentSection>)}{slug === 'turismo-y-hoteleria' ? <ContentSection title="Reels y coberturas de turismo publicados">
      <p>En nuestros trabajos recientes podés ver la <Link className="text-[#2ae7e4] underline underline-offset-4" href="/trabajos#trabajo-camping-la-ribera">producción y edición de reels para la preventa de temporada de Camping La Ribera</Link> y una <Link className="text-[#2ae7e4] underline underline-offset-4" href="/trabajos#trabajo-nueva-generacion">muestra aérea de una cobertura de Nueva Generación Turismo</Link>. Son referencias del material realizado para comunicar propuestas turísticas; cada proyecto se cotiza según su alcance.</p>
    </ContentSection> : null}{slug === 'turismo-y-hoteleria' ? <ReelGallery group={egresadosReels} heading="Viajes de egresados con Nueva Generación" intro="Reels de viajes de egresados y viajes educativos publicados en la cuenta de Nueva Generación Turismo." /> : null}{slug === 'turismo-y-hoteleria' ? <ReelGallery group={riberaReels} heading="Camping La Ribera: reels" intro="Reels para Camping La Ribera, en Villa Carlos Paz: escapadas de fin de semana, días de lluvia y la vida junto al río." /> : null}{slug === 'turismo-y-hoteleria' ? <PhotoGallery group={riberaPhotos} heading="Camping La Ribera: fotografía del predio" intro="Fotos del parque, las sombrillas y los edificios de Camping La Ribera para redes y materiales de temporada." /> : null}{slug === 'gastronomia' ? <ReelGallery group={silvestreReels} heading="Reels del rubro" intro="Contenido para Silvestre PizzaMadre, una pizzería de masa madre de Villa Carlos Paz: apertura, producto y vida del local." /> : null}{slug === 'inmobiliarias' ? <ReelGallery group={propiedadesReels} heading="Reels del rubro" intro="Recorridos en video de propiedades para inmobiliarias de Villa Carlos Paz, algunos con tomas aéreas de dron." /> : null}{slug === 'inmobiliarias' ? <PhotoGallery group={carinaPhotos} heading="Fotografía de propiedades" intro="Fotos editadas de un complejo con pileta en Villa Santa Cruz del Lago para Carina M Propiedades: espacios exteriores, dormitorios y vistas a las sierras." /> : null}<section><h2 className="mb-6 font-display text-2xl">Casos del rubro</h2>{projects.length ? <ProjectCards projects={projects} /> : <p>Contanos qué necesitás y conversamos sobre un alcance para tu negocio.</p>}</section><ContentSection title="Servicios para tu marca"><p className="mb-5">Nuestro servicio principal es la <Link className="text-[#2ae7e4]" href="/servicios/gestion-de-redes-sociales">gestión de redes sociales y community manager</Link>: planificación, diseño, redacción y publicación de contenido orgánico para tu negocio.</p><div className="flex flex-wrap gap-5">{services.map(service => <Link key={service.slug} className="text-[#2ae7e4]" href={`/servicios/${service.slug}`}>{service.name}</Link>)}</div></ContentSection><ContentSection title="Dónde trabajamos"><p>Coordinamos proyectos desde nuestra base en <Link className="text-[#2ae7e4]" href="/villa-carlos-paz">Villa Carlos Paz</Link> para el <Link className="text-[#2ae7e4]" href="/valle-de-punilla">Valle de Punilla</Link>, <Link className="text-[#2ae7e4]" href="/cordoba">Córdoba Capital y la provincia</Link>. Consultá las formas de coordinación y producción en cada zona.</p></ContentSection><Faq items={item.faqs} /><ContactCta /></PublicShell>;
}
