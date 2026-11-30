import { CONTACT_PHONE } from '@/lib/contact';
import JsonLd from "@/components/seo/JsonLd";
import type { Metadata } from 'next';
import { Suspense } from 'react';
import './globals.css';
import MarketingAnalytics from '@/components/analytics/MarketingAnalytics';
import ClientLayout from '@/components/layout/ClientLayout';
import { getSiteConfigServer } from '@/lib/fetchConfigServer';
import { OFFICIAL_INSTAGRAM_URL } from '@/lib/instagram';
import { services } from '@/lib/seo/services';

export const metadata: Metadata = {
  metadataBase: new URL('https://quepia.com'),
  title: {
    default: 'Quepia - Consultora Creativa',
    template: '%s | Quepia'
  },
  description: 'Quepia es una consultora creativa de Villa Carlos Paz, Córdoba, Argentina. Gestión de redes sociales, estrategia de marca, contenido orgánico, diseño y branding.',
  verification: { google: process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION },
  authors: [{ name: 'Quepia - Consultora Creativa' }],
  creator: 'Quepia',
  publisher: 'Quepia',
  formatDetection: {
    email: false,
    address: false,
    telephone: false,
  },
  openGraph: {
    type: 'website',
    locale: 'es_AR',
    url: 'https://quepia.com',
    title: 'Quepia - (RE)INVENTÁ TU MARCA',
    description: 'Hacemos crecer tu identidad visual con innovación. Gestión de redes sociales, estrategia de marca, diseño gráfico, branding y producción audiovisual.',
    siteName: 'Quepia - Consultora Creativa',
    images: [
      {
        url: '/og-image.jpg',
        width: 1024,
        height: 537,
        alt: 'Quepia - Consultora Creativa: (RE)INVENTÁ TU MARCA',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Quepia - (RE)INVENTÁ TU MARCA',
    description: 'Hacemos crecer tu identidad visual con innovación.',
    images: ['/og-image.jpg'],
  },
  // Íconos livianos generados desde logo.png (2001×2001, 151 KB): favicon.ico 16/32/48,
  // PNG de 192 px (múltiplo de 48, como pide Google para el favicon en resultados) y
  // apple-touch-icon de 180 px.
  icons: {
    icon: [
      { url: '/favicon.ico', sizes: '48x48' },
      { url: '/icon-192.png', type: 'image/png', sizes: '192x192' },
    ],
    shortcut: '/favicon.ico',
    apple: [{ url: '/apple-touch-icon.png', sizes: '180x180' }],
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      'max-video-preview': -1,
      'max-image-preview': 'large',
      'max-snippet': -1,
    },
  },
};

// Solo se publica streetAddress si config.direccion trae una calle real; si apenas repite
// la localidad ("Villa Carlos Paz, Córdoba, Argentina"), ya está en addressLocality/Region/Country.
function isRealStreetAddress(direccion?: string): direccion is string {
  if (!direccion) return false;
  const rest = direccion
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/villa carlos paz|carlos paz|provincia de cordoba|cordoba|argentina/g, '')
    .replace(/[^a-z0-9]/g, '');
  return rest.length > 0;
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Fetch site config on the server
  const config = await getSiteConfigServer();
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': ['LocalBusiness', 'ProfessionalService'],
    '@id': 'https://quepia.com/#organization',
    name: 'Quepia - Consultora Creativa',
    alternateName: 'Quepia',
    foundingDate: '2020',
    description: 'Consultora creativa de Villa Carlos Paz, Córdoba, Argentina. Especialistas en gestión de redes sociales, estrategia de marca y comunicación, contenido orgánico, diseño gráfico, branding, producción audiovisual y cobertura con dron.',
    url: 'https://quepia.com',
    logo: 'https://quepia.com/Logo_Quepia.svg',
    image: 'https://quepia.com/og-image.jpg',
    email: config.email_contacto || 'hola@quepia.com',
    telephone: CONTACT_PHONE,
    contactPoint: {
      '@type': 'ContactPoint',
      contactType: 'customer service',
      telephone: CONTACT_PHONE,
      email: config.email_contacto || 'hola@quepia.com',
      url: 'https://quepia.com/contacto',
      areaServed: 'AR',
      availableLanguage: 'Spanish',
    },
    // Horario confirmado por Quepia el 16/10/2026; coincide con lo visible en /contacto.
    openingHoursSpecification: [
      {
        '@type': 'OpeningHoursSpecification',
        dayOfWeek: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'],
        opens: '09:00',
        closes: '18:00',
      },
    ],
    address: {
      '@type': 'PostalAddress',
      addressLocality: 'Villa Carlos Paz',
      addressRegion: 'Córdoba',
      addressCountry: 'AR',
      ...(isRealStreetAddress(config.direccion) ? { streetAddress: config.direccion } : {}),
    },
    sameAs: [OFFICIAL_INSTAGRAM_URL],
    knowsAbout: [
      'Gestión de redes sociales',
      'Community manager',
      'Contenido orgánico para redes sociales',
      'Producción audiovisual',
      'Filmación con dron',
      'Fotografía de producto e inmobiliaria',
      'Diseño gráfico',
      'Branding e identidad visual',
      'Estrategia de marca y comunicación',
      'Diseño de packaging',
    ],
    areaServed: [
      { '@type': 'City', name: 'Villa Carlos Paz' },
      { '@type': 'Place', name: 'Valle de Punilla' },
      { '@type': 'City', name: 'Córdoba' },
      { '@type': 'AdministrativeArea', name: 'Provincia de Córdoba, Argentina' },
    ],
    hasOfferCatalog: {
      '@type': 'OfferCatalog',
      name: 'Servicios de Quepia - Consultora Creativa',
      itemListElement: services.map(service => ({
        '@type': 'Offer',
        itemOffered: { '@type': 'Service', name: service.name, url: `https://quepia.com/servicios/${service.slug}` },
      })),
    },
  };

  return (
    <html lang="es-AR">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Work+Sans:wght@300;400;500;600;700&display=swap"
        />
        <link rel="stylesheet" href="https://use.typekit.net/egc1iei.css" />
        <JsonLd data={jsonLd} />
      </head>
      <body className="font-sans antialiased min-h-screen">
        <Suspense fallback={null}>
          <MarketingAnalytics />
        </Suspense>
        <ClientLayout config={config}>
          {children}
        </ClientLayout>
      </body>
    </html>
  );
}
