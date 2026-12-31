import ContactFormCard from '@/components/contact/ContactFormCard';
import type { Metadata } from 'next';
import { Fragment } from 'react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { services } from '@/lib/seo/services';
import { getPublicProjects, projectSlug } from '@/lib/seo/projects';
import { getPrimaryProjectCategory, projectMatchesCategory } from '@/lib/project-categories';
import { PublicShell, ContentSection, ContactCta, ProjectCards, Faq } from '@/components/seo/PublicContent';
import JsonLd from '@/components/seo/JsonLd';
import SocialProof from '@/components/seo/SocialProof';
import ReelGallery from '@/components/seo/ReelGallery';
import PhotoGallery from '@/components/seo/PhotoGallery';
import { bomberosReels, droneReels } from '@/lib/seo/reels';
import { carinaPhotos, laFugaPhotos, riberaPhotos } from '@/lib/seo/photos';
export const revalidate = 300;
export const dynamicParams = false;
export function generateStaticParams() { return services.map(({ slug }) => ({ slug })); }
export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const service = services.find(item => item.slug === slug);
  if (!service) notFound();
  const socialTitle = `${service.title} | Quepia`;
  return {
    title: service.title,
    description: service.description,
    alternates: { canonical: `/servicios/${slug}` },
    openGraph: {
      type: 'website',
      locale: 'es_AR',
      siteName: 'Quepia - Consultora Creativa',
      title: socialTitle,
      description: service.description,
      url: `/servicios/${slug}`,
      images: [{ url: '/og-image.jpg', width: 1024, height: 537, alt: `${service.name}: Quepia - Consultora Creativa, Villa Carlos Paz, Córdoba` }],
    },
    twitter: {
      card: 'summary_large_image',
      title: socialTitle,
      description: service.description,
      images: ['/og-image.jpg'],
    },
  };
}
export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const service = services.find(item => item.slug === slug);
  if (!service) notFound();
  const matchingProjects = (await getPublicProjects()).filter(project => projectMatchesCategory(project, service.category));
  // Primero los casos cuya categoría principal es la del servicio (orden estable dentro de cada grupo).
  const projects = [...matchingProjects.filter(project => getPrimaryProjectCategory(project) === service.category), ...matchingProjects.filter(project => getPrimaryProjectCategory(project) !== service.category)];
  const featuredProjects = projects.slice(0, 3);
  const serviceUrl = `https://quepia.com/servicios/${slug}`;
  const sections = service.sections.map(section => ({ ...section, id: `detalle-${section.title.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}` }));
  return <PublicShell title={service.title} intro={service.description} path={`/servicios/${slug}`} parents={[{ name: 'Servicios', path: '/servicios' }]}>
    <JsonLd data={{ '@context': 'https://schema.org', '@type': 'WebPage', '@id': `${serviceUrl}#webpage`, url: serviceUrl, name: service.title, description: service.description, isPartOf: { '@id': 'https://quepia.com/#website' }, about: { '@id': 'https://quepia.com/#organization' }, mainEntity: { '@id': `${serviceUrl}#service` }, inLanguage: 'es-AR' }} />
    <JsonLd data={{ '@context': 'https://schema.org', '@type': 'Service', '@id': `${serviceUrl}#service`, name: service.name, description: service.description, url: serviceUrl, provider: { '@id': 'https://quepia.com/#organization' }, areaServed: { '@type': 'AdministrativeArea', name: 'Provincia de Córdoba, Argentina' }, ...(slug === 'gestion-de-redes-sociales' && featuredProjects.length > 0 ? { subjectOf: featuredProjects.map(project => ({ '@type': 'WebPage', name: project.titulo, url: `https://quepia.com/trabajos/${projectSlug(project)}` })) } : {}) }} />
    <ContactCta service={service.name} />
    <Link href="#consulta" className="inline-flex min-h-11 items-center text-[#2ae7e4] underline underline-offset-4">Ir al formulario de este servicio →</Link>
    <nav aria-label="Índice del servicio" className="max-w-3xl rounded-2xl border border-white/10 p-5">
      <p className="mb-4 font-medium">En esta página</p>
      <ul className="grid gap-3 text-sm sm:grid-cols-2">{sections.map(section => <li key={section.id}><Link className="text-[#2ae7e4] underline underline-offset-4" href={`#${section.id}`}>{section.title}</Link></li>)}</ul>
    </nav>
    {projects.length > 0 && <section><h2 className="mb-6 font-display text-2xl">{slug === 'filmacion-con-dron-cordoba' ? 'Producciones audiovisuales relacionadas' : `Trabajos de ${service.name.toLowerCase()}`}</h2>{slug === 'filmacion-con-dron-cordoba' && <p className="mb-6 text-white/75">Conocé nuestro trabajo audiovisual. La incorporación de tomas aéreas se evalúa según cada locación y proyecto.</p>}<ProjectCards projects={featuredProjects} /></section>}
    {sections.map(section => <Fragment key={section.id}><ContentSection id={section.id} title={section.title}><p>{section.text}</p>{slug === 'gestion-de-redes-sociales' && section.title === 'Contenido para redes: reels, fotos y publicaciones' ? <p className="mt-4">Si lo que necesitás es explicar datos, procesos o novedades, también hacemos <Link className="text-[#2ae7e4] underline underline-offset-4" href="/servicios/produccion-audiovisual#detalle-videos-infograficos-y-explicativos-animados-para-redes">videos infográficos y explicativos animados para redes</Link>.</p> : null}</ContentSection>{slug === 'produccion-audiovisual' && section.title === 'Reels, spots y piezas institucionales' ? <ReelGallery group={bomberosReels} heading="Piezas institucionales: Bomberos de Villa Carlos Paz" intro="Reels producidos para Bomberos Voluntarios de Villa Carlos Paz: simulacros, aniversario del cuartel y vida de la institución." headingId="reels-bomberos-titulo" /> : null}</Fragment>)}
    {slug === 'fotografia-de-producto' ? <PhotoGallery group={carinaPhotos} heading="Fotografía inmobiliaria: Carina M Propiedades" intro="Fotos editadas de un complejo con pileta en Villa Santa Cruz del Lago, listas para publicar la propiedad en redes y portales." /> : null}
    {slug === 'fotografia-de-producto' ? <PhotoGallery group={riberaPhotos} heading="Fotografía de espacios: Camping La Ribera" intro="Fotos del predio de Camping La Ribera en Villa Carlos Paz para redes y materiales de temporada." /> : null}
    {slug === 'branding-e-identidad' ? <PhotoGallery group={laFugaPhotos} heading="Manual de marca: La Fuga" intro="Páginas del manual de identidad visual de La Fuga Artículos de Limpieza: trama, cartelería del local, folletería e indumentaria." /> : null}
    {slug === 'filmacion-con-dron-cordoba' ? <ReelGallery group={droneReels} heading="Videos con tomas aéreas de dron" intro="Videos inmobiliarios que combinan recorridos y tomas aéreas de dron en Villa Carlos Paz y sus alrededores." /> : null}

    {slug === 'gestion-de-redes-sociales' ? <ContentSection title="Coordiná el servicio según tu ciudad">
      <p>Tenemos base en <Link className="text-[#2ae7e4] underline underline-offset-4" href="/villa-carlos-paz">Villa Carlos Paz</Link> y trabajamos con marcas de <Link className="text-[#2ae7e4] underline underline-offset-4" href="/cordoba">Córdoba Capital y la provincia</Link>. La planificación y las revisiones pueden hacerse a distancia. Si necesitás fotos o videos nuevos para tus redes, acordamos las jornadas y los traslados según el proyecto. Consultá en cada zona cómo coordinamos el trabajo y qué información compartir para pedir una propuesta.</p>
    </ContentSection> : null}

    <ContentSection title="Servicios y rubros relacionados"><div className="flex flex-wrap gap-5">{services.filter(item => item.slug !== slug).map(item => <Link className="text-[#2ae7e4]" key={item.slug} href={`/servicios/${item.slug}`}>{item.name}</Link>)}<Link href="/rubros/turismo-y-hoteleria">Turismo y hotelería</Link><Link href="/rubros/inmobiliarias">Inmobiliarias</Link><Link href="/rubros/gastronomia">Gastronomía</Link></div></ContentSection>
    <ContactFormCard initialService={service.slug} source={`service_${service.slug}`} title={`Consultá por ${service.name.toLowerCase()}`} /><Faq items={service.faq} /><SocialProof /><ContactCta service={service.name} />
  </PublicShell>;
}
