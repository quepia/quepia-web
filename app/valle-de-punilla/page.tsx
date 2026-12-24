import LocationPage from '@/components/seo/LocationPage';
import { locations } from '@/lib/seo/landing-pages';
import { localMetadata } from '@/lib/seo/local-search';
const item = locations.find(item => item.slug === 'valle-de-punilla')!;
export const revalidate = 300;
export const metadata = localMetadata('valle-de-punilla', item.title);
export default function Page() { return <LocationPage slug="valle-de-punilla" />; }
