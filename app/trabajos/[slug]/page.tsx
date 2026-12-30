import { caseStudy } from '@/lib/seo/case-studies';
import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getPublicProjects, projectSlug } from '@/lib/seo/projects';
import { getProjectGalleryImages } from '@/lib/project-images';
import { getProjectCategoryLabels, projectMatchesCategory } from '@/lib/project-categories';
import { publicServiceTitle } from '@/lib/seo/public-services';
import { services } from '@/lib/seo/services';
import { industries, normalizedName } from '@/lib/seo/landing-pages';
import { PublicShell, ContentSection, ContactCta } from '@/components/seo/PublicContent';
import JsonLd from '@/components/seo/JsonLd';
export const revalidate = 300;
export async function generateStaticParams() { return (await getPublicProjects()).map(project => ({ slug: projectSlug(project) })); }
async function getProject(slug: string) { return (await getPublicProjects()).find(project => projectSlug(project) === slug); }
function projectMetaDescription(text: string | null | undefined): string {
  if (!text || text.length <= 160) return text || '';
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (normalized.length <= 160) return normalized;
  // Conservar una oración completa cuando solo supera por poco el límite.
  const firstSentence = normalized.match(/^.+?[.!?](?=\s|$)/)?.[0];
  if (firstSentence && firstSentence.length >= 80 && firstSentence.length <= 165) return firstSentence;
  let sentences = '';
  for (const match of normalized.matchAll(/[.!?]+(?=\s|$)/g)) {
    const end = match.index + match[0].length;
    if (end > 160) break;
    sentences = normalized.slice(0, end);
  }
  if (sentences.length >= 80) return sentences;
  const prefix = normalized.slice(0, 160);
  const lastSpace = prefix.lastIndexOf(' ');
  const words = (lastSpace > 0 ? prefix.slice(0, lastSpace) : normalized.slice(0, 159)).split(' ');
  const trailing = new Set(['a', 'al', 'con', 'de', 'del', 'desde', 'e', 'el', 'en', 'entre', 'la', 'las', 'lo', 'los', 'o', 'para', 'por', 'que', 'su', 'sus', 'u', 'un', 'una', 'unas', 'unos', 'y']);
  while (words.length > 1) {
    const last = words[words.length - 1].replace(/[,;:.…-]+$/, '');
    if (!last || trailing.has(last.toLowerCase())) words.pop();
    else {
      words[words.length - 1] = last;
      break;
    }
  }
  return words.join(' ') + '…';
}
export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const project = await getProject(slug);
  if (!project) notFound();
  const labels = getProjectCategoryLabels(project);
  const primaryLabel = publicServiceTitle(labels[0] ?? 'diseño');
  const caseTitle = `${project.titulo} | Caso de ${primaryLabel}`;
  // El layout agrega " | Quepia" (9 caracteres): medir el title completo para no pasar de 60.
  const pageTitle = caseTitle.length + ' | Quepia'.length > 60 ? project.titulo : caseTitle;
  const description = projectMetaDescription(project.descripcion) || `${project.titulo}: proyecto de ${labels.join(', ')} realizado por Quepia, Villa Carlos Paz, Córdoba, Argentina.`;
  const socialTitle = `${project.titulo} | Quepia`;
  const image = getProjectGalleryImages(project)[0] || '/og-image.jpg';
  return {
    title: pageTitle,
    description,
    alternates: { canonical: `/trabajos/${slug}` },
    openGraph: {
      type: 'website',
      locale: 'es_AR',
      siteName: 'Quepia - Consultora Creativa',
      title: socialTitle,
      description,
      url: `/trabajos/${slug}`,
      images: [{ url: image, alt: `${project.titulo}: proyecto de Quepia` }],
    },
    twitter: {
      card: 'summary_large_image',
      title: socialTitle,
      description,
      images: [{ url: image, alt: `${project.titulo}: proyecto de Quepia` }],
    },
  };
}
export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const project = await getProject(slug);
  if (!project) notFound();
  const labels = getProjectCategoryLabels(project);
  const study = caseStudy(project);
  const relatedIndustries = industries.filter(industry => industry.names.some(name => normalizedName(project.titulo).includes(normalizedName(name))));
  return <PublicShell title={project.titulo} path={`/trabajos/${slug}`} parents={[{ name: 'Trabajos', path: '/trabajos' }]}>
    <JsonLd data={{ '@context': 'https://schema.org', '@type': 'CreativeWork', '@id': `https://quepia.com/trabajos/${slug}#work`, name: project.titulo, description: project.descripcion || undefined, url: `https://quepia.com/trabajos/${slug}`, mainEntityOfPage: `https://quepia.com/trabajos/${slug}`, isPartOf: { '@id': 'https://quepia.com/#website' }, inLanguage: 'es-AR', creator: { '@id': 'https://quepia.com/#organization' }, image: getProjectGalleryImages(project), dateModified: project.updated_at || project.fecha_actualizacion || undefined }} />
    <ContentSection title="El proyecto"><p className="whitespace-pre-line">{project.descripcion || 'Explorá los servicios realizados y las imágenes del proyecto.'}</p></ContentSection>
    {study?.map(section => <ContentSection key={section.title} title={section.title}><p>{section.text}</p></ContentSection>)}
    <ContentSection title="Servicios realizados"><p>{labels.join(' · ')}</p>{project.ciudad && <p className="mt-3">Ciudad del cliente: {project.ciudad}</p>}</ContentSection>
    <div className="grid gap-6 md:grid-cols-2">{getProjectGalleryImages(project).map((src, index) => <div key={src} className="relative aspect-[4/3] overflow-hidden rounded-2xl"><Image src={src} alt={`${project.titulo}: ${labels.join(', ')}${project.ciudad ? ` en ${project.ciudad}` : ''}, imagen ${index + 1}`} fill sizes="(max-width: 768px) 90vw, 550px" className="object-contain" priority={index === 0} /></div>)}</div>
    <ContentSection title="Conocé estos servicios"><div className="flex flex-wrap gap-5">{services.filter(service => projectMatchesCategory(project, service.category)).map(service => <Link key={service.slug} className="text-[#2ae7e4]" href={`/servicios/${service.slug}`}>{service.name}</Link>)}<Link href="/trabajos">Todos los proyectos</Link></div></ContentSection>
    {relatedIndustries.length > 0 ? <ContentSection title="Servicios y otros casos de este rubro">
      <p className="mb-4">Conocé cómo trabajamos con negocios de este rubro y explorá otros proyectos publicados.</p>
      <div className="flex flex-wrap gap-5">{relatedIndustries.map(industry => <Link key={industry.slug} className="text-[#2ae7e4] underline underline-offset-4" href={`/rubros/${industry.slug}`}>{industry.title}</Link>)}</div>
    </ContentSection> : null}
    <ContactCta service={labels.join(', ')} />
  </PublicShell>;
}
