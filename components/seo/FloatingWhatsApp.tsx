'use client';
import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { MessageCircle } from 'lucide-react';
import { services } from '@/lib/seo/services';
import { isTrackableRoute } from '@/lib/marketing-analytics';
import { whatsappUrl } from '@/lib/contact';
export default function FloatingWhatsApp() {
  const pathname = usePathname();
  const [covered, setCovered] = useState(false);
  useEffect(() => {
    const targets = document.querySelectorAll(pathname === '/' ? '#hero, #consulta' : '#consulta');
    if (!targets.length) { setCovered(false); return; }
    const visible = new Set<Element>();
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.isIntersecting) visible.add(entry.target);
        else visible.delete(entry.target);
      }
      setCovered(visible.size > 0);
    }, { rootMargin: '-1px 0px' });
    targets.forEach(target => observer.observe(target));
    return () => observer.disconnect();
  }, [pathname]);
  if (!isTrackableRoute(pathname) || pathname === '/contacto' || covered) return null;
  const service = services.find(item => pathname === `/servicios/${item.slug}`)?.name;
  return <a href={whatsappUrl(service)} data-service={service || 'general'} aria-label={`Consultá por WhatsApp${service ? ` sobre ${service}` : ''}`} className="fixed bottom-5 right-5 z-[60] flex items-center gap-2 rounded-full border border-[#2ae7e4]/30 bg-[#101010] px-4 py-3 text-sm text-[#2ae7e4] shadow-xl hover:bg-[#1a1a1a]"><MessageCircle size={20} /><span className="hidden sm:inline">WhatsApp</span></a>;
}
