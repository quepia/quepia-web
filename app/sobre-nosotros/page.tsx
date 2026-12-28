import JsonLd, { breadcrumbs } from '@/components/seo/JsonLd';
import type { Metadata } from 'next';
import { getTeamMembersServer } from '@/lib/fetchConfigServer';
import AboutClient from '@/components/about/AboutClient';

export const revalidate = 3600;

export const metadata: Metadata = {
    title: 'Quiénes somos: consultora creativa en Carlos Paz',
    description: 'Conocé al equipo de Quepia, consultora creativa de Villa Carlos Paz, Córdoba: gestión de redes sociales, producción audiovisual, diseño gráfico y branding.',
    alternates: {
        canonical: 'https://quepia.com/sobre-nosotros',
    },
    openGraph: {
        type: 'website',
        locale: 'es_AR',
        siteName: 'Quepia - Consultora Creativa',
        title: 'Quiénes somos: consultora creativa en Carlos Paz | Quepia',
        description: 'Conocé al equipo de Quepia, consultora creativa de Villa Carlos Paz, Córdoba: gestión de redes sociales, producción audiovisual, diseño gráfico y branding.',
        url: 'https://quepia.com/sobre-nosotros',
        images: [{ url: '/og-image.jpg', width: 1024, height: 537, alt: 'Equipo Quepia' }],
    },
    twitter: {
        card: 'summary_large_image',
        title: 'Quiénes somos: consultora creativa en Carlos Paz | Quepia',
        description: 'Conocé al equipo de Quepia, consultora creativa de Villa Carlos Paz, Córdoba: gestión de redes sociales, producción audiovisual, diseño gráfico y branding.',
        images: ['/og-image.jpg'],
    },
};

export default async function AboutPage() {
    // No se envían al cliente perfiles personales: el único perfil oficial es Instagram @quepiastudio.
    const team = (await getTeamMembersServer()).map(member => ({ ...member, instagram: null, linkedin: null }));
    const people = team.map(member => ({
        '@type': 'Person',
        name: member.nombre,
        jobTitle: member.rol,
        worksFor: { '@id': 'https://quepia.com/#organization' },
    }));
    const teamJsonLd = {
        '@context': 'https://schema.org',
        '@type': 'AboutPage',
        url: 'https://quepia.com/sobre-nosotros',
        isPartOf: { '@id': 'https://quepia.com/#website' },
        name: 'Sobre Nosotros | Quepia - Consultora Creativa',
        description: 'Consultora creativa de Villa Carlos Paz, Córdoba, Argentina, desde 2020.',
        mainEntity: {
            '@type': 'Organization',
            '@id': 'https://quepia.com/#organization',
            name: 'Quepia - Consultora Creativa',
            foundingDate: '2020',
            ...(people.length ? {
                employee: people,
                founder: people.filter((_, index) => /fundador/i.test(team[index].rol)),
            } : {}),
        },
    };

    return (
        <>
            <script
                type="application/ld+json"
                dangerouslySetInnerHTML={{ __html: JSON.stringify(teamJsonLd) }}
            />
            <JsonLd data={breadcrumbs([{ name: 'Sobre nosotros', path: '/sobre-nosotros' }])} />
            <AboutClient team={team} />
        </>
    );
}
