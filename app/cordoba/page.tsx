import LocationPage from '@/components/seo/LocationPage';
import { localMetadata } from '@/lib/seo/local-search';
export const revalidate = 300;
// El H1 conserva el título de landing-pages; el title de búsqueda va acortado a ~60 caracteres (SEO-34).
export const metadata = localMetadata('cordoba', 'Servicios creativos en Córdoba Capital y provincia');
export default function Page() { return <LocationPage slug="cordoba" />; }
