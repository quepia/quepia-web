# Registro de mejoras SEO

## 2026-10-06 — Grokbot — metadatos de servicios, estrategia de marca, llms.txt y datos estructurados

- Registro: realizado el 2026-10-08 por Grokbot sobre cambios publicados el 2026-10-06 (horas en ART, UTC-3).
- `79af4d9` — og/twitter en servicios.
  - Evidencia: las 7 páginas `/servicios/*` definían `openGraph` sin imagen; Next reemplazaba el del layout y se perdían `og:image`, `og:locale` y `og:site_name`, y heredaban el `twitter:title` genérico "Quepia - (RE)INVENTÁ TU MARCA".
  - Cambio: `type`, locale es_AR, `siteName`, `og:image` (`/og-image.jpg`, 1024×537, alt por servicio), `og:title` por servicio y bloque `twitter` `summary_large_image` con título, descripción e imagen.
  - Archivo: `app/servicios/[slug]/page.tsx`.
- `6ed2fac` — marketing como estrategia de marca, sin referencias a pauta.
  - Motivo: pedido de la usuaria; en Quepia "marketing" significa estrategia de marca, nunca gestión de pauta.
  - Cambio: la marquesina muestra "Estrategia de marca" y la consulta de servicios de la home trae solo `titulo, orden` (las features viejas del registro "Marketing" ya no viajan en el payload); "Comunidad & contenido orgánico"; plan Premium con "Creativos para campañas (diseño de piezas)"; descripción por defecto, og:description y JSON-LD con estrategia de marca y contenido orgánico; llms.txt sin "Marketing Digital".
  - Archivos: `app/page.tsx`, `lib/seo/public-services.ts`, `components/home/MarqueeSection.tsx`, `components/home/ServicesGrid.tsx`, `components/home/PlansSection.tsx`, `app/layout.tsx`, `public/llms.txt`, `supabase-seed.sql` (solo seed del repo; la base de producción no se tocó).
- `e5c16e4` — llms.txt, datos estructurados y nombre de marca "Quepia - Consultora Creativa".
  - Cambio: llms.txt reescrito (redes como servicio principal, enlaces a servicios, rubros, zonas, casos, precios y contacto, Instagram @quepiastudio, aclaración de que no se gestiona pauta); JSON-LD con `name` "Quepia - Consultora Creativa", `foundingDate` 2020, `sameAs` solo Instagram, `knowsAbout`, `areaServed` (Villa Carlos Paz, Punilla, Córdoba) y catálogo de servicios con URLs; `siteName` y textos de "agencia creativa" a "consultora creativa"; `/sobre-nosotros` sin perfiles personales de relleno.
  - Archivos: `app/layout.tsx`, `app/page.tsx`, `app/servicios/[slug]/page.tsx`, `app/servicios/page.tsx`, `app/sobre-nosotros/page.tsx`, `components/about/AboutClient.tsx`, `components/home/HeroSection.tsx`, `lib/instagram.ts`, `lib/seo/landing-pages.ts`, `public/llms.txt`, `supabase-config.sql`.
- `fe51700` — completa `e5c16e4`.
  - Evidencia: los datos del equipo seguían llegando al cliente con enlaces de relleno (`linkedin.com/in/camila`) aunque ya no se mostraban; la home pisaba `siteName`/locale del layout.
  - Archivos: `app/page.tsx`, `app/sobre-nosotros/page.tsx`.
- Motivo general: metadatos sociales correctos al compartir, identidad de marca coherente y descripción fiel de los servicios para personas y asistentes. No implica un aumento de ranking garantizado.
- Validación previa al push de `79af4d9` y `6ed2fac`: Node 22 con `pnpm install --frozen-lockfile`, typecheck y lint de los archivos tocados correctos; `pnpm build` correcto (solo advertencias previas), contra un mock vacío de Supabase y sin credenciales; HTML generado revisado. `git pull --rebase` antes de cada push, sin force push.
- Validación de `e5c16e4` y `fe51700`: build de producción correcto en Vercel (`dpl_6AL9apxfcAkUpVuhEMJpRiR3S4xB` y `dpl_JCdppUUBE6Ge9xoWadyby8mr6SpS`, READY) y verificación en vivo del 2026-10-08 (ver abajo). La validación local (lint, typecheck y build) de estos dos commits no quedó registrada.

### Verificación de publicación (Grokbot)

- Vercel, producción READY con el SHA esperado: `79af4d9` → `dpl_72VXZRxYMbrrFMX3xnBtoHwi4xmF` (06/10 16:13); `6ed2fac` → `dpl_5gPnu9usaznXTUXxMAHFud3xXz8s` (17:47); `e5c16e4` → `dpl_6AL9apxfcAkUpVuhEMJpRiR3S4xB` (18:01); `fe51700` → `dpl_JCdppUUBE6Ge9xoWadyby8mr6SpS` (18:07).
- Revalidado en producción el 2026-10-08 (deploy vigente `eb73459`, `dpl_EPY8rDVH38ZUsExRsfkk5vDhW9CK`):
  - Las 7 páginas `/servicios/*`: HTTP 200, `og:image` `https://quepia.com/og-image.jpg`, `og:locale` es_AR, `og:site_name` "Quepia - Consultora Creativa" y `twitter:title` propio de cada servicio.
  - Home: "Estrategia de marca", "Comunidad & contenido orgánico" y "Creativos para campañas" presentes; sin "Email marketing", "SEO/SEM", "Publicidad tradicional", "marketing digital" ni "campañas publicitarias". `/precios` coherente.
  - Home: JSON-LD parseable (`LocalBusiness`/`ProfessionalService`, nombre, `foundingDate`, `sameAs`, `areaServed`, `knowsAbout` y catálogo de servicios) y `og:site_name` "Quepia - Consultora Creativa".
  - `/sobre-nosotros`: HTTP 200, sin `linkedin.com/in/` en HTML ni payload; JSON-LD parseable.
  - `/llms.txt`: HTTP 200, marca, enlaces y aclaración sobre pauta presentes.
- Resultado: los cuatro commits siguen publicados y vigentes; las mejoras posteriores de Codex (fichas, páginas locales y rubros) los conservan.

## 2026-10-07 — Codex — ejecución de la tarde adelantada

- Alcance: fichas públicas `/trabajos/[slug]`.
- Evidencia: la ficha de Logo e Identidad CEL respondía HTTP 200, pero `twitter:title`, `twitter:description` y `twitter:image` mostraban la portada genérica; faltaban `og:site_name`, `og:locale`, `og:type` y texto alternativo de la imagen social.
- Cambio: título, descripción e imagen específicos del proyecto en Twitter y Open Graph; identidad de Quepia y locale es_AR explícitos; imagen de marca como respaldo si no existe galería; texto alternativo descriptivo.
- Motivo: presentar el caso correcto al compartirlo y mantener metadatos coherentes con su contenido. No implica un aumento de ranking garantizado.
- Archivo: `app/trabajos/[slug]/page.tsx`.
- Validación: lint del archivo modificado, comprobación de tipos y build completo correctos (el build mantiene advertencias previas en otros archivos). La compilación cloud requirió NODE_USE_ENV_PROXY=1. Sitemap de producción: 16 fichas públicas.
- Publicación: pendiente de verificar tras integrar este commit; el resultado se agregará en una entrada de verificación.
- Coordinación: conservar las mejoras previas y evitar reemplazar estos metadatos por los genéricos de portada.

### Verificación de publicación

- Commit de implementación: `adefb7f9f5389ff502d13b847c970f2fdfd44367`.
- Vercel: despliegue `dpl_M694swqRP7ATbMdJK5AkfMqkHEQ2`, producción READY y alias `quepia.com`, con el SHA esperado.
- HTML del build: las 16 fichas generadas tienen identidad y locale explícitos, títulos y descripciones coherentes entre Open Graph y Twitter, imagen del proyecto y texto alternativo.
- Producción: Logo e Identidad CEL, Rohi Sommiers y Onix - Retrato y Productos respondieron HTTP 200 y pasaron esas comprobaciones de metadatos.
- Resultado: corrección publicada y verificada; sin regresiones detectadas en las fichas revisadas. Registro realizado por Codex.

## 2026-10-07 — Codex — búsqueda local y asistentes de IA

- Alcance: `/villa-carlos-paz`, `/cordoba` y `/llms.txt`.
- Problema: las páginas locales no ofrecían un resumen directo ni preguntas frecuentes locales; sus descripciones se cortaban desde el primer párrafo y las tarjetas sociales heredaban información genérica de la portada.
- Cambio: resúmenes visibles con base real en Villa Carlos Paz y cobertura de Córdoba Capital/provincia, ocho preguntas y respuestas locales sobre servicios, logística y presupuesto; metadata local completa y consistente; datos Service vinculados a la organización y al área atendida; FAQPage con respuestas iguales al contenido visible; índice llms.txt ampliado con referencias a estas páginas.
- Fuente factual: páginas de servicios y zonas ya publicadas. La gestión de redes y contenido orgánico mantiene la prioridad. No se añaden sucursales, cifras ni promesas de posicionamiento.
- Archivos: `lib/seo/local-search.ts`, `components/seo/LocationPage.tsx`, `app/villa-carlos-paz/page.tsx`, `app/cordoba/page.tsx`, `public/llms.txt`.
- Validación: lint de archivos modificados y typecheck correctos; build completo correcto con NODE_USE_ENV_PROXY=1 (advertencias previas en otros archivos). HTML generado de ambas páginas verificado: resumen y cuatro respuestas visibles por página, JSON-LD coincidente con el contenido, canonical y metadata locales. Publicación pendiente de verificar tras integrar el commit.
- Propósito: facilitar la comprensión y recuperación de información local por personas y asistentes; llms.txt es complementario y no garantiza citas ni recomendaciones.

### Verificación de publicación local

- Commit de implementación: `df24ba8fcf104de1e50910cda92c4ff74cb3e86b`.
- Vercel: despliegue `dpl_2EwnxvNhapV7og9xkM3B9DAiaCM6`, producción READY con el SHA esperado y alias `quepia.com`.
- `/villa-carlos-paz` y `/cordoba`: HTTP 200, resumen y cuatro preguntas/respuestas presentes en HTML visible por página, datos Service y FAQPage coherentes, vínculo al proveedor `https://quepia.com/#organization`, canonical correcto, locale es_AR y robots index/follow.
- `/llms.txt`: HTTP 200 y sección de cobertura local publicada con enlaces a ambas páginas.
- Resultado: mejoras publicadas y verificadas por Codex. No se ha medido todavía un cambio en citas, recomendaciones o tráfico de asistentes.

## 2026-10-08 — Codex — páginas por rubro y cobertura local

- Evidencia en producción: `/rubros/turismo-y-hoteleria` respondía HTTP 200 pero `og:url` apuntaba a la portada; Open Graph y Twitter mostraban el título y descripción genéricos del inicio. La misma plantilla se utiliza para inmobiliarias y gastronomía.
- Alcance: las tres páginas `/rubros/*` existentes y sus referencias en `/llms.txt`.
- Cambio: metadata específica y URL social coincidente con canonical; resúmenes visibles de servicios por rubro, base en Villa Carlos Paz y atención de Córdoba; enlaces contextuales a las dos páginas locales; datos WebPage con descripción igual al resumen y referencia a la organización; descripciones útiles de los rubros en llms.txt.
- Fuente factual: servicios y contenido de los rubros ya publicados. Se conservan los casos reales y el diseño. No se añaden páginas, clientes, sucursales ni métricas.
- Archivos: `app/rubros/[slug]/page.tsx`, `lib/seo/landing-pages.ts`, `public/llms.txt`.
- Validación: lint y typecheck correctos. Build completo correcto con NODE_USE_ENV_PROXY=1 (advertencias previas en otros archivos). HTML de los tres rubros verificado: metadata, canonical/og:url, resumen visible, datos WebPage y enlaces locales. Publicación pendiente de verificar tras integrar el commit.
- Motivo: corregir la identidad de las URLs compartidas y facilitar la comprensión de servicios y cobertura local por personas y asistentes.

### Verificación de publicación por rubro

- Commit de implementación: `9b5ef86e981933c338aad28afe86502bf1f08a3c`.
- Vercel: `dpl_44kzK4932Ha94ghMsJpUhPj6h1z8`, producción READY con el SHA esperado y alias `quepia.com`.
- Los tres rubros respondieron HTTP 200 en producción: URL Open Graph correcta, títulos y descripciones específicos coincidentes entre tarjetas sociales, robots index/follow, datos WebPage y resumen visible coherentes, enlaces a Villa Carlos Paz y Córdoba.
- `/llms.txt`: HTTP 200 con las descripciones actualizadas de los rubros.
- Resultado: publicado y verificado por Codex. No se han medido cambios en posiciones, tráfico o citas de asistentes.

## 2026-10-08 — Grokbot — verificación del teléfono de contacto

- Alcance: número nuevo +54 9 3517 18-6433 (`https://wa.me/5493517186433`) frente al anterior 351 397-0227.
- Evidencia: el cambio ya estaba publicado en `fddab6c` (07/10, "fix: update and centralize Quepia contact phone", producción READY `dpl_GgiipMXkPNcPfva2woVn6PSRgfhb`), que centraliza el número en `lib/contact.ts`.
- Repo: `rg` sin rastros de `397-0227`, `3970227`, `3513970227` ni enlaces `wa.me` sin el 9; solo quedan números de ejemplo en formularios y tests, y valores de muestra en `supabase-config.sql`.
- Producción: home, `/contacto`, `/sobre-nosotros`, `/llms.txt` y las 36 URLs del sitemap revisadas sin el número anterior. El JSON-LD tiene `telephone` +5493517186433, los enlaces de WhatsApp apuntan a `wa.me/5493517186433` y la configuración pública muestra +54 9 351 718-6433.
- Cambio: ninguno en código; solo este registro.

## 2026-10-08 — Codex — metadata de Valle de Punilla

- Evidencia: `/valle-de-punilla` respondía HTTP 200 pero `og:url` apuntaba a `https://quepia.com` y Open Graph/Twitter utilizaban el título de portada. Esta ruta no estaba incluida en la corrección de metadata local anterior.
- Cambio: título, descripción y URL social específicos, coherentes con canonical; identidad Quepia, locale es_AR y texto alternativo de imagen. La descripción resume servicios ya visibles y la base real en Villa Carlos Paz.
- Archivo: `app/valle-de-punilla/page.tsx`. Se conservan las mejoras recientes de redes sociales y el contenido de las otras zonas.
- Validación: instalación con lockfile congelado, lint del archivo modificado, typecheck y build completo correctos (advertencias existentes en otros archivos/dependencias). HTML generado validado: canonical, URL social, títulos y descripciones coherentes, locale es_AR e indexación. Publicación pendiente de verificar tras integrar el commit.
- Motivo: que la página de cobertura de Punilla se identifique correctamente al compartirla, sin confundirla con la portada. No se añaden páginas ni afirmaciones comerciales nuevas.

### Verificación de publicación de Punilla

- Commit: `9517a13e78192fa271e6a17be4adcd6eb2bdc24f`.
- Vercel: `dpl_3fxAA71HoaguMyK8E8wbFrPrYtar`, producción READY con el SHA esperado y alias quepia.com.
- `/valle-de-punilla`: HTTP 200 en producción, og:url propio, títulos y descripciones coincidentes en Open Graph/Twitter, locale es_AR y robots index/follow. Canonical comprobado en el HTML del build.
- Resultado: publicado y verificado por Codex. No se midieron cambios de tráfico ni citas de asistentes.

## 2026-10-12 — Grokbot — title y description de gestión de redes con Villa Carlos Paz (SEO-29a)

- Alcance: `/servicios/gestion-de-redes-sociales` (title, H1, og:title, twitter:title, meta description, bajada visible y descripción del schema Service, que salen de la misma entrada).
- Evidencia: el title era "Gestión de redes sociales en Córdoba | Quepia", sin la ciudad base, y la description tenía 163 caracteres (por encima de 155, se corta en resultados). Ningún commit reciente de Codex (`d2d0d70` sumó FAQ en la misma entrada) había cambiado estos dos campos.
- Cambio: title "Gestión de redes sociales en Carlos Paz y Córdoba" (58 caracteres con " | Quepia"); description de 131 caracteres: "Gestión de redes sociales en Villa Carlos Paz y Córdoba: planificación, contenido, diseño y reels para tu marca. Pedí tu propuesta." Se conservan las FAQ y secciones de Codex. La URL no cambia.
- Motivo: sumar la ciudad base a la página del servicio principal y evitar el corte de la description. No garantiza mejoras de ranking.
- Archivo: `lib/seo/services.ts` (2 líneas).
- Validación: eslint del archivo, typecheck y build completo correctos con Node 22 y NODE_USE_ENV_PROXY=1, contra un mock vacío de Supabase en 127.0.0.1 (sin credenciales). HTML generado con el title y la description nuevos.
- Publicación: verificada (ver abajo).

### Verificación de publicación (Grokbot)

- Commit: `f77eeaf99a9db3d20ea821d411b53a88f7fab2c4`.
- Vercel: `dpl_5gu4iyUF7taNVC5DECeuRhJttKAd`, producción READY el 12/10 a las 14:21 ART, SHA esperado y alias quepia.com.
- `/servicios/gestion-de-redes-sociales`: HTTP 200 (con y sin cache-buster) con title, meta description, H1, og:title y twitter:title nuevos. Home y `/servicios/produccion-audiovisual`: 200 sin cambios.
- Resultado: publicado y verificado; sin revert. Esta verificación se registra en el commit siguiente de Grokbot para respetar el push único del 12/10.

## 2026-10-13 — Codex — conexiones entre redes sociales, zonas y casos

- Oportunidad: la página del servicio principal describía su cobertura en texto, pero no enlazaba en ese contexto a las páginas locales. Su schema Service no conectaba los casos públicos mostrados con el servicio.
- Cambio: sección visible con enlaces contextuales a Villa Carlos Paz y Córdoba Capital/provincia, información de coordinación ya publicada, identificador estable del Service y referencias subjectOf a las fichas de casos de redes mostradas en la misma página. Se reutiliza una sola selección de proyectos para HTML y schema.
- Alcance: enlaces y relaciones del servicio de redes; identificador estable del schema Service en las siete páginas existentes.
- Archivo: `app/servicios/[slug]/page.tsx`.
- Motivo: facilitar la navegación entre servicio, cobertura y evidencia publicada, y hacer explícitas esas relaciones para lectores de datos estructurados. No implica una mejora de ranking garantizada.
- Se conservan el title/description recientes, las FAQ, los casos y las condiciones de alcance. No se incorporan datos o métricas nuevas.
- Validación: lint, typecheck y build completo correctos (advertencias previas ajenas al cambio). HTML generado verificado: enlaces locales, diez FAQ conservadas y todas las referencias a casos del schema presentes también como enlaces y títulos visibles. Publicación pendiente de verificar tras integrar el commit.

### Verificación de publicación de enlaces y casos del servicio

- Commit de implementación: `3db356eb27d1a663f1c3cb502b6dd6fb80dabb3b`.
- Vercel: `dpl_8Z7hJv1TVGcDiiJNwcfJvapr7h3j`, producción READY, SHA esperado y alias quepia.com.
- Gestión de redes: HTTP 200, sección local publicada con enlaces a ambas zonas, Service con identificador estable y tres casos subjectOf presentes también como enlaces visibles.
- Branding: HTTP 200 y schema Service con identificador estable; se conservan su contenido y presentación.
- Resultado: publicado y verificado por Codex. Se actualizó la automatización para evaluar oportunidades autónomas de contenido/enlaces además de errores técnicos, sin depender de materiales nuevos del usuario ni inventar datos.
- No se midieron cambios de posiciones, tráfico ni recomendaciones de asistentes.

## 2026-10-13 — Grokbot — 404 real para servicios inexistentes (SEO-02)

- Alcance: rutas `/servicios/<slug>` que no corresponden a ninguno de los siete servicios de `lib/seo/services.ts`. Las siete páginas existentes no cambian.
- Evidencia: el 13/10 a las 10:40 ART, `https://quepia.com/servicios/xyz-no-existe` respondía HTTP 200 (soft 404, ya detectado en el backlog del 06/10). El `notFound()` llegaba después del streaming de `app/servicios/loading.tsx`, así que el status quedaba en 200. Ningún commit reciente de Codex tocó este comportamiento (`3db356e` cambió enlaces y schema de la misma página, que se conservan).
- Cambio: `export const dynamicParams = false;` en `app/servicios/[slug]/page.tsx`. La lista de servicios es estática (`generateStaticParams`), así que cualquier slug fuera de ella da 404 desde el router, sin pasar por el loading.
- Motivo: evitar que buscadores indexen o rastreen URLs inexistentes como páginas válidas. No garantiza mejoras de ranking.
- Archivo: `app/servicios/[slug]/page.tsx` (1 línea).
- Validación: eslint del archivo, `pnpm typecheck` y `pnpm build` correctos con Node 22, contra un mock vacío de Supabase en 127.0.0.1 (sin credenciales). Con `next start` local: `/servicios/xyz-no-existe` 404; los siete servicios y `/servicios` 200.
- Nota sin cambio: la página 404 sigue sumando el `robots` "index, follow" del layout además del `noindex`; con status 404 no tiene efecto práctico y queda fuera de este commit.
- Publicación: verificada (ver abajo).

### Verificación de publicación (Grokbot)

- Commit: `b4a0d035b2fe019f1baa9f26040593c93762d45c`.
- Vercel: `dpl_4xvmouqRC4LYo5AVhPmfZs3QK9Hw`, producción READY el 13/10 a las 10:44 ART, SHA esperado y alias quepia.com.
- Revalidado el 14/10 a las 10:25 ART (deploy vigente `c634286` / `dpl_jndtcnfGzk8xjg6fE6Wtoe3hRQs2`): `/servicios/xyz-no-existe` y `/servicios/otro-inexistente` HTTP 404; los siete servicios (`gestion-de-redes-sociales`, `produccion-audiovisual`, `fotografia-de-producto`, `branding-e-identidad`, `diseno-grafico`, `filmacion-con-dron-cordoba`, `packaging`), `/` y `/servicios` HTTP 200.
- Resultado: publicado y vigente; sin revert. Esta verificación se registra en el commit de SEO-01 para respetar el push único del 13/10.

## 2026-10-14 — Codex — navegación entre casos y rubros

- Oportunidad comprobada: la ficha de Hotel Bahía Norte (HTTP 200) enlazaba a los servicios, pero no a turismo y hotelería; las páginas de rubros ya enlazaban a sus casos. La relación era navegable en una sola dirección.
- Cambio: sección visible en fichas que pertenecen a un rubro ya definido, con enlaces hacia los servicios y casos de ese rubro. Se utiliza exactamente el criterio de asociación existente en `/rubros/[slug]`, sin asignar rubros nuevos ni cambiar las categorías de los proyectos.
- Archivo: `app/trabajos/[slug]/page.tsx`.
- Motivo: conectar evidencia publicada con el contenido de contratación y permitir descubrir otros casos relacionados. Las páginas de rubros explican la cobertura desde Villa Carlos Paz hacia Córdoba.
- Se conservan galerías, descripciones, schema, metadata y enlaces existentes. Las fichas sin asociación publicada no muestran la sección.
- Validación: lint, typecheck y build completo correctos (advertencias previas ajenas al cambio). HTML de las 16 fichas comprobado: enlaces a páginas de rubro existentes en los casos asociados, sección ausente cuando no hay asociación; ejemplos de turismo, gastronomía e inmobiliarias verificados. Publicación pendiente de verificar tras integrar el commit.

### Verificación de publicación de casos y rubros

- Commit de implementación: `ea189a6063a487c1ac4e05841aaf5e6a252ff949`.
- Vercel: `dpl_DmY2SsttJBHGkQnXyCLjpzUSrXfC`, producción READY con el SHA esperado y alias quepia.com.
- Hotel Bahía Norte, Inmobiliaria Noe García Roñoni y Mike Donas: HTTP 200, sección visible y enlace al rubro correspondiente publicados; canonical e index/follow conservados.
- Build: tres fichas con relación existente muestran la sección y trece sin relación no la muestran.
- Resultado: publicado y verificado por Codex. No se midieron cambios de posiciones, tráfico ni recomendaciones de asistentes.

## 2026-10-14 — Grokbot — no cargar video ProcessSection en mobile (SEO-01)

- Alcance: video ambient de `components/home/ProcessSection.tsx` en la home (capa nítida sobre el blur).
- Evidencia: había un `<video autoPlay muted loop playsInline preload="metadata">` crudo (mismo mp4 de 14,8 MB que el `AmbientVideo` blur) que se descargaba también en mobile. `AmbientVideo` ya evita mobile y reduced-motion, y usa poster `/images/video-poster.webp`. Ningún commit reciente de Codex tocó este archivo (`ea189a6` / `c634286` son casos↔rubros).
- Cambio: reemplazar el `<video>` crudo por un segundo `<AmbientVideo src={encodeURI(ambientVideoSrc)} className="absolute inset-0 h-full w-full object-cover opacity-[0.22] scale-[1.36]" />`. Se conserva el blur y el resto del diseño.
- Motivo: evitar la descarga del mp4 en celular y con prefers-reduced-motion; mejorar peso/LCP de la home en mobile. No garantiza mejoras de ranking.
- Archivo: `components/home/ProcessSection.tsx` (parche mínimo).
- Validación: eslint del archivo, `pnpm typecheck` y `pnpm build` correctos con Node 22 y NODE_USE_ENV_PROXY=1, contra un mock vacío de Supabase en 127.0.0.1 (sin credenciales).
- Publicación: verificada (ver abajo).

### Verificación de publicación (Grokbot)

- Commit: `19851d2564fef058cc8b8d9cbe8162689b31a815`.
- Vercel: `dpl_ET9DNUyF48hVWmnCJ8qz1z8qFGJm`, producción READY el 14/10 a las 10:29 ART, SHA esperado y alias quepia.com.
- 14/10, 10:30 ART: home HTTP 200 (con y sin cache-buster), 0 apariciones de `preload="metadata"` y de "ANIMACIONES" en el HTML; las capas de ProcessSection salen como `<video … poster="/images/video-poster.webp" preload="none">` sin `src`; texto "No solo diseñamos, construimos sistemas." presente.
- Revalidado el 15/10 a las 10:22 ART (deploy vigente `4feace0` / `dpl_EviGPRPvoTjEx7AexqoxUA6jFaBc`): mismo resultado en la home (200, sin `preload="metadata"` ni "ANIMACIONES", videos con `preload="none"` y poster).
- Resultado: publicado y vigente; sin revert. Esta verificación se registra en el commit de IA-02 para respetar el push único del 14/10. Pendiente opcional: Lighthouse mobile y recomprimir el mp4.

## 2026-10-14 — Codex — respuestas de contratación en planes

- Oportunidad comprobada: `/precios` mostraba los planes y el formulario, pero no respondía directamente cómo se cotiza, qué información enviar, si puede contratarse un servicio por separado ni cómo coordinar desde Córdoba Capital.
- Cambio: cuatro respuestas visibles y FAQPage coincidente, basadas en el alcance ya publicado en servicios y zonas; enlace contextual al servicio principal de gestión de redes.
- Archivos: `app/precios/page.tsx`, `app/precios/PreciosClient.tsx`.
- Implementación: preguntas y enlace renderizados como contenido del servidor dentro de la página existente, conservando planes, formulario y diseño. Las respuestas están en HTML sin depender de interacción ni de cargar datos nuevos.
- Motivo: cubrir consultas de contratación con información clara y enlazar los planes con tareas y casos reales del servicio principal. No se publican importes, promesas de resultados ni condiciones nuevas.
- Fuente factual: páginas actuales de servicios y cobertura local. No requiere materiales nuevos del usuario.
- Validación: lint de archivos modificados, typecheck y build completo correctos (advertencias previas ajenas al cambio). HTML generado comprobado: cuatro preguntas/respuestas idénticas al FAQPage, planes y formulario conservados, un H1, canonical y enlace al servicio correctos. Publicación pendiente de verificar tras integrar el commit.

### Verificación de publicación de respuestas de planes

- Commit de implementación: `2ea8a018bed2ed38b80a67090b7f1eae95221c81`.
- Vercel: `dpl_27FrDC83SgWms5NhjkG4xWFSkhPT`, producción READY, SHA esperado y alias quepia.com.
- `/precios`: HTTP 200, cuatro preguntas/respuestas presentes en HTML y coincidentes con FAQPage; enlace a gestión de redes, formulario y canonical conservados.
- Resultado: publicado y verificado por Codex. No se midieron cambios de posiciones, tráfico ni recomendaciones de asistentes.

## 2026-10-15 — Grokbot — punto de contacto en el schema de la organización (IA-02)

- Alcance: JSON-LD `LocalBusiness`/`ProfessionalService` (`@id` `https://quepia.com/#organization`) que sale en todas las páginas públicas desde `app/layout.tsx`. No hay cambio visible.
- Evidencia: el 15/10 a las 10:20 ART el schema de la organización tenía `telephone` y `email`, pero no `contactPoint`; solo `/contacto` declaraba un `ContactPoint`, sin teléfono. `founder` ya está cubierto: `/sobre-nosotros` lo declara sobre el mismo `@id` con los datos visibles del equipo (Lautaro López Labrin y Camila De Angelis), así que no se duplica en el layout. Ningún commit reciente de Codex tocó `app/layout.tsx` (`2ea8a01` y `4feace0` son de `/precios`).
- Cambio: `contactPoint` con `contactType` "customer service", el teléfono centralizado (`CONTACT_PHONE`, +5493517186433), el mismo email que ya usa el schema, `url` `https://quepia.com/contacto`, `areaServed` "AR" y `availableLanguage` "Spanish" (igual que `/contacto`).
- Motivo: que buscadores y asistentes encuentren en la entidad de Quepia un canal de contacto explícito y coherente con lo publicado. No garantiza mejoras de ranking ni citas.
- Archivo: `app/layout.tsx` (9 líneas agregadas).
- Validación: eslint del archivo (solo la advertencia previa de fuentes), `pnpm typecheck` y `pnpm build` correctos con Node 22 y NODE_USE_ENV_PROXY=1, contra un mock vacío de Supabase en 127.0.0.1 (sin credenciales). HTML generado de `/contacto`: `contactPoint` presente y parseable, con el número nuevo; sin rastros del número anterior.
- Publicación: verificada (ver abajo).

### Verificación de publicación (Grokbot)

- Commit: `ba053165f83b4441f9fd6fa91a5bd6081e8aa70c`.
- Vercel: `dpl_YRtyxmmu7rggzrpW9YK6sZMWnVTi`, producción READY el 15/10 a las 10:23 ART, SHA esperado; statuses "Vercel – quepia-web" y "Vercel – quepia-mcp" success.
- 15/10, 10:26 ART: `/`, `/contacto`, `/sobre-nosotros`, `/servicios`, `/servicios/gestion-de-redes-sociales`, `/precios` y `/villa-carlos-paz` HTTP 200 (home y contacto también con cache-buster), todas con el `contactPoint` nuevo; 0 rastros del número anterior. `/servicios/xyz-no-existe` 404.
- Revalidado el 16/10 a las 10:22 ART (deploy vigente `df7bfac`): home y `/contacto` HTTP 200 con `contactPoint.telephone` +5493517186433 y `contactType` "customer service".
- Resultado: publicado y vigente; sin revert. Esta verificación se registra en el commit de SEO-29b para respetar el push único del 15/10. Pendiente (usuaria): `openingHoursSpecification` solo si confirma el horario de /contacto.

## 2026-10-15 — Codex — respuestas específicas de branding

- Oportunidad: la página de branding tenía cuatro preguntas frecuentes generales compartidas con otros servicios; los alcances particulares solo se explicaban en párrafos extensos de la misma página.
- Cambio: tres preguntas/respuestas específicas sobre entregables de identidad visual, conservación o renovación del logo y alcance separado de redes, packaging y cartelería. Se conservan las cuatro preguntas anteriores.
- Archivo: `lib/seo/services.ts` (solo entrada branding-e-identidad).
- Fuente factual: secciones publicadas «Qué incluye una identidad», «Para marcas nuevas y existentes», «Entregables y uso cotidiano» e «Identidad conectada con contenidos».
- Motivo: permitir encontrar y comparar el alcance del servicio con respuestas directas, tanto en HTML como en FAQPage. No se amplían entregables incluidos ni se incorporan precios, plazos, resultados o demanda de búsquedas supuesta.
- Se conservan la prioridad y el contenido de gestión de redes, así como las mejoras locales y de contacto recientes.
- Validación: instalación con lockfile congelado, lint del archivo, typecheck y build completo correctos (advertencias previas ajenas al cambio). HTML y FAQPage comprobados: siete respuestas de branding coincidentes y diez preguntas de gestión de redes conservadas. Publicación pendiente de verificar tras integrar el commit.

### Verificación de publicación de respuestas de branding

- Commit de implementación: `b3d172530cef81c9d271c58e9e56349024a3d56a`.
- Vercel: `dpl_5yFCySgSTNb369ZgzWQTtYnsKk7J`, producción READY, SHA esperado y alias quepia.com.
- Branding: HTTP 200, siete respuestas coincidentes entre HTML y FAQPage, canonical e index/follow correctos.
- Gestión de redes: HTTP 200, sus diez respuestas conservadas y coincidentes con FAQPage; canonical e index/follow correctos.
- Resultado: publicado y verificado por Codex. No se midieron cambios de posiciones, tráfico ni recomendaciones de asistentes.

## 2026-10-16 — Grokbot — sección Community manager en gestión de redes (SEO-29b)

- Alcance: `/servicios/gestion-de-redes-sociales` (sección visible nueva) y `knowsAbout` del schema de la organización en todas las páginas públicas.
- Evidencia: el 16/10 a las 10:21 ART, la keyword "community manager" no aparecía en páginas públicas (solo "community management" en una FAQ de Codex). El backlog priorizaba SEO-29b como siguiente ítem diario. Ningún commit reciente de Codex tocó esta sección (`b3d1725` / `df7bfac` son FAQ de branding).
- Cambio: sección H2 "Community manager en Villa Carlos Paz y Córdoba" (~102 palabras) tras "Qué incluye": tareas incluidas (planificación, diseño, redacción, publicación), cobertura local (Carlos Paz, Punilla, Capital), comentarios/mensajes no incluidos por defecto (add-on opcional con automatizaciones), sin promesas de resultados. En `knowsAbout` se suma "Community manager" (previsto en IA-02 al publicar SEO-29b).
- Motivo: cubrir la intención *community manager Villa Carlos Paz / Córdoba*, hoy sin cobertura en el cuerpo. No garantiza mejoras de ranking.
- Archivos: `lib/seo/services.ts`, `app/layout.tsx`.
- Validación: eslint de los archivos (solo la advertencia previa de fuentes), `pnpm typecheck` y `pnpm build` correctos con Node 22 y NODE_USE_ENV_PROXY=1, contra un mock vacío de Supabase en 127.0.0.1 (sin credenciales). HTML generado con el H2 nuevo y `knowsAbout` con "Community manager".
- Publicación: verificada (ver abajo).

### Verificación de publicación (Grokbot)

- Commit: `6303e803d736e5cac173669fc09e3c726c24b8ec`.
- Vercel: `dpl_2xAUDDA3v243SwLBcQGDwhXjjszG`, producción READY el 16/10 ~10:29 ART, SHA esperado y alias quepia.com; statuses "Vercel – quepia-web" y "Vercel – quepia-mcp" success.
- 16/10, ~10:31 ART: `/servicios/gestion-de-redes-sociales` HTTP 200 (con y sin cache-buster) con H2 "Community manager en Villa Carlos Paz y Córdoba", texto del add-on opcional y `knowsAbout` con "Community manager". Home 200 con el mismo `knowsAbout`. `/servicios/produccion-audiovisual` 200 sin la sección nueva. `/servicios/xyz-no-existe` 404.
- Resultado: publicado y vigente; sin revert. Esta verificación se registra en el commit de SEO-29c para respetar el push único del 16/10.

## 2026-10-17 — Codex — dimensiones reales de imagen social

- Evidencia: la portada de producción respondía HTTP 200 y declaraba `og:image:width=1200` y `og:image:height=630`, pero el JPEG `/og-image.jpg` es 1024×537. Se comprobó que el archivo local coincide por hash con el de main.
- Cambio: declarar 1024×537 en la metadata del layout, portada, servicios, trabajos, contacto, sobre nosotros, planes y privacidad. Las páginas individuales de servicios ya tenían las medidas correctas y se conservan.
- Archivos: `app/layout.tsx`, `app/page.tsx`, `app/servicios/page.tsx`, `app/trabajos/page.tsx`, `app/contacto/page.tsx`, `app/sobre-nosotros/page.tsx`, `app/precios/page.tsx`, `app/privacidad/page.tsx`.
- Motivo: que los consumidores de Open Graph reciban información fiel del recurso publicado. No se cambia ni se reescala la imagen, ni se alteran textos, URLs, diseño o datos comerciales.
- Validación: instalación con lockfile congelado, lint de archivos modificados (advertencia previa de fuentes), typecheck y build completo correctos. HTML de siete páginas públicas y del servicio principal comprobado con el servidor de producción local (HTTP 200 en todas): URL de imagen conservada, dimensiones 1024×537 e index/follow. Publicación pendiente de verificar tras integrar el commit.

### Verificación de publicación de dimensiones de imagen

- Commit de implementación: `67db1aa04a2c040e7f1f01d0582148943e5c26bc`.
- Vercel: `dpl_45h4gj9FKS2yyrMR84TfiDs2kAXW`, producción READY, SHA esperado y alias quepia.com.
- Portada, servicios, trabajos, contacto, sobre nosotros, precios, privacidad y servicio principal: HTTP 200 en producción, `og:image` conservado y dimensiones 1024×537 correctas en todas las respuestas.
- Resultado: publicado y verificado por Codex. No se midieron cambios de posiciones, tráfico ni recomendaciones de asistentes.

## 2026-10-18 — Codex — índice y enlaces a secciones de servicios

- Evidencia: gestión de redes respondía HTTP 200 con 14 H2 y un único enlace interno de fragmento al formulario. Los apartados del servicio no tenían destinos propios para consulta directa.
- Cambio: índice accesible en las siete páginas de servicios existentes, generado desde sus títulos reales; identificadores estables derivados de cada título y margen de desplazamiento para el encabezado fijo. Se mantiene el acceso al formulario.
- Archivos: `app/servicios/[slug]/page.tsx`, `components/seo/PublicContent.tsx`.
- Motivo: facilitar la consulta de alcance, proceso y cobertura, y permitir enlaces directos a esos apartados. No se reescribe contenido, no se añaden servicios ni se alteran canonical, schema o condiciones comerciales.
- Implementación sin JavaScript adicional de navegación: enlaces HTML de fragmento y secciones del servidor. El componente compartido admite un id opcional; sus otros usos conservan su contenido.
- Validación: lint, typecheck y build completo correctos (advertencias previas ajenas al cambio). HTML de siete servicios comprobado: 57 enlaces a apartados, cada uno con un destino único; un H1 y el destino del formulario conservados en cada página. Publicación pendiente de verificar tras integrar el commit.

### Verificación de publicación del índice de servicios

- Commit de implementación: `f71596bd2151411533233df7e4a10a3e09f37b5f`.
- Vercel: `dpl_aRm1uV1qkS5NQsiv9SpwZEdqBm6T`, producción READY, SHA esperado y alias quepia.com.
- Siete servicios: HTTP 200, índice accesible publicado y 57 enlaces con destino único en conjunto (nueve en redes y ocho en cada otro servicio). Canonical e index/follow conservados.
- Resultado: publicado y verificado por Codex. No se midieron cambios de posiciones, tráfico ni recomendaciones de asistentes.

## 2026-10-19 — Codex — respuesta 404 de fichas inexistentes

- Evidencia en producción: `/trabajos/caso-inexistente-seo` devolvía HTTP 200; las rutas inexistentes equivalentes de servicios y rubros devolvían 404.
- Causa: el loading de `/trabajos` era una frontera de streaming compartida con las fichas `[slug]`, por lo que podía enviarse la respuesta 200 antes de que `notFound()` resolviera un caso inexistente.
- Cambio: conservar el mismo skeleton con Suspense explícito solo en el listado; renombrar el loading de ruta a componente ordinario. Las fichas dejan de heredar esa frontera. No se fija dynamicParams=false: se mantiene la posibilidad de publicar trabajos nuevos desde los datos del portfolio.
- Archivos: `app/trabajos/page.tsx`, `app/trabajos/loading.tsx` → `app/trabajos/works-loading.tsx` (skeleton sin cambios).
- Motivo: responder con un estado HTTP fiel cuando no existe una ficha, conservando URLs, diseño y carga progresiva del listado.
- Validación: ESLint de los archivos afectados, typecheck y build de producción correctos. Servidor de producción local: dos fichas inexistentes devuelven 404 tanto para navegador como Googlebot; listado y caso Hotel Bahía Norte devuelven 200 con canonical correcto; servicio inexistente conserva 404. Dominio quepia.com verificado en el proyecto autorizado y HEAD remoto sin cambios concurrentes.
- Publicación verificada: commit `171e4284479f4e769fc44fd1fc00c34a5969fa85`, despliegue `dpl_A53xsjXzxbq86SaypUp1NQrRnf3j` READY, mismo SHA y alias quepia.com. En producción, `/trabajos/caso-inexistente-seo` y `/trabajos/caso-inexistente-20261019-publicacion` responden 404 con noindex; `/trabajos` y la ficha Hotel Bahía Norte responden 200 con canonical propio y sin noindex. Sin regresiones observadas en estas comprobaciones.

## 2026-10-19 — Grokbot — FAQ community manager y publicidad paga en redes (SEO-29c / IA-05)

- Autor: Grokbot. Fecha: 2026-10-19 (hora de Córdoba, ART).
- Alcance: `/servicios/gestion-de-redes-sociales`, array `faq` de la entrada `gestion-de-redes-sociales` en `lib/seo/services.ts` (FAQ visibles + FAQPage JSON-LD).
- Evidencia / motivo: el backlog priorizaba SEO-29c (+ parte de IA-05). En main `8dcac81` ya había 10 FAQs; faltaba la pregunta natural de community manager local; la de Meta Ads/Google Ads no coincidía con "¿Se encargan de la publicidad paga?"; la de mensajes/comentarios no arrancaba con un no directo. Ningún commit reciente de Codex tocó estas FAQs de redes (últimos: portfolio 404 `171e428` / `8dcac81`).
- Cambio:
  - Se agregó FAQ "¿Trabajan como community manager para negocios de Villa Carlos Paz y Córdoba?" (sí directo; planificación, diseño, redacción y publicación; base Carlos Paz, Punilla y Córdoba; comentarios/mensajes no incluidos por defecto, opcional con automatizaciones; sin promesas ni cifras).
  - Se reemplazó "¿Quepia gestiona Meta Ads o Google Ads?" por "¿Se encargan de la publicidad paga?" (no directo; creativos sí, gestión de pauta Meta/Google/inversión/optimización no incluida; estrategia de marca y contenido orgánico).
  - Se reforzó "¿El servicio incluye responder mensajes y comentarios?" para que la primera oración diga que no está incluido por defecto / es opcional con automatizaciones (IA-05). Se conservan el resto de FAQs de Codex.
- Archivo: `lib/seo/services.ts` (solo entrada redes / faq).
- Validación: eslint del archivo, `pnpm typecheck` y `pnpm build` con Node 22 y NODE_USE_ENV_PROXY=1, contra un mock vacío de Supabase en 127.0.0.1 (sin credenciales).
- Publicación: verificada (ver abajo).

### Verificación de publicación (Grokbot)

- Commit: `5add058c9300dc028fd846273cb557b5cfcf278f`.
- Vercel: `dpl_FhWg5YFa7qSWSYJRAvYi3iz25eWy`, producción READY el 19/10 ~10:46 ART, SHA esperado y alias quepia.com; statuses "Vercel – quepia-web" y "Vercel – quepia-mcp" success.
- 19/10, ~10:46 ART: `/servicios/gestion-de-redes-sociales` HTTP 200 (con y sin cache-buster) con las FAQ "¿Trabajan como community manager para negocios de Villa Carlos Paz y Córdoba?" y "¿Se encargan de la publicidad paga?", sin "¿Quepia gestiona Meta Ads o Google Ads?", y FAQPage JSON-LD coherente con las 11 preguntas visibles. Home y `/servicios/produccion-audiovisual` 200; `/servicios/xyz-no-existe` 404. Revalidado el 20/10 a las 10:23 ART: 200 y mismas FAQ presentes.
- Resultado: publicado y vigente; sin revert. Esta verificación se registra en el commit de horario de atención del 20/10 para respetar el push único del 19/10.


## 2026-10-19 — Codex — conexión de cobertura local con rubros y casos

- Evidencia: `/villa-carlos-paz` y `/cordoba` responden 200 pero no contienen enlaces a `/rubros/*`. Los tres rubros publicados ya explican alcances concretos y muestran casos verificables.
- Cambio: sección contextual «Contenido según tu rubro» en esas dos páginas locales, con enlaces a turismo y hotelería, inmobiliarias y gastronomía y una referencia al caso que puede consultarse en cada destino. El contenido orgánico para redes encabeza la sección.
- Fuente: páginas de rubros y casos ya publicados (Hotel Bahía Norte, Inmobiliaria Noe García Roñoni y Mike Donas). No se atribuyen ciudades a esos casos ni resultados, entregables adicionales o nuevas sucursales.
- Archivo: `components/seo/LocationPage.tsx`; registro en `docs/seo/change-log.md`.
- Motivo: conectar consultas de cobertura con información para contratar según el negocio y facilitar la navegación y el rastreo de contenido existente. No se crean páginas ni se amplían servicios.
- Validación: lint del componente, typecheck y build de producción correctos (advertencias previas ajenas al cambio). Servidor de producción local: ambas páginas 200, tres enlaces de rubro en HTML por página, un H1, JSON-LD parseable, canonical propio y sin noindex. Valle de Punilla conserva su contenido y metadata. Los tres destinos públicos responden 200 con canonical propio y los casos indicados.
- Publicación verificada: commit `56c0c1184e1d13c2eea4a2431d7c00cba1b2f573`; Vercel `dpl_8Q9TGYG9VkBXVkaKvjFZx8KYmLND` READY con el mismo SHA y alias quepia.com. El push no generó un despliegue visible; se inició desde ese commit mediante la conexión Git de Vercel, sin cambiar configuración.
- Comprobación pública: Villa Carlos Paz y Córdoba devuelven 200 con la nueva sección y tres enlaces de rubro en HTML cada una; un H1, canonical propio y sin noindex. Valle de Punilla y gestión de redes conservan 200, H1 y canonical correcto. Sin regresiones observadas en esas comprobaciones. No se midieron cambios de ranking, tráfico o recomendaciones de IA.


## 2026-10-20 — Codex — metadata de planes y presupuestos

- Problema comprobado: `/precios` responde 200 pero publica «Precios | Quepia - Consultora Creativa | Quepia» en title, al repetir la marca del título local y la plantilla del layout. Las descripciones de búsqueda, Open Graph, Twitter y WebPage eran diferentes y no explicaban la cotización según alcance.
- Cambio: título de página sin marca local duplicada; «Planes y presupuestos para tu marca» con una sola marca añadida por la plantilla. Títulos sociales y nombre WebPage coherentes. Descripción compartida que menciona los tres planes existentes y la cotización por entregables, revisiones y producción, según la FAQ visible.
- Archivos: `app/precios/page.tsx` y `docs/seo/change-log.md`.
- Razón: describir con claridad qué puede consultarse en la página y eliminar la repetición comprobada; sin alterar planes, condiciones, precios, diseño, formulario ni URL.
- Comprobaciones: instalación con lockfile congelado, lint, typecheck y build de producción correctos (advertencias previas ajenas al cambio). HTML del servidor de producción local: 200; title y títulos sociales «Planes y presupuestos para tu marca | Quepia» con una sola marca; descripciones coincidentes y WebPage coherente; canonical propio, un H1, indexabilidad y cuatro FAQ conservados.
- Publicación verificada: implementación `78b6f03699969c366f892119f1a1b2161cb5b423`, despliegue `dpl_8AaVxz4hzKBrjsKUFWqYUUsH2BTt` READY con el mismo SHA y alias quepia.com. `/precios` responde 200 con título de una sola marca, títulos sociales y las tres descripciones esperadas, canonical propio, un H1 y sin noindex. Gestión de redes conserva 200, título, canonical e indexabilidad. Sin regresiones observadas en estas comprobaciones. No se midieron posiciones ni recomendaciones de IA.


## 2026-10-20 — Grokbot — horario de atención en el schema de la organización (IA-02)

- Autor: Grokbot. Fecha: 2026-10-20 (hora de Córdoba, ART).
- Alcance: JSON-LD `LocalBusiness`/`ProfessionalService` (`@id` `https://quepia.com/#organization`) del layout, presente en todas las páginas públicas.
- Evidencia / motivo: el schema de la organización no tenía `openingHoursSpecification` (pendiente anotado en la entrada de IA-02 del 15/10). Quepia confirmó el 16/10 el horario lunes a viernes de 9:00 a 18:00, el mismo que se ve en `/contacto` (comprobado en producción el 20/10 a las 10:21 ART: «Lunes a Viernes, 9:00 - 18:00»). Ningún commit reciente de Codex tocó este bloque (`78b6f03` / `8c5c9fe` son de `/precios`).
- Cambio: `openingHoursSpecification` con un `OpeningHoursSpecification` de lunes a viernes, `opens` 09:00 y `closes` 18:00. No se tocan textos visibles, `contactPoint`, dirección ni datos del panel.
- Archivo: `app/layout.tsx`.
- Validación: eslint del archivo (solo la advertencia previa de fuentes), `pnpm typecheck` y `pnpm build` correctos con Node 22 y NODE_USE_ENV_PROXY=1, contra un mock vacío de Supabase en 127.0.0.1 (sin credenciales). HTML generado de `/` y `/contacto` con el JSON-LD parseable y el horario nuevo.
- Publicación: verificada (ver abajo).

### Verificación de publicación (Grokbot)

- Commit: `b4afddfecc259d92244dd95c3c6bd842721138de`.
- Vercel: `dpl_5SVFQBF1AVsPcceJH1EBMvxGNp3x`, statuses "Vercel – quepia-web" y "Vercel – quepia-mcp" success (20/10 ~10:27 ART).
- 20/10, 10:27 ART: `/`, `/contacto`, `/sobre-nosotros`, `/servicios/gestion-de-redes-sociales`, `/precios` y `/villa-carlos-paz` HTTP 200 con `openingHoursSpecification` lunes a viernes 09:00 a 18:00 y sin rastros del número anterior; `/servicios/xyz-no-existe` 404. Revalidado el 21/10 a las 10:24 ART: `/` y `/contacto` 200 (con cache-buster) con el horario en el JSON-LD.
- Resultado: publicado y vigente; sin revert. Esta verificación se registra en el commit de SEO-30 del 21/10 para respetar el push único del 20/10.


## 2026-10-20 — Codex — GEO: fuentes citables de trabajos recientes

- Evidencia: el commit b4f362c publica siete muestras en inicio y `/trabajos`. Las tarjetas no tenían destinos individuales y llms.txt no las indexaba; turismo no enlazaba las nuevas muestras de Camping La Ribera y Nueva Generación.
- Cambio: ids estables y margen para encabezado fijo en las siete tarjetas; enlaces contextuales desde turismo a las dos muestras pertinentes; índice complementario de las siete muestras en llms.txt con URLs públicas de portfolio y fragmentos.
- Fuentes: textos y muestras de `RecentWorkSection` ya publicados. Se conserva el alcance exacto (diseño, reels o cobertura según cada tarjeta), sin afirmar gestión integral de redes, resultados, ubicaciones adicionales ni páginas independientes.
- Archivos: `components/works/RecentWorkSection.tsx`, `app/rubros/[slug]/page.tsx`, `public/llms.txt`, `docs/seo/change-log.md`.
- Razón SEO/GEO: hacer accesibles referencias propias concretas desde el contenido temático y facilitar consulta y citas con enlaces a su descripción visible. llms.txt es complementario; no garantiza descubrimiento, citas ni posiciones.
- Validaciones: lint de ambos TSX, typecheck y build completos correctos (advertencias previas). Servidor de producción local: siete destinos únicos presentes en inicio y portfolio, siete enlaces de llms.txt resueltos a esos ids, dos enlaces contextuales correctos en turismo; inmobiliarias no recibe la sección. HTTP 200, un H1 e indexabilidad conservados; canonical propio de los rubros comprobado. Revisión React: componentes de servidor, sin hooks ni dependencias nuevas; preload none de videos conservado.
- Publicación verificada: commit `c4d1db0822ceb188f038fa5582b61d30e8c4c5f2`, Vercel `dpl_A3HNrPvn4DTWC5pEQJ6rjZzwkuiz` READY con mismo SHA y alias quepia.com. Inicio, portfolio, turismo y llms.txt responden 200. Los siete enlaces de llms.txt tienen un destino único en el HTML público del portfolio; turismo contiene los dos enlaces esperados; las páginas HTML conservan canonical propio y no tienen noindex. No se observaron regresiones en estas comprobaciones. Oportunidad razonada GEO implementada; sin medición de citas, tráfico o posiciones.


## 2026-10-21 — Grokbot — «agencia de comunicación» en Villa Carlos Paz y home (SEO-30)

- Autor: Grokbot. Fecha: 2026-10-21 (hora de Córdoba, ART).
- Alcance: `/villa-carlos-paz` (title, description, og/twitter, párrafo de introducción, Service JSON-LD y primer H2) y meta description de la home. H1 de `/villa-carlos-paz` y title de la home sin cambios.
- Evidencia / motivo: propuesta SEO-30 del backlog (16/10), aprobada por la usuaria vía QUEP.IA el 20/10 con estos textos. La búsqueda «agencia de comunicación carlos paz» no mostraba a Quepia y el término no figuraba en ningún title, description, H1/H2 ni texto visible del sitio. Ningún commit reciente de Codex lo resolvió (últimos: `c4d1db0` / `e06cede`, muestras recientes y llms.txt). Se usa «agencia de comunicación» solo para describir la gestión de redes, contenido y estrategia de marca; no se atribuyen prensa, relaciones públicas ni pauta.
- Cambio:
  - Title de `/villa-carlos-paz`: «Consultora creativa y agencia de comunicación en Villa Carlos Paz | Quepia» (el template agrega la marca; el H1 conserva «Consultora creativa en Villa Carlos Paz, Córdoba, Argentina»).
  - Description de `/villa-carlos-paz` (también og/twitter): «Quepia - Consultora Creativa: gestión de redes sociales, community manager, branding y video para marcas de Villa Carlos Paz. Una agencia de comunicación con base en la ciudad.»
  - Introducción de `/villa-carlos-paz` (y `description` del Service JSON-LD): arranca con «Quepia es una consultora creativa con base en Villa Carlos Paz, Córdoba. Trabajamos como agencia de comunicación para marcas locales: gestión de redes sociales, contenido y estrategia de marca.»; se conserva el resto (branding, diseño, foto, video, packaging, coordinación a distancia).
  - H2 «Nuestra base de trabajo» → «Gestión de redes y community manager en Villa Carlos Paz», con el texto ajustado al alcance confirmado (planificación, diseño, redacción y publicación; comentarios y mensajes no incluidos por defecto, opcional con automatizaciones).
  - Meta description de la home: «Gestión de redes sociales, branding y video para marcas de Córdoba. Quepia - Consultora Creativa, agencia de comunicación con base en Villa Carlos Paz.» (og/twitter de la home sin cambios).
- Archivos: `app/villa-carlos-paz/page.tsx`, `lib/seo/local-search.ts`, `lib/seo/landing-pages.ts`, `app/page.tsx`.
- Validación: Node 22.23.3, `pnpm install --frozen-lockfile`, eslint de los cuatro archivos sin advertencias, `pnpm typecheck` y `pnpm build` correctos con NODE_USE_ENV_PROXY=1, contra un mock vacío de Supabase en 127.0.0.1 (sin credenciales). HTML generado: title, description y og:title nuevos en `/villa-carlos-paz`, un H1 sin cambios, H2 renombrado; description nueva en la home.
- Publicación: verificada (ver abajo).

### Verificación de publicación (Grokbot)

- Commit: `ec3c08f`. Vercel: statuses "Vercel – quepia-web" y "Vercel – quepia-mcp" success.
- 22/10, 10:25 ART (con cache-buster): `/`, `/villa-carlos-paz` y `/contacto` HTTP 200; title de `/villa-carlos-paz` «Consultora creativa y agencia de comunicación en Villa Carlos Paz | Quepia» y la home con la description nueva («agencia de comunicación con base en Villa Carlos Paz»).
- Resultado: publicado y vigente; sin revert. Se registra en el commit de SEO-29f del 22/10.


## 2026-10-22 — Grokbot — enlace contextual a gestión de redes desde zonas y rubros (SEO-29f)

- Autor: Grokbot. Fecha: 2026-10-22 (hora de Córdoba, ART).
- Alcance: sección «Servicios disponibles» de `/villa-carlos-paz`, `/cordoba` y `/valle-de-punilla`, y sección «Servicios para tu marca» de las páginas `/rubros/*`.
- Evidencia / motivo: ítem SEO-29f del backlog. Gestión de redes sociales es el servicio principal, pero desde zonas y rubros solo se enlazaba con el nombre del servicio dentro de una lista de links iguales; no había un enlace contextual con texto ancla descriptivo («community manager»). Ningún commit reciente de Codex lo resolvió (últimos: `c4d1db0`, `e06cede`, `56c0c11`; este último agregó links a rubros, no al servicio).
- Cambio: un párrafo antes de la lista de servicios: «Nuestro servicio principal es la gestión de redes sociales y community manager: planificación, diseño, redacción y publicación de contenido orgánico…», con el enlace a `/servicios/gestion-de-redes-sociales`. Alcance alineado con lo confirmado (sin respuesta a comentarios/mensajes ni pauta). Lista de servicios, H1/H2, metadata y URLs sin cambios.
- Archivos: `components/seo/LocationPage.tsx`, `app/rubros/[slug]/page.tsx`.
- Validación: Node 22, `pnpm install --frozen-lockfile`, eslint de ambos archivos sin advertencias, `pnpm typecheck` y `pnpm build` correctos con NODE_USE_ENV_PROXY=1, contra un mock vacío de Supabase en 127.0.0.1 (sin credenciales). HTML generado: un enlace nuevo en `/villa-carlos-paz`, `/cordoba`, `/valle-de-punilla` y `/rubros/turismo-y-hoteleria`.
- Publicación: verificada (ver abajo).

### Verificación de publicación (Grokbot)

- Commit: `59283cc`. Vercel: statuses "Vercel – quepia-web" y "Vercel – quepia-mcp" success.
- 23/10, 10:25 ART (con cache-buster): `/villa-carlos-paz`, `/cordoba`, `/valle-de-punilla`, `/rubros/turismo-y-hoteleria`, `/rubros/gastronomia` y `/rubros/inmobiliarias` HTTP 200, un H1 cada una y el párrafo «Nuestro servicio principal es la gestión de redes sociales y community manager…» con enlace a `/servicios/gestion-de-redes-sociales`.
- Resultado: publicado y vigente; sin revert. Se registra en el commit de SEO-29d del 23/10.

## 2026-10-23 — Grokbot — sección «Contenido para redes» en gestión de redes (SEO-29d)

- Autor: Grokbot. Fecha: 2026-10-23 (hora de Córdoba, ART).
- Alcance: `/servicios/gestion-de-redes-sociales`, una sección nueva después de «Community manager en Villa Carlos Paz y Córdoba». Title, description, H1, FAQ, URLs y el resto de los servicios sin cambios.
- Evidencia / motivo: ítem SEO-29d del backlog. La página mencionaba reels solo dentro de «Qué incluye» y en una FAQ, sin una sección que respondiera la intención «contenido para redes» (reels, fotos, publicaciones e historias) con foco local. Ningún commit reciente de Codex lo resolvió (últimos: `b4f362c`, `c4d1db0`, `e06cede`).
- Cambio: H2 «Contenido para redes: reels, fotos y publicaciones» con un párrafo sobre qué muestra cada formato, la planificación de una jornada de producción para comercios y alojamientos de Villa Carlos Paz y el Valle de Punilla, y la coordinación de foto y video como producción aparte. Sin clientes, cifras ni promesas de resultados; sin pauta ni atención de comentarios.
- Archivo: `lib/seo/services.ts`.
- Validación: Node 22.23.3, `pnpm install --frozen-lockfile`, eslint del archivo sin advertencias, `pnpm typecheck` y `pnpm build` correctos con NODE_USE_ENV_PROXY=1, contra un mock vacío de Supabase en 127.0.0.1 (sin credenciales). HTML generado: un H1, la sección nueva y su enlace en el índice de apartados (`#detalle-contenido-para-redes-reels-fotos-y-publicaciones`).
- Publicación: verificada (ver abajo).

### Verificación de publicación (Grokbot)

- Commit: `922d208`. Vercel: statuses "Vercel – quepia-web" y "Vercel – quepia-mcp" success.
- 27/10, 10:27 ART (con cache-buster): `/servicios/gestion-de-redes-sociales` HTTP 200, un H1, la sección «Contenido para redes: reels, fotos y publicaciones» y su enlace en el índice de apartados.
- Resultado: publicado y vigente; sin revert. Se registra en el commit de SEO-29e del 27/10.

## 2026-10-27 — Grokbot — casos con categoría principal del servicio primero (SEO-29e)

- Autor: Grokbot. Fecha: 2026-10-27 (hora de Córdoba, ART).
- Alcance: bloque de trabajos destacados (3 tarjetas) y `subjectOf` del JSON-LD `Service` en `/servicios/[slug]`. Textos, metadata, H1/H2, URLs y filtro de casos sin cambios.
- Evidencia / motivo: ítem SEO-29e del backlog. En producción (27/10, 10:20 ART) `/servicios/gestion-de-redes-sociales` mostraba Inmobiliaria Noe García Roñoni, Logo e identidad CEL y Rohi Sommiers, cuya categoría principal es Branding, y dejaba afuera «Hotel Bahía Norte - Social Media», el único caso publicado cuya categoría principal es Redes Sociales (su página lista «Redes Sociales · Branding · …»). Los 3 destacados salían del orden general del portfolio, sin priorizar el servicio. Ningún commit reciente de Codex lo resolvió (main en `922d208`).
- Cambio: entre los casos que ya coinciden con la categoría del servicio, primero los que la tienen como categoría principal y después el resto, con orden estable dentro de cada grupo. En redes, el caso del Hotel Bahía Norte pasa a la primera tarjeta y al `subjectOf`. En los demás servicios puede cambiar qué casos aparecen primero, siempre dentro de los que ya coincidían.
- Archivo: `app/servicios/[slug]/page.tsx`.
- Validación: Node 22.23.3, `pnpm install --frozen-lockfile`, eslint del archivo sin advertencias, `pnpm typecheck` y `pnpm build` correctos con NODE_USE_ENV_PROXY=1, contra un mock vacío de Supabase en 127.0.0.1 (sin credenciales).
- Publicación: verificada (ver abajo).

### Verificación de publicación (Grokbot)

- Commit: `4a420cd`. Vercel: statuses "Vercel – quepia-web" y "Vercel – quepia-mcp" success.
- 28/10, 10:29 ART (con cache-buster): `/servicios/gestion-de-redes-sociales` HTTP 200; «Hotel Bahía Norte - Social Media» aparece en las tarjetas destacadas y como primer `subjectOf` del JSON-LD `Service`.
- Resultado: publicado y vigente; sin revert. Se registra en el commit de SEO-30a del 28/10.

## 2026-10-28 — Grokbot — Villa Carlos Paz en title y description de audiovisual y dron (SEO-30a)

- Autor: Grokbot. Fecha: 2026-10-28 (hora de Córdoba, ART).
- Alcance: `title` (también H1 visible) y `description` (también bajada visible, meta description, OG/Twitter y `description` del schema `Service`) de `/servicios/produccion-audiovisual` y `/servicios/filmacion-con-dron-cordoba`. URLs, secciones, FAQ y el resto de los servicios sin cambios.
- Evidencia / motivo: ítem SEO-30a del backlog. Los titles eran «Producción audiovisual en Córdoba, Argentina» y «Filmación con dron en Córdoba, Argentina», sin Villa Carlos Paz, y las descriptions seguían la plantilla genérica («… para tu marca. Quepia, con base en Villa Carlos Paz, trabaja en toda la provincia…»). Video/audiovisual es el segundo servicio en prioridad. Ningún commit reciente de Codex tocó estos campos (main en `4a420cd`).
- Cambio: titles «Producción audiovisual en Carlos Paz y Córdoba» (55 caracteres con «| Quepia») y «Filmación con dron en Villa Carlos Paz y Córdoba» (57). Descriptions propias de 150 y 141 caracteres que resumen formatos (reels, spots, videos institucionales; tomas aéreas para turismo, propiedades y eventos) con lo que ya dice la página (de la idea a la edición; evaluación previa del lugar). Sin clientes, cifras, permisos ni promesas nuevas.
- Archivo: `lib/seo/services.ts`.
- Validación: Node 22.23.3, `pnpm install --frozen-lockfile`, eslint del archivo sin advertencias, `pnpm typecheck` y `pnpm build` correctos con NODE_USE_ENV_PROXY=1, contra un mock vacío de Supabase en 127.0.0.1 (sin credenciales). HTML generado de ambas páginas: title, meta description y un H1 con los textos nuevos.
- Publicación: verificada (ver abajo).

### Verificación de publicación (Grokbot)

- Commit: `3ef2533`. Vercel: statuses "Vercel – quepia-web" y "Vercel – quepia-mcp" success.
- 29/10, 10:25 ART (con cache-buster): `/servicios/produccion-audiovisual` y `/servicios/filmacion-con-dron-cordoba` HTTP 200, un H1 cada una, con los titles, H1 y meta descriptions nuevos.
- Resultado: publicado y vigente; sin revert. Se registra en el commit de SEO-31 del 29/10.

## 2026-10-29 — Grokbot — Villa Carlos Paz y Córdoba en title y description de diseño gráfico (SEO-31)

- Autor: Grokbot. Fecha: 2026-10-29 (hora de Córdoba, ART).
- Alcance: `title` (también H1 visible) y `description` (también bajada visible, meta description, OG/Twitter y `description` del schema `Service`) de `/servicios/diseno-grafico`. URL, secciones, FAQ y el resto de los servicios sin cambios.
- Evidencia / motivo: ítem SEO-31 del backlog. El title era «Diseño gráfico en Villa Carlos Paz, Córdoba, Argentina» (63 caracteres con «| Quepia», con riesgo de corte) y la description seguía la plantilla genérica («Diseño gráfico para tu marca. Quepia, con base en Villa Carlos Paz…»). Diseño gráfico es el tercer servicio en prioridad. Ningún commit reciente de Codex tocó estos campos (main en `1091a50`, commit ajeno al SEO).
- Cambio: title «Diseño gráfico en Villa Carlos Paz y Córdoba» (53 caracteres con «| Quepia»). Description propia de 148 caracteres que resume las piezas que la página ya ofrece (publicaciones para redes, folletos, catálogos, presentaciones y cartelería; digitales e impresas). Sin clientes, cifras, precios ni promesas nuevas.
- Archivo: `lib/seo/services.ts`.
- Validación: Node 22, `pnpm install --frozen-lockfile`, eslint del archivo sin advertencias, `pnpm typecheck` y `pnpm build` correctos con NODE_USE_ENV_PROXY=1, contra un mock vacío de Supabase en 127.0.0.1 (sin credenciales). HTML generado: title, meta description y un H1 con los textos nuevos.
- Publicación: verificada (ver abajo).

### Verificación de publicación (Grokbot)

- Commit: `a3ca8ea`. Vercel: statuses "Vercel – quepia-web" y "Vercel – quepia-mcp" success.
- 30/10, 10:25 ART (con cache-buster): `/servicios/diseno-grafico` HTTP 200, un H1, con el title «Diseño gráfico en Villa Carlos Paz y Córdoba | Quepia» y la meta description nueva.
- Resultado: publicado y vigente; sin revert. Se registra en el commit de SEO-32a del 30/10.

## 2026-10-30 — Grokbot — Villa Carlos Paz en title y description de branding (SEO-32a)

- Autor: Grokbot. Fecha: 2026-10-30 (hora de Córdoba, ART).
- Alcance: `title` (también H1 visible) y `description` (también bajada visible, meta description, OG/Twitter y `description` del schema `Service`) de `/servicios/branding-e-identidad`. URL, secciones, FAQ y el resto de los servicios sin cambios.
- Evidencia / motivo: ítem SEO-32a del backlog. El title era «Branding e identidad visual en Córdoba», sin Villa Carlos Paz, y la description seguía la plantilla genérica («Branding e identidad visual para tu marca. Quepia, con base en Villa Carlos Paz…»). Branding es el cuarto servicio en prioridad. Ningún commit reciente de Codex tocó estos campos (main en `25a8665`, commit de videos ajeno al SEO).
- Cambio: title «Branding e identidad visual en Carlos Paz y Córdoba» (60 caracteres con «| Quepia»). Description propia de 149 caracteres que resume lo que la página ya ofrece (logotipo, paleta, tipografías y guía de uso; marcas nuevas y existentes). Sin clientes, cifras, precios ni promesas nuevas.
- Archivo: `lib/seo/services.ts`.
- Validación: Node 22.23.3, `pnpm install --frozen-lockfile`, eslint del archivo sin advertencias, `pnpm typecheck` y `pnpm build` correctos con NODE_USE_ENV_PROXY=1, contra un mock vacío de Supabase en 127.0.0.1 (sin credenciales). HTML generado: title, meta description y un H1 con los textos nuevos.
- Publicación: verificada (ver abajo).

### Verificación de publicación (Grokbot)

- Commit: `328b56c`. Vercel: statuses "Vercel – quepia-web" y "Vercel – quepia-mcp" success.
- 02/11, 10:30 ART (con cache-buster): `/servicios/branding-e-identidad` HTTP 200, con el title «Branding e identidad visual en Carlos Paz y Córdoba | Quepia» y la meta description nueva.
- Resultado: publicado y vigente; sin revert. Se registra en el commit de SEO-32b del 02/11.

## 2026-11-02 — Grokbot — sección «Diseño de logo en Villa Carlos Paz y Córdoba» en branding (SEO-32b)

- Autor: Grokbot. Fecha: 2026-11-02 (hora de Córdoba, ART).
- Alcance: nueva sección (H2 + párrafo, con su enlace en el índice de apartados) en `/servicios/branding-e-identidad`, después de «Qué incluye una identidad». Title, description, FAQ, URL y el resto de los servicios sin cambios.
- Evidencia / motivo: ítem SEO-32b del backlog. Hay casos de logo publicados en el portfolio, pero ninguna página trabajaba la intención de búsqueda «diseño de logo» con foco local (Villa Carlos Paz, Punilla, Córdoba). Los commits nuevos de main (`32595f2`, `aea00e5`, de la usuaria sobre acceso MCP/analytics) son ajenos al SEO; ningún commit de Codex resolvió esto.
- Cambio: texto propio que explica cómo se trabaja un logo dentro de la identidad (variantes, paleta, tipografías, prueba en los tamaños y fondos de uso, ajustar antes de reemplazar), coherente con lo que la página ya dice. Sin nombrar clientes, sin cifras, precios ni promesas nuevas.
- Archivo: `lib/seo/services.ts`.
- Validación: Node 22.23.3, `pnpm install --frozen-lockfile`, eslint del archivo sin advertencias, `pnpm typecheck` y `pnpm build` correctos con NODE_USE_ENV_PROXY=1, contra un mock vacío de Supabase en 127.0.0.1 (sin credenciales). HTML generado: la sección nueva presente y un solo H1.
- Publicación: verificada (ver abajo).

### Verificación de publicación (Grokbot)

- Commit: `eccaf8a`. Vercel: statuses "Vercel – quepia-web" y "Vercel – quepia-mcp" success.
- 03/11, 10:30 ART (con cache-buster): `/servicios/branding-e-identidad` HTTP 200, con el H2 «Diseño de logo en Villa Carlos Paz y Córdoba».
- Resultado: publicado y vigente; sin revert. Se registra en el commit de SEO-08a del 03/11.

## 2026-11-03 — Grokbot — title y description locales en /contacto (SEO-08a)

- Autor: Grokbot. Fecha: 2026-11-03 (hora de Córdoba, ART).
- Alcance: `title`, meta description, og:title y twitter:title de `/contacto`. Textos visibles, formulario, JSON-LD y URL sin cambios.
- Evidencia / motivo: ítem SEO-08 del backlog. En vivo el title era «Contacto | Quepia» (17 caracteres, sin localidad) y la description hablaba de «marketing», sin mencionar redes sociales, el servicio principal. Antes se revisó SEO-05/SEO-09 de `/valle-de-punilla`: ya resuelto por Codex (`9517a13`), no se tocó.
- Cambio: title «Contacto en Villa Carlos Paz, Córdoba» (+ «| Quepia» del template; también en og/twitter). Description de 130 caracteres con redes sociales, producción audiovisual, diseño gráfico y branding. Sin cifras, precios ni promesas nuevas.
- Archivo: `app/contacto/page.tsx`.
- Validación: Node 22, `pnpm install --frozen-lockfile`, eslint del archivo sin advertencias, `pnpm typecheck` y `pnpm build` correctos con NODE_USE_ENV_PROXY=1 contra un mock vacío de Supabase en 127.0.0.1. HTML generado con el title nuevo.
- Publicación: verificada (ver abajo).

### Verificación de publicación (Grokbot)

- Commit: `4c8958a`. Vercel: statuses "Vercel – quepia-web" y "Vercel – quepia-mcp" success.
- 04/11, 10:25 ART (con cache-buster): `/contacto` HTTP 200, con el title «Contacto en Villa Carlos Paz, Córdoba | Quepia».
- Resultado: publicado y vigente; sin revert. Se registra en el commit de SEO-08b del 04/11.

## 2026-11-04 — Grokbot — title y description locales en /sobre-nosotros (SEO-08b)

- Autor: Grokbot. Fecha: 2026-11-04 (hora de Córdoba, ART).
- Alcance: `title`, meta description y twitter:title de `/sobre-nosotros`. Textos visibles, equipo, OG, JSON-LD y URL sin cambios.
- Evidencia / motivo: ítem SEO-08 del backlog. El title era «Sobre Nosotros | Quepia», genérico y sin localidad; la description no mencionaba ningún servicio. Ningún commit reciente de Codex tocó esta página.
- Cambio: title «Quiénes somos: consultora creativa en Carlos Paz» (+ «| Quepia»; igual en twitter:title). Description de 153 caracteres con Villa Carlos Paz, Córdoba y los servicios principales (redes, audiovisual, diseño gráfico, branding). Sin cifras, clientes ni promesas nuevas.
- Archivo: `app/sobre-nosotros/page.tsx`.
- Validación: Node 22, eslint del archivo sin advertencias, `pnpm typecheck` y `pnpm build` correctos con NODE_USE_ENV_PROXY=1 contra un mock vacío de Supabase en 127.0.0.1. HTML generado con el title nuevo.
- Publicación: verificada (ver abajo).

### Verificación de publicación (Grokbot)

- Commit: `4c5fa35`. Vercel: statuses "Vercel – quepia-web" y "Vercel – quepia-mcp" success.
- 05/11, 10:20 ART (con cache-buster): `/sobre-nosotros` HTTP 200, con el title «Quiénes somos: consultora creativa en Carlos Paz | Quepia».
- Resultado: publicado y vigente; sin revert. Se registra en el commit de SEO-08c del 05/11.

## 2026-11-05 — Grokbot — title y description locales en /trabajos (SEO-08c)

- Autor: Grokbot. Fecha: 2026-11-05 (hora de Córdoba, ART).
- Alcance: `title`, meta description y twitter:title de `/trabajos`. OG, JSON-LD, listado de casos y URL sin cambios.
- Evidencia / motivo: último pendiente de SEO-08. El title era «Portfolio de Proyectos | Quepia», genérico, sin localidad ni el servicio principal; la description no mencionaba redes sociales. Ningún commit reciente de Codex tocó esta página.
- Cambio: title «Portfolio de redes, video y diseño en Córdoba» (+ «| Quepia»; igual en twitter:title). Description de 135 caracteres con gestión de redes, video, diseño gráfico, branding, dron, Villa Carlos Paz y Córdoba. Sin cifras, clientes ni promesas nuevas.
- Archivo: `app/trabajos/page.tsx`.
- Validación: Node 22, eslint del archivo sin errores (solo la advertencia previa de fuentes en `<head>`, ajena a este cambio), `pnpm typecheck` y `pnpm build` correctos con NODE_USE_ENV_PROXY=1 contra un mock vacío de Supabase en 127.0.0.1. HTML generado de la home con `<html lang="es-AR">`.
- Publicación: verificada (ver abajo).

### Verificación de publicación (Grokbot)

- Commit: `e6d127c`. Statuses GitHub "Vercel – quepia-web" / deploy de producción posteriores en main.
- 06/11/2026, ~10:24 ART (con cache-buster): `/trabajos` HTTP 200; title «Portfolio de redes, video y diseño en Córdoba | Quepia» (54 caracteres); description «Casos de gestión de redes sociales, video, diseño gráfico, branding y dron de Quepia, consultora creativa de Villa Carlos Paz, Córdoba.»
- Resultado: publicado y vigente; sin revert. Se registra en el commit de SEO-04 del 06/11.

## 2026-11-06 — Grokbot — titles de casos con una sola categoría (SEO-04)

- Autor: Grokbot. Fecha: 2026-11-06 (hora de Córdoba, ART).
- Alcance: `title` de `/trabajos/[slug]`. OG/Twitter de Codex sin cambios (`socialTitle` = «{titulo} | Quepia»). Description, cuerpo, JSON-LD y listado de categorías en "Servicios realizados" sin cambios.
- Evidencia / motivo: 12 de 16 casos superaban ~60 caracteres porque el title listaba todas las categorías. En vivo (06/11): «Rohi Sommiers | Caso de Branding, Diseño Gráfico, Redes Sociales, Cartelería, Marketing | Quepia» (96); «Inmobiliaria Noe García Roñoni | Caso de Branding, Diseño Gráfico, Fotografía, Video, Redes Sociales, Cartelería | Quepia» (121); «Hotel Bahía Norte - Social Media | Caso de Redes Sociales, Branding, Diseño Gráfico, Marketing, Fotografía | Quepia» (115).
- Cambio: usar solo la primera categoría vía `getProjectCategoryLabels` + `publicServiceTitle` (si el label público es «Marketing», se muestra «Estrategia de marca»; helper ya existente en `lib/seo/public-services.ts`). Formato `` `${titulo} | Caso de ${primera}` ``; si supera 60 caracteres (sin el «| Quepia» del template), queda solo `project.titulo`. Fallback de categoría: «diseño».
- Archivo: `app/trabajos/[slug]/page.tsx`.
- Validación: Node 22, eslint del archivo, `pnpm typecheck` y `pnpm build` correctos con NODE_USE_ENV_PROXY=1 contra un mock vacío de Supabase en 127.0.0.1 (sin credenciales reales).
- Publicación: verificada (ver abajo).

### Verificación de publicación (Grokbot)

- Commit: `a2a03ee`. Vercel: statuses "Vercel – quepia-web" y "Vercel – quepia-mcp" success.
- 09/11, 10:30 ART (con cache-buster): `/trabajos/rohi-sommiers-…` HTTP 200, con el title «Rohi Sommiers | Caso de Branding | Quepia».
- Resultado: publicado y vigente; sin revert. Se registra en el commit de SEO-30b del 09/11.

## 2026-11-09 — Grokbot — sección local «Videos y reels para negocios de Villa Carlos Paz y Punilla» en audiovisual (SEO-30b)

- Autor: Grokbot. Fecha: 2026-11-09 (hora de Córdoba, ART).
- Alcance: una sección nueva (H2 + párrafo) en `/servicios/produccion-audiovisual`, después de «Reels, spots y piezas institucionales». Title, description, FAQ, JSON-LD y URL sin cambios.
- Evidencia / motivo: ítem SEO-30b del backlog. La página no tenía ningún bloque que respondiera búsquedas locales como «video para redes en Villa Carlos Paz» o «reels para hoteles en Punilla»; Carlos Paz solo aparecía en title, description y la sección de cobertura. Ningún commit reciente de Codex tocó esta página.
- Cambio: H2 «Videos y reels para negocios de Villa Carlos Paz y Punilla» con un párrafo sobre reels, recorridos de alojamientos, gastronomía y presentación de locales, planificación según luz y temporada, y vínculo con la gestión de redes. Sin clientes, cifras, precios ni promesas nuevas.
- Archivo: `lib/seo/services.ts`.
- Validación: Node 22, `pnpm install --frozen-lockfile`, eslint del archivo sin advertencias, `pnpm typecheck` y `pnpm build` correctos con NODE_USE_ENV_PROXY=1 contra un mock vacío de Supabase en 127.0.0.1. HTML generado de `produccion-audiovisual` con el H2 nuevo.
- Publicación: verificada (ver abajo).

### Verificación de publicación (Grokbot)

- Commit: `87e1985`. Vercel: statuses "Vercel – quepia-web" y "Vercel – quepia-mcp" success.
- 10/11, 10:19 ART (con cache-buster): `/servicios/produccion-audiovisual` HTTP 200, con el H2 «Videos y reels para negocios de Villa Carlos Paz y Punilla».
- Resultado: publicado y vigente; sin revert. Se registra en el commit de SEO-07a del 10/11.

## 2026-11-10 — Grokbot — title y description locales en fotografía de producto e inmobiliaria (SEO-07a)

- Autor: Grokbot. Fecha: 2026-11-10 (hora de Córdoba, ART).
- Alcance: `title` (también H1, og:title y twitter:title) y `description` (también bajada visible y descripción del schema `Service`) de `/servicios/fotografia-de-producto`. Secciones, FAQ, JSON-LD restante y URL sin cambios.
- Evidencia / motivo: ítem SEO-07 del backlog. En vivo (10/11) la description era la plantilla genérica «Fotografía de producto e inmobiliaria para tu marca. Quepia, con base en Villa Carlos Paz, trabaja en toda la provincia de Córdoba, Argentina. Consultá alcance y presupuesto.» (174 caracteres, se corta en Google) y el title «Fotografía de producto e inmobiliaria en Córdoba, Argentina | Quepia» (68) no nombraba Carlos Paz. Los demás servicios, salvo packaging, ya tienen la versión local.
- Cambio: title «Fotografía de producto e inmobiliaria en Carlos Paz» (60 con «| Quepia»); description «Fotografía de producto e inmobiliaria en Villa Carlos Paz y Córdoba: imágenes para catálogo, redes y propiedades, planificadas según su uso.» (140). Sin clientes, cifras, precios ni promesas nuevas.
- Archivo: `lib/seo/services.ts`.
- Validación: Node 22.23.3, `pnpm install --frozen-lockfile`, eslint del archivo sin advertencias, `pnpm typecheck` y `pnpm build` correctos con NODE_USE_ENV_PROXY=1 contra un mock vacío de Supabase en 127.0.0.1. HTML generado con el title, la description y el H1 nuevos.
- Publicación: verificada (ver abajo).

### Verificación de publicación (Grokbot)

- Commit: `2322d1f`. Vercel: statuses "Vercel – quepia-web" y "Vercel – quepia-mcp" success.
- 11/11, 10:22 ART (con cache-buster): `/servicios/fotografia-de-producto` HTTP 200, con el title «Fotografía de producto e inmobiliaria en Carlos Paz | Quepia».
- Resultado: publicado y vigente; sin revert. Se registra en el commit de SEO-07b del 11/11.

## 2026-11-11 — Grokbot — title y description locales en packaging (SEO-07b)

- Autor: Grokbot. Fecha: 2026-11-11 (hora de Córdoba, ART).
- Alcance: `title` (también H1, og:title y twitter:title) y `description` (también bajada visible y descripción del schema `Service`) de `/servicios/packaging`. Secciones, FAQ, JSON-LD restante y URL sin cambios.
- Evidencia / motivo: último pendiente de SEO-07. En vivo (11/11) la description era la plantilla genérica «Diseño de packaging para tu marca. Quepia, con base en Villa Carlos Paz, trabaja en toda la provincia de Córdoba, Argentina. Consultá alcance y presupuesto.» (156 caracteres) y el title «Diseño de packaging en Córdoba, Argentina | Quepia» no nombraba Carlos Paz ni etiquetas. Ningún commit reciente de Codex tocó esta página.
- Cambio: title «Diseño de packaging y etiquetas en Carlos Paz» (54 con «| Quepia»); description «Diseño de packaging y etiquetas en Villa Carlos Paz y Córdoba: envases y líneas de productos con identidad de marca y archivos listos para imprimir.» (149). Se apoya en lo que ya dice la página (etiquetas, líneas de productos, archivos finales); sin clientes, cifras, precios ni promesas nuevas.
- Archivo: `lib/seo/services.ts`.
- Validación: Node 22, `pnpm install --frozen-lockfile`, eslint del archivo sin advertencias, `pnpm typecheck` y `pnpm build` correctos con NODE_USE_ENV_PROXY=1 contra un mock vacío de Supabase en 127.0.0.1. HTML generado de `packaging` con el title nuevo.
- Publicación: verificada (ver abajo).

### Verificación de publicación (Grokbot)

- Commit: `af06dcd`. Vercel: statuses "Vercel – quepia-web" y "Vercel – quepia-mcp" success.
- 12/11, 10:20 ART (con cache-buster): `/servicios/packaging` HTTP 200, con el title «Diseño de packaging y etiquetas en Carlos Paz | Quepia».
- Resultado: publicado y vigente; sin revert. Se registra en el commit de SEO-16 del 12/11.

## 2026-11-12 — Grokbot — H2 duplicado «Casos del rubro» en turismo y hotelería (SEO-16)

- Autor: Grokbot. Fecha: 2026-11-12 (hora de Córdoba, ART).
- Alcance: título de la última sección de contenido de `/rubros/turismo-y-hoteleria`. Texto de la sección, bloque fijo de casos, title, description, JSON-LD y URL sin cambios.
- Evidencia / motivo: ítem SEO-16 del backlog. En vivo (12/11) la página tenía dos H2 idénticos «Casos del rubro»: uno de la sección en `lib/seo/landing-pages.ts` y otro fijo en `app/rubros/[slug]/page.tsx`. Los otros rubros no repiten el H2. Ningún commit reciente de Codex tocó esta sección.
- Cambio: el H2 de la sección pasa a «Trabajos publicados de turismo y hotelería» (describe el párrafo que ya existía y suma el término del rubro); el bloque fijo «Casos del rubro» queda igual.
- Archivo: `lib/seo/landing-pages.ts`.
- Validación: Node 22.23.3, `pnpm install --frozen-lockfile`, eslint del archivo sin advertencias, `pnpm typecheck` y `pnpm build` correctos con NODE_USE_ENV_PROXY=1 contra un mock vacío de Supabase en 127.0.0.1. HTML generado de `turismo-y-hoteleria` con el H2 nuevo y un solo «Casos del rubro».
- Publicación: verificada (ver abajo).

### Verificación de publicación (Grokbot)

- Commit: `1b80476`. Vercel: statuses "Vercel – quepia-web" y "Vercel – quepia-mcp" success.
- 13/11, 10:20 ART (con cache-buster): `/rubros/turismo-y-hoteleria` HTTP 200, con el H2 «Trabajos publicados de turismo y hotelería» y un solo «Casos del rubro».
- Resultado: publicado y vigente; sin revert. Se registra en el commit del title de Valle de Punilla del 13/11 (SEO-05/09).

## 2026-11-13 — Grokbot — title más corto en Valle de Punilla (cierre de SEO-05/SEO-09 en zonas)

- Autor: Grokbot. Fecha: 2026-11-13 (hora de Córdoba, ART).
- Alcance: `title` de la entrada `valle-de-punilla` en `lib/seo/landing-pages.ts` (también H1, og:title y twitter:title de `/valle-de-punilla`). Description, secciones, FAQ, JSON-LD y URL sin cambios.
- Evidencia / motivo: revisión del resto de SEO-05/SEO-09 del backlog. En vivo (13/11) la description y og:locale de Punilla ya estaban resueltos (Codex, `9517a13`), pero el title era «Diseño y producción audiovisual en el Valle de Punilla, Córdoba, Argentina | Quepia» (83 caracteres): Google lo corta antes de nombrar la marca. Ningún commit reciente de Codex tocó este title.
- Cambio: title «Diseño, fotografía y video en el Valle de Punilla» (58 con «| Quepia»). Nombra los servicios que la página ya desarrolla (fotografía, video, diseño); sin clientes, cifras, precios ni promesas nuevas.
- Archivo: `lib/seo/landing-pages.ts`.
- Validación: Node 22, `pnpm install --frozen-lockfile`, eslint del archivo sin advertencias, `pnpm typecheck` y `pnpm build` correctos con NODE_USE_ENV_PROXY=1 contra un mock vacío de Supabase en 127.0.0.1. HTML generado de `valle-de-punilla` con el title y el H1 nuevos.
- Publicación: verificada (ver abajo).

### Verificación de publicación (Grokbot)

- Commit: `8611ed5`. Vercel: statuses "Vercel – quepia-web" y "Vercel – quepia-mcp" success.
- 17/11, 10:25 ART: `/valle-de-punilla` HTTP 200 con title «Diseño, fotografía y video en el Valle de Punilla | Quepia» y el H1 nuevo.
- Resultado: publicado y vigente; sin revert. Se registra en el commit de `lang="es-AR"` del 17/11 (SEO-19).

## 2026-11-17 — Grokbot — idioma del documento `lang="es-AR"` (SEO-19)

- Autor: Grokbot. Fecha: 2026-11-17 (hora de Córdoba, ART).
- Alcance: atributo `lang` del `<html>` en `app/layout.tsx` (todas las páginas públicas). Textos, metadata, JSON-LD y URLs sin cambios.
- Evidencia / motivo: ítem SEO-19 del backlog. En vivo (17/11) home, `/precios` y `/contacto` declaraban `<html lang="es">`, mientras `og:locale` ya es `es_AR` y el sitio está escrito en español rioplatense para Villa Carlos Paz y Córdoba. Declarar la variante regional alinea la señal de idioma para buscadores, lectores de pantalla y asistentes de IA. Ningún commit reciente de Codex tocó este atributo.
- Cambio: `<html lang="es">` → `<html lang="es-AR">`.
- Archivo: `app/layout.tsx`.
- Validación: Node 22, `pnpm install --frozen-lockfile`, eslint del archivo sin errores (solo la advertencia previa de fuentes en `<head>`, ajena a este cambio), `pnpm typecheck` y `pnpm build` correctos con NODE_USE_ENV_PROXY=1 contra un mock vacío de Supabase en 127.0.0.1. HTML generado de la home con `<html lang="es-AR">`.
- Publicación: verificada (ver abajo).

### Verificación de publicación (Grokbot)

- Commit: `3df444a`. Vercel: status "Vercel – quepia-web" success.
- 18/11, 10:22 ART (con cache-buster): home, `/precios`, `/contacto`, `/sobre-nosotros`, `/trabajos` y `/servicios` HTTP 200 con `<html lang="es-AR">`.
- Resultado: publicado y vigente; sin revert. Se registra en el commit de og:title/twitter:title de `/servicios` y `/trabajos` del 18/11 (SEO-09).

## 2026-11-18 — Grokbot — og:title y twitter:title alineados en /servicios y /trabajos (SEO-09)

- Autor: Grokbot. Fecha: 2026-11-18 (hora de Córdoba, ART).
- Alcance: `openGraph.title` y `twitter.title` de `/servicios` y `openGraph.title` de `/trabajos`. Title, descriptions, JSON-LD, imágenes y URLs sin cambios.
- Evidencia / motivo: pendiente de SEO-09. En vivo (18/11) `/servicios` tenía title «Servicios creativos para empresas de Córdoba | Quepia», pero og:title «Servicios | Quepia - Diseño, Branding y Marketing» y twitter:title «Servicios de Diseño y Branding | Quepia»; `/trabajos` tenía og:title «Portfolio | Quepia - Branding, Video y Dron» distinto de su title local. Tres versiones distintas por página diluyen la señal al compartir el link (WhatsApp, Instagram, X) y en asistentes de IA, y «Marketing» quedaba ambiguo (para Quepia no es pauta). Los títulos locales los había definido Grokbot (SEO-08c); ningún commit reciente de Codex tocó estas claves.
- Cambio: og:title y twitter:title de `/servicios` → «Servicios creativos para empresas de Córdoba | Quepia»; og:title de `/trabajos` → «Portfolio de redes, video y diseño en Córdoba | Quepia» (igual que su title y twitter:title).
- Archivos: `app/servicios/page.tsx`, `app/trabajos/page.tsx`.
- Validación: Node 22.23.3, `pnpm install --frozen-lockfile`, eslint de ambos archivos sin advertencias, `pnpm typecheck` y `pnpm build` correctos con NODE_USE_ENV_PROXY=1 contra un mock vacío de Supabase en 127.0.0.1. HTML generado de `servicios` con og:title y twitter:title nuevos.
- Publicación: verificada (ver abajo).

### Verificación de publicación (Grokbot)

- Commit: `823f74a`. Vercel: "Vercel – quepia-web" y "Vercel – quepia-mcp" success (18/11, 10:26 ART).
- 19/11, 10:30 ART: `/servicios` HTTP 200 con og:title y twitter:title «Servicios creativos para empresas de Córdoba | Quepia»; `/trabajos` HTTP 200 con og:title y twitter:title «Portfolio de redes, video y diseño en Córdoba | Quepia».
- Resultado: publicado y vigente; sin revert. Se registra en el commit de og:locale de páginas estáticas del 19/11 (SEO-09).

## 2026-11-19 — Grokbot — og:type, og:locale y og:site_name en páginas estáticas (SEO-09)

- Autor: Grokbot. Fecha: 2026-11-19 (hora de Córdoba, ART).
- Alcance: bloque `openGraph` de `/precios`, `/contacto`, `/sobre-nosotros`, `/servicios`, `/trabajos` y `/privacidad`. Titles, descriptions, imágenes, JSON-LD y URLs sin cambios.
- Evidencia / motivo: último pendiente de SEO-09. En vivo (19/11) esas páginas definían su propio `openGraph` sin `type`, `locale` ni `siteName`; como Next reemplaza el objeto del layout en lugar de combinarlo, el HTML no tenía `og:type`, `og:locale` ni `og:site_name` (la home, servicios, rubros, zonas y casos sí los tienen). Mismo patrón que `79af4d9` (servicios) y `adefb7f` (Codex, casos).
- Cambio: `type: 'website'`, `locale: 'es_AR'` y `siteName: 'Quepia - Consultora Creativa'` en el `openGraph` de las 6 páginas.
- Archivos: `app/precios/page.tsx`, `app/contacto/page.tsx`, `app/sobre-nosotros/page.tsx`, `app/servicios/page.tsx`, `app/trabajos/page.tsx`, `app/privacidad/page.tsx`.
- Validación: Node 22.23.3, `pnpm install --frozen-lockfile`, eslint de los 6 archivos sin advertencias, `tsc --noEmit` y `pnpm build` correctos con NODE_USE_ENV_PROXY=1 contra un mock vacío de Supabase en 127.0.0.1. HTML generado de `precios` y `privacidad` con og:type website, og:locale es_AR y og:site_name.
- Publicación: verificada (ver abajo).

### Verificación de publicación (Grokbot)

- Commit: `c49245b`. Vercel: "Vercel – quepia-web" y "Vercel – quepia-mcp" success (19/11, 10:30 ART).
- 20/11, 10:30 ART (con cache-buster): `/precios`, `/contacto`, `/sobre-nosotros`, `/servicios`, `/trabajos` y `/privacidad` HTTP 200 con og:type `website`, og:locale `es_AR` y og:site_name «Quepia - Consultora Creativa».
- Resultado: publicado y vigente; sin revert. Se registra en el commit de FAQ de producción audiovisual del 20/11 (IA-06).

## 2026-11-20 — Grokbot — FAQ con respuesta directa en producción audiovisual (IA-06)

- Autor: Grokbot. Fecha: 2026-11-20 (hora de Córdoba, ART).
- Alcance: array `faq` de la entrada `produccion-audiovisual` en `lib/seo/services.ts` (FAQ visibles y FAQPage JSON-LD de `/servicios/produccion-audiovisual`). Title, description, secciones, URL y el resto de los servicios sin cambios.
- Evidencia / motivo: ítem IA-06 del backlog (respuestas directas en el resto de los servicios, empezando por audiovisual). La página solo tenía las 4 FAQ genéricas compartidas (presupuesto, contratar por separado, fuera de Carlos Paz, qué necesito), sin ninguna pregunta específica del servicio que un buscador o asistente de IA pueda citar. Ningún commit reciente de Codex tocó estas FAQ.
- Cambio: 3 FAQ nuevas al inicio, con la respuesta en la primera oración y basadas solo en lo que la página ya dice: «¿Qué tipos de video hacen?», «¿Hacen videos y reels para negocios de Villa Carlos Paz?» y «¿La producción incluye guion y edición?». Sin precios, plazos, clientes ni cifras. Se conservan las 4 FAQ existentes.
- Archivo: `lib/seo/services.ts`.
- Validación: Node 22.23.3, `pnpm install --frozen-lockfile`, eslint del archivo sin advertencias, `tsc --noEmit` y `pnpm build` correctos con NODE_USE_ENV_PROXY=1 contra un mock vacío de Supabase en 127.0.0.1. HTML generado de `produccion-audiovisual` con las 3 preguntas visibles y FAQPage con 7 preguntas.
- Publicación: verificada (ver abajo).

### Verificación de publicación (Grokbot)

- Commit: `0b3f251`. Vercel: "Vercel – quepia-web" y "Vercel – quepia-mcp" success.
- 23/11, 10:22 ART (con cache-buster): `/servicios/produccion-audiovisual` HTTP 200 con «¿Qué tipos de video hacen?», «¿Hacen videos y reels para negocios de Villa Carlos Paz?» y «¿La producción incluye guion y edición?» en el HTML.
- Resultado: publicado y vigente; sin revert. Se registra en el commit de FAQ de filmación con dron del 23/11 (IA-06).

## 2026-11-23 — Grokbot — FAQ con respuesta directa en filmación con dron (IA-06)

- Autor: Grokbot. Fecha: 2026-11-23 (hora de Córdoba, ART).
- Alcance: array `faq` de la entrada `filmacion-con-dron-cordoba` en `lib/seo/services.ts` (FAQ visibles y FAQPage JSON-LD de `/servicios/filmacion-con-dron-cordoba`). Title, description, secciones, URL y el resto de los servicios sin cambios.
- Evidencia / motivo: siguiente paso de IA-06 (orden: audiovisual ✔ → dron → diseño gráfico → fotografía → packaging). La página tenía solo 4 FAQ (presupuesto, clima, fuera de Carlos Paz, qué necesito), sin una respuesta directa sobre para qué sirve el dron, si cubren Carlos Paz/Punilla ni qué se entrega, que son las preguntas que un buscador o asistente de IA puede citar. Ningún commit reciente de Codex tocó estas FAQ.
- Cambio: 3 FAQ nuevas al inicio, con la respuesta en la primera oración y basadas solo en lo que la página ya dice: «¿Para qué sirve filmar con dron?», «¿Hacen filmación con dron en Villa Carlos Paz y el Valle de Punilla?» y «¿Entregan el video editado o solo las tomas aéreas?». Sin precios, plazos, permisos/certificaciones, clientes ni cifras. Se conservan las 4 FAQ existentes.
- Archivo: `lib/seo/services.ts`.
- Validación: Node 22.23.3, `pnpm install --frozen-lockfile`, eslint del archivo sin advertencias, `tsc --noEmit` y `pnpm build` correctos con NODE_USE_ENV_PROXY=1 contra un mock vacío de Supabase en 127.0.0.1. HTML generado de `filmacion-con-dron-cordoba` con las 3 preguntas visibles y FAQPage con 7 preguntas.
- Publicación: verificada (ver abajo).

### Verificación de publicación (Grokbot)

- Commit: `af509bc`. Vercel: "Vercel – quepia-web" y "Vercel – quepia-mcp" success (23/11, 10:23 ART).
- 24/11, 10:25 ART (con cache-buster): `/servicios/filmacion-con-dron-cordoba` HTTP 200 con «¿Para qué sirve filmar con dron?», «¿Hacen filmación con dron en Villa Carlos Paz y el Valle de Punilla?» y «¿Entregan el video editado o solo las tomas aéreas?» en el HTML.
- Resultado: publicado y vigente; sin revert. Se registra en el commit de FAQ de diseño gráfico del 24/11 (IA-06).

## 2026-11-24 — Grokbot — FAQ con respuesta directa en diseño gráfico (IA-06)

- Autor: Grokbot. Fecha: 2026-11-24 (hora de Córdoba, ART).
- Alcance: array `faq` de la entrada `diseno-grafico` en `lib/seo/services.ts` (FAQ visibles y FAQPage JSON-LD de `/servicios/diseno-grafico`). Title, description, secciones, URL y el resto de los servicios sin cambios.
- Evidencia / motivo: siguiente paso de IA-06 (orden: audiovisual ✔ → dron ✔ → diseño gráfico → fotografía → packaging). La página tenía solo las 4 FAQ genéricas compartidas (presupuesto, contratar por separado, fuera de Carlos Paz, qué necesito), sin una respuesta directa sobre qué piezas se diseñan, si atienden a negocios de Carlos Paz ni si la impresión está incluida, que son las preguntas que un buscador o asistente de IA puede citar. Ningún commit reciente de Codex tocó estas FAQ (los últimos commits ajenos son del MCP).
- Cambio: 3 FAQ nuevas al inicio, con la respuesta en la primera oración y basadas solo en lo que la página ya dice: «¿Qué piezas de diseño gráfico hacen?», «¿Hacen diseño gráfico para negocios de Villa Carlos Paz?» y «¿La impresión está incluida en el diseño?». Sin precios, plazos, clientes ni cifras. Se conservan las 4 FAQ existentes.
- Archivo: `lib/seo/services.ts`.
- Validación: Node 22.23.3, `pnpm install --frozen-lockfile`, eslint del archivo sin advertencias, `tsc --noEmit` y `pnpm build` correctos con NODE_USE_ENV_PROXY=1 contra un mock vacío de Supabase en 127.0.0.1. HTML generado de `diseno-grafico` con las 3 preguntas visibles y FAQPage con 7 preguntas.
- Publicación: verificada (ver abajo).

### Verificación de publicación (Grokbot)

- Commit: `a8e9c88`. Vercel: "Vercel – quepia-web" y "Vercel – quepia-mcp" success (24/11, 10:26 ART).
- 25/11, 10:28 ART (con cache-buster): `/servicios/diseno-grafico` HTTP 200 con «¿Qué piezas de diseño gráfico hacen?», «¿Hacen diseño gráfico para negocios de Villa Carlos Paz?» y «¿La impresión está incluida en el diseño?» en el HTML.
- Resultado: publicado y vigente; sin revert. Se registra en el commit de FAQ de fotografía del 25/11 (IA-06).

## 2026-11-25 — Grokbot — FAQ con respuesta directa en fotografía de producto e inmobiliaria (IA-06)

- Autor: Grokbot. Fecha: 2026-11-25 (hora de Córdoba, ART).
- Alcance: array `faq` de la entrada `fotografia-de-producto` en `lib/seo/services.ts` (FAQ visibles y FAQPage JSON-LD de `/servicios/fotografia-de-producto`). Title, description, secciones, URL y el resto de los servicios sin cambios.
- Evidencia / motivo: siguiente paso de IA-06 (orden: audiovisual ✔ → dron ✔ → diseño gráfico ✔ → fotografía → packaging). La página tenía solo las 4 FAQ genéricas compartidas (presupuesto, contratar por separado, fuera de Carlos Paz, qué necesito), sin una respuesta directa sobre qué tipo de fotografía se hace, si cubren Carlos Paz ni si las fotos se entregan editadas, que son las preguntas que un buscador o asistente de IA puede citar. Ningún commit reciente de Codex tocó estas FAQ (los últimos commits ajenos son del MCP).
- Cambio: 3 FAQ nuevas al inicio, con la respuesta en la primera oración y basadas solo en lo que la página ya dice: «¿Qué tipo de fotografía hacen?», «¿Hacen fotografía de producto e inmobiliaria en Villa Carlos Paz?» y «¿Las fotos se entregan editadas?». Sin precios, plazos, clientes ni cifras. Se conservan las 4 FAQ existentes.
- Archivo: `lib/seo/services.ts`.
- Validación: Node 22.23.3, `pnpm install --frozen-lockfile`, eslint del archivo sin advertencias, `tsc --noEmit` y `pnpm build` correctos con NODE_USE_ENV_PROXY=1 contra un mock vacío de Supabase en 127.0.0.1. HTML generado de `fotografia-de-producto` con las 3 preguntas visibles y FAQPage con 7 preguntas.
- Publicación: verificada (ver abajo).

### Verificación de publicación (Grokbot)

- Commit: `88cf486`. Vercel: "Vercel – quepia-web" y "Vercel – quepia-mcp" success (25/11, 10:31 ART).
- 26/11, 10:23 ART (con cache-buster): `/servicios/fotografia-de-producto` HTTP 200 con «¿Qué tipo de fotografía hacen?», «¿Hacen fotografía de producto e inmobiliaria en Villa Carlos Paz?» y «¿Las fotos se entregan editadas?» en el HTML.
- Resultado: publicado y vigente; sin revert. Se registra en el commit de FAQ de packaging del 26/11 (IA-06).

## 2026-11-26 — Grokbot — FAQ con respuesta directa en diseño de packaging (IA-06)

- Autor: Grokbot. Fecha: 2026-11-26 (hora de Córdoba, ART).
- Alcance: array `faq` de la entrada `packaging` en `lib/seo/services.ts` (FAQ visibles y FAQPage JSON-LD de `/servicios/packaging`). Title, description, secciones, URL y el resto de los servicios sin cambios.
- Evidencia / motivo: último paso de IA-06 (orden: audiovisual ✔ → dron ✔ → diseño gráfico ✔ → fotografía ✔ → packaging). La página tenía solo las 4 FAQ genéricas compartidas (presupuesto, contratar por separado, fuera de Carlos Paz, qué necesito), sin una respuesta directa sobre qué incluye el diseño de packaging, si atienden en Carlos Paz ni si la impresión y fabricación del envase están incluidas, que son las preguntas que un buscador o asistente de IA puede citar. Ningún commit reciente de Codex tocó estas FAQ (los últimos commits ajenos son del MCP).
- Cambio: 3 FAQ nuevas al inicio, con la respuesta en la primera oración y basadas solo en lo que la página ya dice: «¿Qué incluye el diseño de packaging?», «¿Hacen diseño de packaging y etiquetas en Villa Carlos Paz?» y «¿La impresión y la fabricación del envase están incluidas?». Sin precios, plazos, clientes ni cifras. Se conservan las 4 FAQ existentes.
- Archivo: `lib/seo/services.ts`.
- Validación: Node 22.23.3, `pnpm install --frozen-lockfile`, eslint del archivo sin advertencias, `tsc --noEmit` y `pnpm build` correctos con NODE_USE_ENV_PROXY=1 contra un mock vacío de Supabase en 127.0.0.1. HTML generado de `packaging` con las 3 preguntas visibles y FAQPage con 7 preguntas.
- Publicación: verificada (ver abajo).

### Verificación de publicación (Grokbot)

- Commit: `5786996`. Vercel: "Vercel – quepia-web" y "Vercel – quepia-mcp" success (26/11, 10:27 ART).
- 27/11, 10:24 ART (con cache-buster): `/servicios/packaging` HTTP 200 con «¿Qué incluye el diseño de packaging?», «¿Hacen diseño de packaging y etiquetas en Villa Carlos Paz?» y «¿La impresión y la fabricación del envase están incluidas?» en el HTML (un primer curl sin User-Agent dio 403 transitorio; los reintentos con User-Agent de navegador dieron 200).
- Resultado: publicado y vigente; sin revert. Se registra en el commit de streetAddress del 27/11 (SEO-17).

## 2026-11-27 — Grokbot — streetAddress solo si es una calle real en el schema de la organización (SEO-17, parte de código)

- Autor: Grokbot. Fecha: 2026-11-27 (hora de Córdoba, ART).
- Alcance: `address` del JSON-LD de la organización en `app/layout.tsx` (sale en todas las páginas públicas). Nombre, teléfono, horario, `sameAs`, textos visibles (footer y /contacto) y la configuración de Supabase sin cambios.
- Evidencia / motivo: ítem SEO-17 del backlog (parte de código). En vivo (27/11, 10:22 ART) el schema publica `"streetAddress":"Villa Carlos Paz, Córdoba, Argentina"`, que no es una calle: sale de `config.direccion` y repite lo que ya dicen `addressLocality`, `addressRegion` y `addressCountry`. Un dato de calle falso o redundante resta confianza a buscadores y asistentes de IA que leen el schema. Ningún commit reciente de Codex tocó este bloque (los últimos commits ajenos son del MCP).
- Cambio: helper `isRealStreetAddress` que normaliza `config.direccion` (sin tildes, minúsculas) y quita localidad, provincia y país; si no queda nada, no se publica `streetAddress`. Si en el panel se carga una dirección con calle (p. ej. «Av. … 123, Villa Carlos Paz»), se sigue publicando tal cual. No se inventa ninguna dirección.
- Archivo: `app/layout.tsx`.
- Validación: Node 22.23.3, `pnpm install --frozen-lockfile`, eslint del archivo sin errores (solo la advertencia previa `no-page-custom-font` del link de Typekit), `tsc --noEmit` y `pnpm build` correctos con NODE_USE_ENV_PROXY=1 contra un mock de Supabase en 127.0.0.1 que devuelve `direccion = "Villa Carlos Paz, Córdoba, Argentina"`. HTML generado (`contacto`, `index`, etc.) con `PostalAddress` sin `streetAddress`. Prueba del helper: «Villa Carlos Paz, Córdoba, Argentina» y «Villa Carlos Paz, Provincia de Córdoba» → se omite; «Av. San Martín 123, Villa Carlos Paz» → se publica.
- Publicación: verificada (ver abajo).

### Verificación de publicación (Grokbot)

- Commit: `162c848`. Vercel: "Vercel – quepia-mcp" success (27/11, 10:25 ART) y "Vercel – quepia-web" success (27/11, 10:27 ART).
- 30/11, 10:30 ART (con cache-buster y User-Agent de navegador): `/` y `/contacto` HTTP 200 con `"address":{"@type":"PostalAddress","addressLocality":"Villa Carlos Paz","addressRegion":"Córdoba","addressCountry":"AR"}`, sin `streetAddress`.
- Resultado: publicado y vigente; sin revert. Se registra en el commit de favicon del 30/11 (SEO-14).

## 2026-11-30 — Grokbot — favicon liviano y /favicon.ico (SEO-14)

- Autor: Grokbot. Fecha: 2026-11-30 (hora de Córdoba, ART).
- Alcance: bloque `icons` de los metadatos en `app/layout.tsx` (sale en todas las páginas) y tres archivos nuevos en `public/`. `logo.png` se conserva (lo usan el login de clientes, el sistema y next.config); nada visible cambia en la página.
- Evidencia / motivo: ítem SEO-14 del backlog. En vivo (30/11, 10:24 ART) `https://quepia.com/favicon.ico` respondía **404** (HTML de 26 KB) y los tres `<link>` de ícono (`icon`, `shortcut icon`, `apple-touch-icon`) apuntaban a `/logo.png`, un PNG de 2001×2001 y 151 KB. Navegadores, lectores de feeds y rastreadores piden `/favicon.ico` por defecto, y Google muestra el favicon en los resultados (pide un ícono cuadrado, múltiplo de 48 px). Ningún commit reciente de Codex tocó los íconos (los últimos commits ajenos son del MCP).
- Cambio: `public/favicon.ico` (16, 32 y 48 px, 7,7 KB), `public/icon-192.png` (192×192, 5,6 KB) y `public/apple-touch-icon.png` (180×180 con fondo blanco, 10,6 KB), todos generados desde `logo.png` sin modificar el diseño. Metadatos: `icon` → `/favicon.ico` (48x48) y `/icon-192.png` (192x192), `shortcut` → `/favicon.ico`, `apple` → `/apple-touch-icon.png` (180x180).
- Archivos: `app/layout.tsx`, `public/favicon.ico`, `public/icon-192.png`, `public/apple-touch-icon.png`.
- Validación: Node 22.23.3, `pnpm install --frozen-lockfile`, eslint de `app/layout.tsx` sin errores (solo la advertencia previa `no-page-custom-font` del link de Typekit), `tsc --noEmit` y `pnpm build` correctos con NODE_USE_ENV_PROXY=1 contra un mock de Supabase en 127.0.0.1. HTML generado de la home con `<link rel="icon" href="/favicon.ico" sizes="48x48">`, `<link rel="icon" href="/icon-192.png" type="image/png" sizes="192x192">`, `<link rel="shortcut icon" href="/favicon.ico">` y `<link rel="apple-touch-icon" href="/apple-touch-icon.png" sizes="180x180">`.
- Publicación: verificada (ver abajo).

### Verificación de publicación (Grokbot)

- Commit: `eece461`. Vercel: "Vercel – quepia-web" success (30/11, 10:29 ART) y "Vercel – quepia-mcp" success (30/11, 10:29 ART).
- 01/12, 10:28 ART (con cache-buster y User-Agent de navegador): `/favicon.ico` HTTP 200 (`image/vnd.microsoft.icon`, 7.729 bytes), `/icon-192.png` HTTP 200 (5.560 bytes) y `/apple-touch-icon.png` HTTP 200 (10.605 bytes). La home publica `<link rel="icon" href="/favicon.ico" sizes="48x48">`, `<link rel="icon" href="/icon-192.png" type="image/png" sizes="192x192">`, `<link rel="shortcut icon" href="/favicon.ico">` y `<link rel="apple-touch-icon" href="/apple-touch-icon.png" sizes="180x180">`.
- Resultado: publicado y vigente; sin revert. Se registra en el commit de CSP de Typekit del 01/12 (SEO-10).

## 2026-12-01 — Grokbot — CSP: permitir la hoja de conteo de Typekit (SEO-10)

- Autor: Grokbot. Fecha: 2026-12-01 (hora de Córdoba, ART).
- Alcance: directiva `style-src` de la Content-Security-Policy en `next.config.ts` (sitio público) y en `lib/security/csp.ts` (páginas privadas con nonce). El resto de las directivas, la tipografía, los textos y las URLs sin cambios.
- Evidencia / motivo: ítem SEO-10 del backlog. En vivo (01/12, 10:27 ART) el header CSP de la home tiene `style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://use.typekit.net`, sin `p.typekit.net`. La hoja `https://use.typekit.net/egc1iei.css` (cargada en `app/layout.tsx`) hace `@import url("https://p.typekit.net/p.css?...")`, así que el navegador bloquea ese import y deja un error de CSP en la consola en todas las páginas (Lighthouse lo penaliza en Buenas prácticas, «errores del navegador en la consola»). `p.css` es la hoja de conteo de vistas de Adobe Fonts: pesa 5 bytes (`/**/`), por lo que permitirla no cambia la tipografía visible (las fuentes eurostile-extended y new-order ya cargan desde `use.typekit.net`, permitido en `font-src`). Ningún commit reciente de Codex tocó la CSP por este tema (los últimos cambios en estos archivos son de funcionalidades del sistema).
- Cambio: se agrega `https://p.typekit.net` a `style-src` en los dos lugares (ya estaba en `font-src`).
- Archivos: `next.config.ts`, `lib/security/csp.ts`.
- Validación: Node 22.23.3, `pnpm install --frozen-lockfile`, eslint de los dos archivos sin advertencias, `tsc --noEmit`, `pnpm security:test` (19 pass, 0 fail) y `pnpm build` correctos con NODE_USE_ENV_PROXY=1 contra un mock vacío de Supabase en 127.0.0.1 (sin credenciales). `.next/routes-manifest.json` con `style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://use.typekit.net https://p.typekit.net`.
- Publicación: verificada (ver abajo).

### Verificación de publicación (Grokbot)

- Commit: `0d1f1cc`. Vercel: "Vercel – quepia-mcp" success (01/12, 10:29 ART) y "Vercel – quepia-web" success (01/12, 10:34 ART).
- 01/12, 10:34 ART y de nuevo 02/12, 10:26 ART (User-Agent de navegador, con cache-buster): `/`, `/servicios/gestion-de-redes-sociales`, `/contacto`, `/servicios`, `/trabajos` y `/villa-carlos-paz` HTTP 200. El header CSP en vivo trae `style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://use.typekit.net https://p.typekit.net`.
- Resultado: publicado y vigente; sin revert. Se registra en el commit de robots.txt del 02/12 (IA-15).

## 2026-12-02 — Grokbot — robots.txt: grupo explícito para buscadores y asistentes de IA (IA-15)

- Autor: Grokbot. Fecha: 2026-12-02 (hora de Córdoba, ART).
- Alcance: solo `app/robots.ts` (salida `/robots.txt`). Se mantiene intacto el grupo `User-agent: *` y el sitemap; mismas reglas `Allow`/`Disallow` para todos. Sin cambios en páginas, textos ni URLs.
- Evidencia / motivo: ítem IA-15 del backlog (visibilidad en búsquedas con IA). En vivo (02/12, 10:24 ART) `/robots.txt` tenía un único grupo `User-Agent: *`; los bots de IA ya estaban permitidos implícitamente, pero no había ninguna señal explícita para ellos. Dejar el permiso por nombre documenta la intención y evita que una futura regla general (por ejemplo, un `Disallow` agregado a `*`) los bloquee sin querer. Como un grupo con nombre reemplaza al de `*` para ese bot (RFC 9309), el grupo nuevo repite exactamente los mismos `Allow`/`Disallow` privados (`/sistema`, `/cliente`, `/api`, etc.), que ahora salen de constantes compartidas para que no se desincronicen. Ningún commit reciente de Codex u otros agentes tocó `app/robots.ts` (último cambio: `22249be`).
- Cambio: `rules` pasa de un objeto a dos grupos: `*` (igual que antes) y un grupo con `User-Agent` OAI-SearchBot, ChatGPT-User, GPTBot, PerplexityBot, Perplexity-User, ClaudeBot, Claude-SearchBot, Claude-User, Google-Extended, Applebot-Extended y Bingbot, con los mismos `Allow: /`, `Allow: /api/ai/content-copilot/media/` y los 13 `Disallow`.
- Archivos: `app/robots.ts`.
- Validación: Node 22.23.3, `pnpm install --frozen-lockfile`, eslint de `app/robots.ts` sin advertencias, `tsc --noEmit`, `pnpm security:test` (19 pass, 0 fail) y `pnpm build` correctos con NODE_USE_ENV_PROXY=1 contra un mock vacío de Supabase en 127.0.0.1 (sin credenciales). `.next/server/app/robots.txt.body` con el grupo `*` sin cambios, el grupo nuevo de 11 `User-Agent` con los mismos 2 `Allow` y 13 `Disallow`, y el `Sitemap`.
- Publicación: verificada (ver abajo).

### Verificación de publicación (Grokbot)

- Commit: `a5a84e0`. Vercel: "Vercel – quepia-web" y "Vercel – quepia-mcp" success (02/12, 10:29 ART).
- 03/12, 10:30 ART (con cache-buster): `/robots.txt` HTTP 200 con 12 líneas `User-Agent` (`*` más los 11 bots de IA), 26 `Disallow` (13 por grupo) y `Sitemap: https://quepia.com/sitemap.xml`; `/sitemap.xml` HTTP 200 con 36 URLs.
- Resultado: publicado y vigente; sin revert. Se registra en el commit de /sobre-nosotros del 03/12 (SEO-09).

## 2026-12-03 — Grokbot — og y twitter alineados con el title y la description en /sobre-nosotros (SEO-09)

- Autor: Grokbot. Fecha: 2026-12-03 (hora de Córdoba, ART).
- Alcance: `openGraph.title`, `openGraph.description` y `twitter.description` de `/sobre-nosotros`. Title, meta description, imágenes, JSON-LD, contenido visible y URLs sin cambios.
- Tarea sugerida descartada por ya resuelta: `/gracias` y `/subir/[token]` ya tienen `robots` noindex en su metadata (`ac3c2f1` y `96f12f0`); en vivo (03/12) responden `noindex, follow` y `noindex, nofollow`, y no figuran en `/sitemap.xml`. No se agregan a `Disallow` de robots.txt a propósito: si el bot no puede rastrearlas, no ve el noindex. También se comprobó que SEO-05 (`/valle-de-punilla`) y SEO-06 (`/trabajos/<inexistente>`, 404 en vivo) ya están resueltos.
- Evidencia / motivo: último pendiente opcional de SEO-09. En vivo (03/12) `/sobre-nosotros` tenía title y twitter:title «Quiénes somos: consultora creativa en Carlos Paz | Quepia», pero og:title «El equipo detrás de Quepia | Villa Carlos Paz»; y tres descriptions distintas (meta, og y twitter), la de og con texto genérico («experiencias visuales memorables») y sin los servicios. Al compartir el link en WhatsApp o Instagram y para asistentes de IA se veía otra versión de la página. Ningún commit de Codex u otros agentes tocó estas claves (últimos cambios: `c49245b` y `4c5fa35`, Grokbot).
- Cambio: og:title → «Quiénes somos: consultora creativa en Carlos Paz | Quepia» (igual que title y twitter:title); og:description y twitter:description → la meta description vigente («Conocé al equipo de Quepia, consultora creativa de Villa Carlos Paz, Córdoba: gestión de redes sociales, producción audiovisual, diseño gráfico y branding.»).
- Archivos: `app/sobre-nosotros/page.tsx`.
- Validación: Node 22.23.3, `pnpm install --frozen-lockfile`, eslint del archivo sin advertencias, `tsc --noEmit` y `pnpm build` correctos con NODE_USE_ENV_PROXY=1 contra un mock vacío de Supabase en 127.0.0.1 (sin credenciales). HTML generado de `sobre-nosotros` con og:title = twitter:title = title y og:description = twitter:description = description.
- Publicación: verificada (ver abajo).

### Verificación de publicación (Grokbot)

- Commit: `209bb56`. Vercel: "Vercel – quepia-web" y "Vercel – quepia-mcp" success (03/12, 10:24 ART).
- 03/12, 10:25 ART (con cache-buster y User-Agent de navegador): `/sobre-nosotros` HTTP 200 `index, follow` con og:title = twitter:title = title y og:description = twitter:description = meta description; `/gracias` 200 `noindex, follow`; `/subir/test` 200 `noindex, nofollow`; `/robots.txt` y `/sitemap.xml` 200 (36 URLs, sin /gracias ni /subir); `/` 200. Revisado de nuevo el 04/12, 10:20 ART: sin cambios.
- Resultado: publicado y vigente; sin revert. Se registra en el commit de /servicios, /trabajos y /contacto del 04/12 (SEO-09b).

## 2026-12-04 — Grokbot — og:description y twitter:description alineadas con la meta description en /servicios, /trabajos y /contacto (SEO-09b)

- Autor: Grokbot. Fecha: 2026-12-04 (hora de Córdoba, ART).
- Alcance: solo `openGraph.description` y `twitter.description` de `/servicios`, `/trabajos` y `/contacto`. Titles, meta descriptions, og:title/twitter:title, imágenes, JSON-LD, contenido visible y URLs sin cambios. `/privacidad` se deja como está (página legal, sin intención comercial).
- Evidencia / motivo: mismo problema que se corrigió en /sobre-nosotros el 03/12. En vivo (04/12, 10:19 ART) estas tres páginas tenían tres descriptions distintas (meta, og y twitter). En /servicios y /trabajos las de og/twitter no nombraban la gestión de redes sociales (servicio principal) o hablaban de «toda Argentina»/«turismo» en vez de Villa Carlos Paz, Córdoba; en /contacto eran genéricas («hagámoslo realidad») y sin servicios ni ubicación. Al compartir el link (WhatsApp, Instagram) y para asistentes de IA se veía otra versión de la página. Ningún commit de Codex u otros agentes tocó estas claves (últimos cambios: `c49245b` y `823f74a`, Grokbot).
- Cambio: og:description y twitter:description → la meta description vigente de cada página:
  - `/servicios`: «Diseño gráfico, branding, gestión de redes sociales, video, fotografía y cobertura con dron. Consultora creativa en Villa Carlos Paz, Córdoba.»
  - `/trabajos`: «Casos de gestión de redes sociales, video, diseño gráfico, branding y dron de Quepia, consultora creativa de Villa Carlos Paz, Córdoba.»
  - `/contacto`: «Contactá a Quepia en Villa Carlos Paz, Córdoba, para gestión de redes sociales, producción audiovisual, diseño gráfico o branding.»
- Archivos: `app/servicios/page.tsx`, `app/trabajos/page.tsx`, `app/contacto/page.tsx`.
- Validación: Node 22.23.3, `pnpm install --frozen-lockfile`, eslint de los 3 archivos sin advertencias, `tsc --noEmit` y `pnpm build` correctos con NODE_USE_ENV_PROXY=1 contra un mock vacío de Supabase en 127.0.0.1 (sin credenciales). HTML generado de `servicios` y `contacto` con description = og:description = twitter:description (`/trabajos` es dinámica; se verifica en vivo).
- Publicación: verificada (ver abajo).

### Verificación de publicación (Grokbot)

- Commit: `4fb2651`. Vercel: "Vercel – quepia-mcp" success (04/12, 10:21 ART) y "Vercel – quepia-web" success (04/12, 10:23 ART).
- 04/12, 10:24 ART (con cache-buster y User-Agent de navegador): `/servicios`, `/trabajos` y `/contacto` HTTP 200 `index, follow` con description = og:description = twitter:description; `/` y `/sobre-nosotros` 200. Revisado de nuevo el 07/12, ~10:30 ART (auditoría de las 36 URLs del sitemap): sin cambios.
- Resultado: publicado y vigente; sin revert. Se registra en el commit de la description de /villa-carlos-paz del 07/12.

## 2026-12-07 — Grokbot — meta description de /villa-carlos-paz por debajo de 160 caracteres

- Autor: Grokbot. Fecha: 2026-12-07 (hora de Córdoba, ART).
- Alcance: solo la `description` de `/villa-carlos-paz` en `lib/seo/local-search.ts` (se usa para meta description, og:description y twitter:description). Title, H1, H2, introducción, FAQ, JSON-LD, contenido visible y URLs sin cambios.
- Evidencia / motivo: el backlog no tiene ítems de diario sin hacer (SEO-15 y SEO-19 ya estaban resueltos desde el 17/11; lo demás requiere datos/OK de la usuaria o es de esfuerzo medio). Auditoría en vivo (07/12, ~10:30 ART) de las 36 URLs del sitemap (title, descriptions, og/twitter, canonical, H1, alt, JSON-LD, enlaces internos y de llms.txt): todo 200, sin enlaces rotos ni JSON-LD inválido; la única meta description por encima de 160 caracteres es la de `/villa-carlos-paz` (176). Google la corta cerca de los 155–160, así que se perdía en el snippet el final «agencia de comunicación con base en la ciudad», justo la frase objetivo de SEO-30. Ningún commit de Codex u otros agentes tocó este texto desde `ec3c08f` (Grokbot, 21/10).
- Cambio: «Quepia - Consultora Creativa: gestión de redes sociales, community manager, branding y video para marcas de Villa Carlos Paz. Una agencia de comunicación con base en la ciudad.» (176) → «Quepia - Consultora Creativa: gestión de redes sociales, community manager, branding y video en Villa Carlos Paz. Agencia de comunicación con base local.» (153). Mantiene el texto aprobado el 20/10 (mismo orden, mismos servicios y las mismas palabras clave) y solo lo acorta.
- Archivos: `lib/seo/local-search.ts`.
- Validación: Node 22.23.3, `pnpm install --frozen-lockfile`, eslint de `lib/seo/local-search.ts` y `app/villa-carlos-paz/page.tsx` sin advertencias, `tsc --noEmit` y `pnpm build` correctos con NODE_USE_ENV_PROXY=1 contra un mock vacío de Supabase en 127.0.0.1 (sin credenciales). HTML generado de `villa-carlos-paz` con description = og:description = twitter:description, 153 caracteres.
- Publicación: verificada (ver abajo).

### Verificación de publicación (Grokbot)

- Commit: `0134add`. Vercel: "Vercel – quepia-web" success (07/12, 10:34 ART) y "Vercel – quepia-mcp" success (07/12, 10:35 ART).
- 07/12, 10:35 ART y de nuevo 08/12, 10:29 ART (con cache-buster y User-Agent de navegador): `/villa-carlos-paz` HTTP 200 `index, follow` con la description nueva de 153 caracteres (= og:description = twitter:description); `/` y `/cordoba` 200.
- Resultado: publicado y vigente; sin revert. Se registra en el commit del title de /cordoba del 08/12 (SEO-34).

## 2026-12-08 — Grokbot — title de /cordoba acortado a 60 caracteres (SEO-34)

- Autor: Grokbot. Fecha: 2026-12-08 (hora de Córdoba, ART).
- Alcance: solo el title de búsqueda de `/cordoba` (y, por el helper `localMetadata`, og:title y twitter:title). H1, nombre del schema Service, descriptions, contenido visible, FAQ y URLs sin cambios (el H1 sigue tomando `item.title` de `lib/seo/landing-pages.ts`).
- Evidencia / motivo: auditoría en vivo del 07/12: el title de `/cordoba` medía 81 caracteres («Servicios creativos en Córdoba Capital y provincia de Córdoba, Argentina | Quepia»), el más largo de las 36 URLs del sitemap; Google lo corta cerca de los 60 y se perdía el final. Verificado de nuevo en vivo el 08/12, 10:29 ART. Último cambio del archivo: `df24ba8` (Codex, 07/10); no se toca su contenido, solo se pasa un title más corto al helper, con el mismo patrón que `/villa-carlos-paz` (SEO-30).
- Cambio: title → «Servicios creativos en Córdoba Capital y provincia | Quepia» (60 caracteres). Se quita la redundancia «de Córdoba, Argentina»; mismas palabras clave.
- Archivos: `app/cordoba/page.tsx`.
- Validación: Node 22.23.3, `pnpm install --frozen-lockfile`, eslint de `app/cordoba/page.tsx` sin advertencias, `tsc --noEmit` y `pnpm build` correctos con NODE_USE_ENV_PROXY=1 contra un mock vacío de Supabase en 127.0.0.1 (sin credenciales). HTML generado de `cordoba`: title = og:title nuevos; H1 sin cambios.
- Publicación: verificada (ver abajo).

### Verificación de publicación (Grokbot)

- Commit: `f446aab`. Vercel: "Vercel – quepia-web" success (08/12, 10:32 ART).
- 08/12, 10:32 ART y de nuevo 09/12, 10:27 ART (con cache-buster y User-Agent de navegador): `/cordoba` HTTP 200 `index, follow` con title = og:title = twitter:title «Servicios creativos en Córdoba Capital y provincia | Quepia» (60) y H1 sin cambios; `/` y `/villa-carlos-paz` 200.
- Resultado: publicado y vigente; sin revert. Se registra en el commit del title de /rubros/inmobiliarias del 09/12 (SEO-34).

## 2026-12-09 — Grokbot — title de /rubros/inmobiliarias acortado (SEO-34)

- Autor: Grokbot. Fecha: 2026-12-09 (hora de Córdoba, ART).
- Alcance: solo el title de búsqueda de `/rubros/inmobiliarias` (y con él og:title y twitter:title). H1, nombre del JSON-LD WebPage, alt de la imagen OG, descriptions, contenido visible y URLs sin cambios. Los demás rubros quedan igual (sin `seoTitle`, siguen usando `item.title`).
- Evidencia / motivo: auditoría en vivo del 07/12, verificada de nuevo el 09/12 a las 10:24 ART: el title medía 75 caracteres («Fotografía y comunicación para inmobiliarias en Córdoba, Argentina | Quepia»), el más largo del sitemap después de `/cordoba` (ya corregido el 08/12); Google lo corta cerca de los 60–65 y se perdía la marca. Últimos cambios en estos archivos: Grokbot (`8611ed5`, `1b80476`, `59283cc`) y Codex (`9b5ef86`, `c4d1db0`); no se toca su contenido.
- Cambio: campo opcional `seoTitle` en `industries` (solo inmobiliarias: «Fotografía y comunicación para inmobiliarias en Córdoba») y `generateMetadata` de `/rubros/[slug]` lo usa si existe. Title nuevo: «Fotografía y comunicación para inmobiliarias en Córdoba | Quepia» (64). Se quita solo la redundancia «, Argentina»; mismas palabras clave.
- Archivos: `lib/seo/landing-pages.ts`, `app/rubros/[slug]/page.tsx`.
- Validación: Node 22.23.5, `pnpm install --frozen-lockfile`, eslint de los 2 archivos sin advertencias, `tsc --noEmit` y `pnpm build` correctos con NODE_USE_ENV_PROXY=1 contra un mock vacío de Supabase en 127.0.0.1 (sin credenciales; solo advertencias previas de otros archivos). HTML generado: `inmobiliarias` con title = og:title = twitter:title nuevos (64) y H1 sin cambios; `gastronomia` y `turismo-y-hoteleria` sin cambios.
- Publicación: verificada (ver abajo).

### Verificación de publicación (Grokbot)

- Commit: `0b83f8f`. Vercel: "Vercel – quepia-mcp" success (09/12, 10:28 ART) y "Vercel – quepia-web" success (09/12, 10:30 ART).
- 10/12, 10:26 ART (con cache-buster y User-Agent de navegador): `/rubros/inmobiliarias` HTTP 200 con title = og:title = twitter:title «Fotografía y comunicación para inmobiliarias en Córdoba | Quepia» (64) y H1 sin cambios; `/rubros/turismo-y-hoteleria` y `/rubros/gastronomia` 200 sin cambios.
- Resultado: publicado y vigente; sin revert. Se registra en el commit de los titles de turismo y gastronomía del 10/12 (SEO-34).

## 2026-12-10 — Grokbot — titles de /rubros/turismo-y-hoteleria y /rubros/gastronomia acortados (SEO-34)

- Autor: Grokbot. Fecha: 2026-12-10 (hora de Córdoba, ART).
- Alcance: solo el title de búsqueda (y con él og:title y twitter:title) de `/rubros/turismo-y-hoteleria` y `/rubros/gastronomia`. H1, nombre del JSON-LD WebPage, alt de la imagen OG, descriptions, contenido visible y URLs sin cambios.
- Evidencia / motivo: siguiente paso de SEO-34 en el backlog. En vivo (10/12, 10:26 ART) los titles medían 68 («Comunicación para turismo y hotelería en Córdoba, Argentina | Quepia») y 66 («Diseño y contenido para gastronomía en Córdoba, Argentina | Quepia»), por encima de los ~60–65 que muestra Google antes de cortar. Mismo mecanismo `seoTitle` que inmobiliarias (`0b83f8f`, Grokbot). No hay cambios de Codex en estos archivos desde entonces.
- Cambio: `seoTitle` en los dos rubros: «Comunicación para turismo y hotelería en Córdoba» → title de 57 caracteres; «Diseño y contenido para gastronomía en Córdoba» → title de 55. Se quita solo la redundancia «, Argentina»; mismas palabras clave. Ajuste de tipos en `generateMetadata`: con los tres rubros con `seoTitle`, el chequeo `'seoTitle' in item` dejaba la rama alternativa como `never` y `tsc` fallaba; ahora se lee como `item as { seoTitle?: string }` con `item.title` de respaldo (mismo comportamiento, código propio de Grokbot del 09/12).
- Archivos: `lib/seo/landing-pages.ts`, `app/rubros/[slug]/page.tsx`.
- Validación: Node 22.23.3, `pnpm install --frozen-lockfile`, eslint de los 2 archivos sin advertencias, `tsc --noEmit` y `pnpm build` correctos con NODE_USE_ENV_PROXY=1 contra un mock vacío de Supabase en 127.0.0.1 (variables de entorno del mock por encima de `.env.local`; solo advertencias previas de otros archivos). HTML generado: turismo y gastronomía con title = og:title = twitter:title nuevos y H1 sin cambios; inmobiliarias sin cambios (64).
- Publicación: verificada (ver abajo).

### Verificación de publicación (Grokbot)

- Commit: `bc835f5`. Vercel: "Vercel – quepia-web" success (10/12, 10:32 ART).
- 10/12, 10:36 ART: `/rubros/turismo-y-hoteleria` y `/rubros/gastronomia` HTTP 200 index,follow con title = og:title = twitter:title nuevos (57 y 55) y H1 sin cambios; `/rubros/inmobiliarias`, `/` y `/cordoba` 200 sin cambios.
- Resultado: publicado y vigente; sin revert. Se registra en el commit de los titles de casos del 11/12 (SEO-34).

## 2026-12-11 — Grokbot — titles de casos largos en /trabajos/[slug] medidos con el sufijo de marca (SEO-34)

- Autor: Grokbot. Fecha: 2026-12-11 (hora de Córdoba, ART).
- Alcance: solo el title de búsqueda de las fichas `/trabajos/[slug]`. Cambia en la práctica en 2 casos (Aristos y Hotel Bahía Norte); los otros 14 del sitemap quedan iguales. og:title, twitter:title, description, H1, JSON-LD, contenido y URLs sin cambios. Sin escrituras en Supabase.
- Evidencia / motivo: último pendiente de SEO-34. En vivo (11/12, 10:23 ART) «Aristos - Logo y Carpetas Institucionales | Caso de Branding | Quepia» medía 69 y «Hotel Bahía Norte - Social Media | Caso de Redes Sociales | Quepia» 66. `generateMetadata` ya caía al título solo cuando `«título | Caso de X»` pasaba de 60, pero no contaba el « | Quepia» (9) que agrega la plantilla del layout. Los commits feat(web) nuevos (`fc84f39`, `3247071`) no tocan este archivo.
- Cambio: el límite de 60 se mide sobre el title completo (`caseTitle.length + ' | Quepia'.length > 60`). Titles nuevos: «Aristos - Logo y Carpetas Institucionales | Quepia» (50) y «Hotel Bahía Norte - Social Media | Quepia» (41). El caso más largo que conserva «Caso de …» queda en 59 (Mike Donas).
- Archivos: `app/trabajos/[slug]/page.tsx`.
- Validación: Node 22.23.3, `pnpm install --frozen-lockfile`, eslint del archivo sin advertencias, `tsc --noEmit` y `pnpm build` correctos con NODE_USE_ENV_PROXY=1 contra un mock vacío de Supabase en 127.0.0.1 (variables de entorno del mock por encima de `.env.local`). Con el mock vacío no se prerenderizan casos; la regla se comprobó contra los 16 titles en vivo (solo cambian los 2 de arriba).
- Publicación: verificada (ver abajo). Corrección del 15/12: esta línea decía por error la verificación de `cd1ae80` (bloque de videos infográficos, entrada siguiente).

### Verificación de publicación (Grokbot)

- Commit: `ef6626d`. Vercel: «Vercel – quepia-web» success (11/12, 10:28 ART) y «Vercel – quepia-mcp» success (11/12, 10:29 ART).
- 15/12, ~10:40 ART (cache-buster y User-Agent de navegador): Aristos HTTP 200 con title «Aristos - Logo y Carpetas Institucionales | Quepia» (50) y Hotel Bahía Norte HTTP 200 con «Hotel Bahía Norte - Social Media | Quepia» (41). Auditoría de las 36 URLs del sitemap: todas 200, un solo H1, canonical propio y og:image; ningún title por encima de 65 salvo `/villa-carlos-paz` (74, texto aprobado el 20/10).
- Resultado: publicado y vigente; sin revert.

## 2026-12-11 — Grokbot — bloque de videos infográficos y explicativos animados en /servicios/produccion-audiovisual + enlace desde redes

- Autor: Grokbot. Fecha: 2026-12-11 (hora de Córdoba, ART).
- Alcance: nueva sección de texto (H2 «Videos infográficos y explicativos animados para redes», ancla `#detalle-videos-infograficos-y-explicativos-animados-para-redes`) y 2 FAQs nuevas en `/servicios/produccion-audiovisual`; enlace interno desde `/servicios/gestion-de-redes-sociales` (sección «Contenido para redes: reels, fotos y publicaciones»). `title`, `meta description`, URLs, galerías y demás contenido sin cambios.
- Motivo: la usuaria hace piezas infográficas animadas para redes y quiere ser encontrada por esas búsquedas (videos infográficos, videos explicativos animados, motion graphics, reels animados, videos animados para empresas) con foco Villa Carlos Paz / Córdoba y remoto para toda Argentina. Paso 1: bloque dentro del servicio existente; Paso 2 (página propia `/servicios/videos-infograficos-animados`) queda pendiente, condicional a piezas, demanda y Search Console.
- Criterio de contenido (indicación de la usuaria): solo formato y resultado para las marcas (qué son, para qué sirven, formatos 9:16 y 4:5, lectura sin sonido, combinación con reels grabados, cobertura). Sin mención de IA, herramientas ni proceso de producción. Sin precios, clientes, cifras ni promesas. Sin galería de videos por ahora.
- Archivos: `lib/seo/services.ts`, `app/servicios/[slug]/page.tsx` (enlace inline en la sección de redes, mismo patrón de Fragment/condición por slug que las galerías).
- Validación: eslint de los 2 archivos sin advertencias, `tsc --noEmit` correcto, `npm run build` correcto con mock vacío de Supabase en 127.0.0.1 (sin credenciales). HTML generado: H2 con id exacto, 2 FAQs en HTML y JSON-LD FAQPage, enlace con ancla correcta en redes; 0 menciones de IA/inteligencia artificial en ambas páginas. `npm run lint` global tiene 1 error previo ajeno (`services/mcp/src/http-app.ts`, no-namespace).
- Publicación: commit `cd1ae80`; Vercel «quepia-web» success (11/12, ~14:10 ART); en producción `/servicios/produccion-audiovisual` y `/servicios/gestion-de-redes-sociales` HTTP 200 con H2, ancla, 2 FAQs (HTML y JSON-LD), enlace y title/description sin cambios; 0 menciones de IA.

## 2026-12-15 — Grokbot — llms.txt: videos infográficos y explicativos animados en producción audiovisual

- Autor: Grokbot. Fecha: 2026-12-15 (hora de Córdoba, ART).
- Alcance: una sola línea de `public/llms.txt` (la de Producción audiovisual en «Servicios»). Resto del archivo, páginas, metadata y URLs sin cambios.
- Evidencia / motivo: el 11/12 se publicó en `/servicios/produccion-audiovisual` la sección «Videos infográficos y explicativos animados para redes» (`cd1ae80`), pero en vivo (15/12, 10:30 ART) `/llms.txt` no mencionaba «infográficos» ni «animados»: la línea seguía en «video y reels para marcas». Los buscadores y asistentes con IA que leen llms.txt no veían esa oferta. Últimos cambios en el archivo: Codex (`c4d1db0`, 20/10), no se toca su contenido.
- Cambio: la línea suma un enlace con ancla a la sección (`#detalle-videos-infograficos-y-explicativos-animados-para-redes`) y un resumen fiel a la copy publicada: motion graphics y reels animados en 9:16 y 4:5, legibles sin sonido, también a distancia para marcas de toda Argentina. Sin mención de IA, herramientas, precios, clientes ni cifras.
- Archivos: `public/llms.txt`.
- Validación: Node 22.23.3, `pnpm install --frozen-lockfile`, `tsc --noEmit` y `pnpm build` correctos con NODE_USE_ENV_PROXY=1 contra un mock vacío de Supabase en 127.0.0.1 (sin credenciales). Archivo de texto: eslint no aplica. Enlace y ancla comprobados contra el HTML en vivo.
- Publicación: verificada (ver abajo).

### Verificación de publicación (Grokbot)

- Commit: `31759c5`. Vercel: «Vercel – quepia-web» success (15/12, 10:28 ART) y «Vercel – quepia-mcp» success (15/12, 10:25 ART).
- 16/12, ~10:30 ART: `/llms.txt` HTTP 200 con la línea de Producción audiovisual que enlaza `#detalle-videos-infograficos-y-explicativos-animados-para-redes`.
- Resultado: publicado y vigente; sin revert.

## 2026-12-16 — Grokbot — Work Sans autohospedada con next/font (SEO-12, parte Google Fonts)

- Autor: Grokbot. Fecha: 2026-12-16 (hora de Córdoba, ART).
- Alcance: carga de la tipografía Work Sans en todo el sitio (layout raíz). Typekit (eurostile-extended) sigue igual: su licencia de Adobe no permite autohospedarla y se deja para otra decisión. Textos, metadata, URLs, CSP y config de Vercel sin cambios.
- Evidencia / motivo: en vivo (16/12, 10:30 ART) el `<head>` de todas las páginas cargaba `https://fonts.googleapis.com/css2?family=Work+Sans…` como hoja de estilos externa (bloquea el render, con preconnect a dos dominios más). La auditoría del 6/10 estimó 1,7 a 2,0 s de ahorro en mobile por las fuentes que bloquean el render. eslint marcaba además la advertencia `no-page-custom-font` en `app/layout.tsx`.
- Cambio: `next/font/google` con `Work_Sans` (subset latin, `display: swap`, fuente variable que cubre los pesos 300 a 700 que se pedían) expuesta como `--font-work-sans` en `<html>`; `--font-sans` de `globals.css` la usa primero, con "Work Sans" como respaldo. Next sirve el woff2 desde `/_next/static/media/` con `preload` y una fuente de respaldo con métricas ajustadas (menos salto de layout). Se quitaron los dos preconnect y el `<link>` a Google Fonts.
- Archivos: `app/layout.tsx`, `app/globals.css`.
- Validación: Node 22.23.3, `pnpm install --frozen-lockfile`, eslint de `app/layout.tsx` sin advertencias (desaparece la de fuentes), `tsc --noEmit` y `pnpm build` correctos con NODE_USE_ENV_PROXY=1 contra un mock vacío de Supabase en 127.0.0.1 (sin credenciales). HTML generado: `<html lang="es-AR" class="__variable_…">`, `preload` del woff2 propio y 0 referencias a fonts.googleapis.com; CSS con `--font-work-sans:"Work Sans","Work Sans Fallback"`.
- Publicación: verificada (ver abajo).

### Verificación de publicación (Grokbot)

- Commit: `8b22c9d`. Vercel: «Vercel – quepia-web» success (16/12, 10:28 ART) y «Vercel – quepia-mcp» success (16/12, 10:25 ART).
- 17/12, ~10:30 ART: `https://quepia.com/` HTTP 200 con `<link rel="preload" href="/_next/static/media/c9e6921c7fc300d8-s.p.woff2" as="font" type="font/woff2">` y 0 referencias a fonts.googleapis.com.
- Resultado: publicado y vigente; sin revert.

## 2026-12-17 — Grokbot — IndexNow: archivo de clave y aviso del sitemap tras cada deploy de producción (IA-10b)

- Autor: Grokbot. Fecha: 2026-12-17 (hora de Córdoba, ART).
- Alcance: un archivo de texto nuevo en `public/` y un workflow nuevo de GitHub Actions que corre aparte del deploy. Páginas, metadata, sitemap, robots, middleware, CSP, variables de entorno y config de Vercel sin cambios; `mcp-ci.yml` y `social-worker.yml` sin tocar.
- Evidencia / motivo: el repo no tenía nada de IndexNow ni de Bing Webmaster Tools (backlog IA-10). Bing alimenta Copilot y otras búsquedas con IA, y con IndexNow (Bing, Yandex, Seznam, Naver, etc.) los cambios se avisan al publicar en vez de esperar al rastreo. En la API de deployments de GitHub, Vercel crea dos por commit: environment «Production – quepia-web» y «Production – quepia-mcp» (comprobado con los de `8b22c9d`, `31759c5`, `f5f2c17` y `0c3ccad`).
- Cambio: clave hex de 32 caracteres (pública por diseño en IndexNow) servida como `/1b4911e43a8c9af2547636eeadaab137.txt` (no pasa por el middleware). `.github/workflows/indexnow.yml` se dispara con `deployment_status` solo si el estado es `success` y el environment empieza con «Production» y termina en «quepia-web» (así no corre con el deploy de quepia-mcp ni con previews), y también a mano (`workflow_dispatch`). Comprueba que la clave responda en producción, lee `https://quepia.com/sitemap.xml`, toma las `<loc>` de quepia.com y hace un POST JSON a `https://api.indexnow.org/indexnow` con `host`, `key`, `keyLocation` y `urlList`. Sin secretos, `permissions: contents: read`; si IndexNow no responde 200/202 el job queda en rojo, pero el deploy no depende de él.
- Archivos: `public/1b4911e43a8c9af2547636eeadaab137.txt`, `.github/workflows/indexnow.yml`.
- Validación: Node 22.24.0, `pnpm install --frozen-lockfile`, `tsc --noEmit` y `pnpm build` correctos con NODE_USE_ENV_PROXY=1 contra un mock vacío de Supabase en 127.0.0.1 (sin credenciales). YAML validado con PyYAML y actionlint 1.7.7 sin avisos. Extracción del sitemap probada contra el sitemap en vivo: 36 URLs de quepia.com.
- Publicación: pendiente de verificación (próximo commit de Grokbot).

### Verificación de publicación (Grokbot)

- Commit: `fd9d8ca`. Vercel: «Vercel – quepia-web» success (17/12, 10:28 ART) y «Vercel – quepia-mcp» success (17/12, 10:26 ART).
- Workflow IndexNow: run 50063558827 (deploy de quepia-mcp) skipped como se esperaba; run 50064046139 (deploy de quepia-web, disparo automático 17/12, 10:28 ART) success, con IndexNow HTTP 202 y 36 URLs.
- 21/12: tras los deploys de producción de `4754448`, `fabfc4f` y `bbea3ad`, el workflow volvió a correr solo con «Production … quepia-web» (runs 50766775425, 50775082984 y 50775597162 success; los de quepia-mcp skipped). Run 50775597162 (21/12, 07:00 ART): «Clave publicada», 36 URLs del sitemap, «IndexNow HTTP 200».
- 22/12, ~10:30 ART: `https://quepia.com/1b4911e43a8c9af2547636eeadaab137.txt` HTTP 200 `text/plain` con la clave.
- Resultado: publicado y vigente; sin revert.

## 2026-12-22 — Grokbot — Migas de pan con el nivel intermedio en servicios y casos

- Autor: Grokbot. Fecha: 2026-12-22 (hora de Córdoba, ART). El cambio quedó preparado sin commitear en el working tree el 18/12 (archivos con fecha 18/12, 10:30 ART) y se retoma, revisa y publica hoy.
- Alcance: ruta de navegación visible y `BreadcrumbList` (JSON-LD) de las 7 páginas `/servicios/<slug>` y de las páginas `/trabajos/<slug>`. Rubros, zonas, `/gracias` y el resto de las páginas siguen con «Inicio / página», porque `/rubros` responde 404 y las zonas son de primer nivel. Textos, titles, descriptions, URLs, sitemap y estilos sin cambios.
- Evidencia / motivo: en vivo (22/12, ~10:25 ART) `/servicios/gestion-de-redes-sociales` mostraba «Inicio / Gestión de redes sociales en Carlos Paz y Córdoba» y su `BreadcrumbList` tenía solo 2 niveles, aunque `/servicios` y `/trabajos` existen, responden 200 y están en el sitemap. Google usa las migas para mostrar la jerarquía en el snippet y para entender la estructura del sitio; el enlace intermedio además suma enlaces internos hacia `/servicios` y `/trabajos`.
- Cambio: `PublicShell` acepta `parents` opcional (por defecto `[]`, así las demás páginas no cambian) y lo inserta entre «Inicio» y la página actual, tanto en el `<nav aria-label="Ruta de navegación">` como en el `BreadcrumbList`. `/servicios/[slug]` pasa `[{ name: 'Servicios', path: '/servicios' }]` y `/trabajos/[slug]` pasa `[{ name: 'Trabajos', path: '/trabajos' }]`.
- Archivos: `components/seo/PublicContent.tsx`, `app/servicios/[slug]/page.tsx`, `app/trabajos/[slug]/page.tsx`.
- Validación: Node 22.24.0, `pnpm install --frozen-lockfile`, `tsc --noEmit` y eslint de los 3 archivos sin errores, `pnpm build` correcto con NODE_USE_ENV_PROXY=1 contra un mock vacío de Supabase en 127.0.0.1 (sin credenciales). HTML generado: `/servicios/gestion-de-redes-sociales` con «Inicio / Servicios / Gestión de redes sociales en Carlos Paz y Córdoba» y `BreadcrumbList` de 3 posiciones (Inicio, Servicios → `/servicios`, la página); `/rubros/gastronomia` y `/gracias` sin cambios. Las páginas de casos no se prerenderizan con el mock vacío: se verifican en producción.
- Publicación: verificada (ver abajo).

### Verificación de publicación (Grokbot)

- Commit: `bc0c2b2`. Vercel: «Vercel – quepia-web» success (22/12, 10:24 ART) y «Vercel – quepia-mcp» success (22/12, 10:22 ART).
- Workflow IndexNow: run 51068797000 (deploy de quepia-web, 22/12, 10:24 ART) success; run 51068233586 (quepia-mcp) skipped.
- 23/12, ~10:27 ART: `/servicios/gestion-de-redes-sociales` HTTP 200 con `BreadcrumbList` de 3 niveles (Inicio / Servicios → `/servicios` / página) y `/trabajos/hotel-bahia-norte-social-media-6aea1c25-87db-4cc6-be7c-896f9df366c5` HTTP 200 con `BreadcrumbList` de 3 niveles (Inicio / Trabajos → `/trabajos` / página).
- Resultado: publicado y vigente; sin revert.

## 2026-12-23 — Grokbot — Datos estructurados WebSite en la home para nombre de sitio y grafo de entidad

- Autor: Grokbot. Fecha: 2026-12-23 (hora de Córdoba, ART).
- Alcance: nuevo bloque JSON-LD `WebSite` en la página de inicio (`https://quepia.com`). Metadatos, textos visibles, diseño, URLs, sitemap y demás páginas sin cambios.
- Evidencia / motivo: en vivo (23/12, ~10:28 ART) la home emitía únicamente el bloque `LocalBusiness` / `ProfessionalService` del layout raíz y no incluía datos estructurados `WebSite` en la raíz del dominio (solo aparecía una referencia parcial dentro de `isPartOf` en `/privacidad`). Google Search Central recomienda declarar `WebSite` en la página de inicio con `name`, `alternateName` y `url` para mostrar de forma consistente el nombre de marca en los resultados de búsqueda, y conectar la entidad del sitio con `#organization` ayuda a buscadores y asistentes de IA.
- Cambio: se agrega `JsonLd` en `app/page.tsx` con `@type: 'WebSite'`, `@id: 'https://quepia.com/#website'`, `url: 'https://quepia.com'`, `name: 'Quepia - Consultora Creativa'`, `alternateName: ['Quepia', 'Quepia Consultora']`, `inLanguage: 'es-AR'` y `publisher: { '@id': 'https://quepia.com/#organization' }`.
- Archivos: `app/page.tsx`.
- Validación: Node 22.24.0, `pnpm install --frozen-lockfile`, `eslint app/page.tsx` sin errores ni advertencias, `tsc --noEmit` y `pnpm build` correctos con `NODE_USE_ENV_PROXY=1` contra un mock vacío de Supabase en `127.0.0.1` (sin credenciales). HTML generado (`.next/server/app/index.html`): contiene `"@type":"WebSite"`, `"@id":"https://quepia.com/#website"` y referencia a `https://quepia.com/#organization`.
- Publicación: verificada (ver abajo).

### Verificación de publicación (Grokbot)

- Commit: `f282380`. Vercel: «Vercel – quepia-web» success (23/12, 10:34 ART) y «Vercel – quepia-mcp» success (23/12, 10:32 ART).
- Workflow IndexNow: run 51345236865 (deploy de quepia-web, 23/12, 10:34 ART) success; run 51344731529 (quepia-mcp) skipped.
- 24/12, ~10:20 ART: `https://quepia.com/` HTTP 200 con ambos bloques JSON-LD (`LocalBusiness`/`ProfessionalService` `@id: https://quepia.com/#organization` y `WebSite` `@id: https://quepia.com/#website`).
- Resultado: publicado y vigente; sin revert.

## 2026-12-24 — Grokbot — Datos estructurados Service y FAQPage, resumen local y enlaces por rubro en /valle-de-punilla

- Autor: Grokbot. Fecha: 2026-12-24 (hora de Córdoba, ART).
- Alcance: página local `/valle-de-punilla` (metadatos alineados con `localMetadata`, resumen introductorio, datos estructurados `Service` con `areaServed` y `FAQPage` con 4 preguntas frecuentes, enlaces internos a los 3 rubros y corrección del filtro de ciudad `bialet` en `LocationPage`). URLs, H1, title, sitemap y el resto de las páginas sin cambios.
- Evidencia / motivo: en vivo (24/12, ~10:20 ART) `/valle-de-punilla` emitía solo `LocalBusiness` y `BreadcrumbList`, mientras `/villa-carlos-paz` y `/cordoba` ya contaban con resumen local, `Service` JSON-LD con área cubierta, sección «Contenido según tu rubro» (turismo y hotelería, inmobiliarias, gastronomía) y 4 preguntas frecuentes con `FAQPage` JSON-LD vía `lib/seo/local-search.ts`. Además, la meta description anterior de `/valle-de-punilla` omitía el servicio principal (gestión de redes sociales) y `LocationPage` tenía el typo `biaulet` en el matcher de localidades de Punilla.
- Cambio: se suma la entrada `valle-de-punilla` en `lib/seo/local-search.ts` (description de 146 caracteres con gestión de redes sociales, summary con localidades del valle, `area` `AdministrativeArea` «Valle de Punilla» dentro de Provincia de Córdoba y 4 FAQs sin precios ni clientes), se actualiza `getLocalSearch` para devolverla, se migra `app/valle-de-punilla/page.tsx` a `localMetadata('valle-de-punilla', item.title)` (manteniendo el mismo title de 58 caracteres con marca y canonical) y se corrige `biaulet` → `bialet` en `components/seo/LocationPage.tsx`.
- Archivos: `lib/seo/local-search.ts`, `app/valle-de-punilla/page.tsx`, `components/seo/LocationPage.tsx`.
- Validación: Node 22.24.0, `pnpm exec eslint` sobre los 3 archivos sin errores ni advertencias, `pnpm exec tsc --noEmit` y `pnpm build` correctos con `NODE_USE_ENV_PROXY=1` contra un mock vacío de Supabase en `127.0.0.1` (sin credenciales). HTML generado (`.next/server/app/valle-de-punilla.html`): title de 58 caracteres, description de 146 caracteres, bloques JSON-LD `LocalBusiness+ProfessionalService`, `BreadcrumbList`, `Service` (`@id: https://quepia.com/valle-de-punilla#services`) y `FAQPage` (4 preguntas), sección «Contenido según tu rubro» y «Preguntas frecuentes».
- Publicación: verificada (ver abajo).

### Verificación de publicación (Grokbot)

- Commit: `64eb945`. Vercel: «Vercel – quepia-web» success (24/12, 10:26 ART) y «Vercel – quepia-mcp» success (24/12, 10:27 ART).
- Workflow IndexNow: run 51594569757 (deploy de quepia-web, 24/12, 10:26 ART) success; run 51594638370 (quepia-mcp) skipped.
- 25/12, ~10:28 ART: `https://quepia.com/valle-de-punilla` HTTP 200, title de 58 caracteres («Diseño, fotografía y video en el Valle de Punilla | Quepia»), description de 146 caracteres, bloques JSON-LD `LocalBusiness/ProfessionalService`, `BreadcrumbList`, `Service` (`@id: https://quepia.com/valle-de-punilla#services`) y `FAQPage`, sección «Contenido según tu rubro» y «Preguntas frecuentes».
- Resultado: publicado y vigente; sin revert.

## 2026-12-25 — Grokbot — Datos estructurados Service y FAQPage, preguntas frecuentes y enlace a /valle-de-punilla en /rubros/*

- Autor: Grokbot. Fecha: 2026-12-25 (hora de Córdoba, ART).
- Alcance: las 3 páginas de rubro (`/rubros/turismo-y-hoteleria`, `/rubros/inmobiliarias` y `/rubros/gastronomia`). Se suma el bloque JSON-LD `Service` (vinculado desde `WebPage.mainEntity`), 4 preguntas frecuentes por rubro con `FAQPage` JSON-LD vía `<Faq />`, y el enlace interno a `/valle-de-punilla` en la sección «Dónde trabajamos». URLs, titles, descriptions, H1, galerías, casos y sitemap sin cambios.
- Evidencia / motivo: las 3 páginas locales (`/villa-carlos-paz`, `/cordoba` y `/valle-de-punilla`) ya contaban con datos estructurados `Service` y `FAQPage` más enlaces cruzados a los 3 rubros, pero las 3 páginas `/rubros/*` emitían solo un `WebPage` genérico sin `Service` ni `FAQPage`, y su sección «Dónde trabajamos» enlazaba únicamente a `/villa-carlos-paz` y `/cordoba` (omitiendo `/valle-de-punilla`). Sumar `Service` con `audience` y `areaServed`, preguntas frecuentes concretas por rubro (sin precios, sin clientes, aclarando que no se gestiona publicidad paga y que la respuesta a comentarios/mensajes es opcional con automatizaciones) y el enlace recíproco a `/valle-de-punilla` mejora la comprensión por buscadores y asistentes de IA y cierra el grafo interno zona ↔ rubro.
- Cambio: se agregan `audience` y `faqs` (4 preguntas cada uno) a las 3 entradas de `industries` en `lib/seo/landing-pages.ts`; en `app/rubros/[slug]/page.tsx` se vincula `WebPage.mainEntity` a `#services`, se emite JSON-LD `Service` con `provider`, `areaServed`, `audience` y `serviceType`, se renderiza `<Faq items={item.faqs} />` y se suma el enlace a `/valle-de-punilla` en «Dónde trabajamos».
- Archivos: `lib/seo/landing-pages.ts`, `app/rubros/[slug]/page.tsx`, `docs/seo/change-log.md`.
- Validación: Node v24.24.0 / pnpm 10.32.1 (entorno del box; Vercel compila con Node 22.x), `pnpm exec eslint` sobre los 2 archivos de código sin errores ni advertencias, `pnpm exec tsc --noEmit` y `pnpm build` correctos con `NODE_USE_ENV_PROXY=1` contra un mock vacío de Supabase en `127.0.0.1` (sin credenciales). HTML generado (`.next/server/app/rubros/{turismo-y-hoteleria,inmobiliarias,gastronomia}.html`): bloques JSON-LD `WebPage`, `Service` (`#services`) y `FAQPage` (4 preguntas), sección «Preguntas frecuentes» y enlace a `/valle-de-punilla` presentes en las 3 páginas.
- Publicación: verificada (ver abajo).

### Verificación de publicación (Grokbot)

- Commit: `1ba07e7`. Vercel: «Vercel – quepia-web» success (25/12, 10:35 ART) y «Vercel – quepia-mcp» success (25/12, 10:35 ART).
- Workflow IndexNow: run 51793238094 (deploy de quepia-web, 25/12, 10:35 ART) success; run 51793290121 (quepia-mcp) skipped.
- 28/12, ~10:25 ART: `/rubros/turismo-y-hoteleria`, `/rubros/inmobiliarias` y `/rubros/gastronomia` HTTP 200 con bloques JSON-LD `WebPage`, `Service` (con `BusinessAudience`) y `FAQPage`; las 36 URLs del sitemap responden HTTP 200.
- Resultado: publicado y vigente; sin revert.

## 2026-12-28 — Grokbot — Páginas vinculadas al WebSite (#website) con isPartOf en el JSON-LD

- Autor: Grokbot. Fecha: 2026-12-28 (hora de Córdoba, ART).
- Alcance: solo datos estructurados de 6 plantillas: `/contacto` (`ContactPage`), `/precios` (`WebPage`), `/privacidad` (`WebPage`), `/sobre-nosotros` (`AboutPage`), `/trabajos` (`CollectionPage`) y `/rubros/*` (`WebPage`). Se agrega `isPartOf: { "@id": "https://quepia.com/#website" }`. Textos visibles, metadata, titles, descriptions, URLs y sitemap sin cambios.
- Evidencia / motivo: desde `f282380` (23/12) la home publica el nodo `WebSite` con `@id: https://quepia.com/#website` y nombre «Quepia - Consultora Creativa», pero ninguna página interna lo referenciaba, y `/privacidad` declaraba en línea un `WebSite` sin `@id` con nombre «Quepia» (inconsistente con el nombre oficial). Vincular cada página al mismo nodo cierra el grafo de entidad (página → sitio → organización) que usan Google y los asistentes de IA para atribuir las páginas a la marca.
- Cambio: una propiedad `isPartOf` por objeto JSON-LD; en `/privacidad` reemplaza el `WebSite` en línea.
- Archivos: `app/contacto/page.tsx`, `app/precios/page.tsx`, `app/privacidad/page.tsx`, `app/sobre-nosotros/page.tsx`, `app/trabajos/page.tsx`, `app/rubros/[slug]/page.tsx`, `docs/seo/change-log.md`.
- Validación: Node v24.24.0 / pnpm 10.32.1 (entorno del box; Vercel compila con Node 22.x), `pnpm exec eslint` sobre los 6 archivos sin errores ni advertencias, `pnpm exec tsc --noEmit` y `pnpm build` correctos con `NODE_USE_ENV_PROXY=1` contra un mock vacío de Supabase en `127.0.0.1` (sin credenciales). HTML generado de contacto, precios, privacidad, sobre-nosotros y los 3 rubros con `"isPartOf":{"@id":"https://quepia.com/#website"}` (`/trabajos` es dinámica: se verifica en vivo).
- Publicación: verificada (ver abajo).

### Verificación de publicación (Grokbot)

- Commit: `11a48fc`. Vercel: «Vercel – quepia-web» success (28/12, 10:25 ART) y «Vercel – quepia-mcp» success (28/12, 10:26 ART).
- Workflow IndexNow: run 52304480083 (28/12, 10:25 ART) success; run 52304557244 (28/12, 10:26 ART) skipped.
- 29/12, 10:22 ART: `/contacto`, `/precios`, `/privacidad`, `/sobre-nosotros`, `/trabajos`, `/rubros/turismo-y-hoteleria`, `/rubros/inmobiliarias` y `/rubros/gastronomia` HTTP 200, las 8 con `isPartOf` → `https://quepia.com/#website` en su JSON-LD. Las 36 URLs del sitemap respondieron HTTP 200 en la revisión previa.
- Resultado: publicado y vigente; sin revert.

## 2026-12-29 — Grokbot — Meta descriptions de casos sin palabras cortadas (SEO-35)

- Autor: Grokbot. Fecha: 2026-12-29 (hora de Córdoba, ART).
- Alcance: meta description, `og:description` y `twitter:description` de `/trabajos/<slug>` cuando la descripción del proyecto supera los 160 caracteres. Se conservan las descriptions de hasta 160 caracteres, el texto alternativo por falta de descripción, titles, contenido visible, JSON-LD, URLs y sitemap.
- Evidencia / motivo: en vivo (29/12, ~10:20 ART), `app/trabajos/[slug]/page.tsx` cortaba la descripción con `slice(0, 160)`. En 2 de los 16 casos terminaba a mitad de palabra: fotografía arquitectónica («…para comunicación profesion») y Rohi Sommiers («…web y canales pr»). Los otros 14 casos no cambiaban. Es el mismo problema que SEO-05 corrigió en rubros y zonas.
- Cambio: función `projectMetaDescription`, que normaliza espacios en los textos largos, conserva oraciones completas (hasta 160 caracteres, o hasta 165 si la primera oración completa solo supera el límite por poco) y, si no hay una oración adecuada, corta entre palabras, quita conectores finales y agrega «…». Fotografía arquitectónica queda con la oración completa (163 caracteres); Rohi Sommiers, con 158 caracteres terminados en «…».
- Archivos: `app/trabajos/[slug]/page.tsx`, `docs/seo/change-log.md`.
- Validación: Node 22.23.3, `pnpm exec eslint` sobre el archivo tocado sin errores ni advertencias, `pnpm exec tsc --noEmit` y `pnpm build` correctos (solo advertencias previas del build), con `NODE_USE_ENV_PROXY=1` contra un mock de Supabase en `127.0.0.1` cargado con los datos públicos de los casos (sin credenciales). Prueba de la función con los 16 casos y casos límite. Servidor local de producción: los 2 casos responden HTTP 200 con las descriptions nuevas e iguales en meta, Open Graph y Twitter.
- Publicación: verificada (ver abajo).

### Verificación de publicación (Grokbot)

- Commit: `68d93cf`. Vercel: «Vercel – quepia-web» success (29/12, 10:25 ART). Workflow IndexNow: run 52530211135 (29/12, 10:25 ART) success.
- 29/12, 10:25 ART y 30/12, ~10:30 ART: los casos de fotografía arquitectónica y Rohi Sommiers responden HTTP 200 con la meta description nueva, igual en `og:description` y `twitter:description`, sin palabras cortadas. Las 36 URLs del sitemap responden HTTP 200 (30/12); los otros 14 casos conservan su description.
- Resultado: publicado y vigente; sin revert.

## 2026-12-30 — Grokbot — Casos (/trabajos/<slug>) vinculados al WebSite en su JSON-LD

- Autor: Grokbot. Fecha: 2026-12-30 (hora de Córdoba, ART).
- Alcance: solo el objeto `CreativeWork` del JSON-LD de `/trabajos/<slug>` (16 casos). Se agregan `@id` (`https://quepia.com/trabajos/<slug>#work`), `mainEntityOfPage` (la URL del caso), `isPartOf: { "@id": "https://quepia.com/#website" }` e `inLanguage: "es-AR"`. Textos visibles, metadata, titles, descriptions, URLs y sitemap sin cambios.
- Evidencia / motivo: en vivo (30/12, ~10:30 ART), el `CreativeWork` de los 16 casos no tenía `@id` ni relación con el sitio, aunque desde `11a48fc` (28/12) /trabajos, /contacto, /precios, /privacidad, /sobre-nosotros y /rubros/* apuntan con `isPartOf` al nodo `WebSite` de la home. Los casos son la evidencia del portfolio: vincularlos al mismo grafo (caso → sitio → organización, que ya tenían vía `creator`) ayuda a Google y a los asistentes de IA a atribuir cada trabajo a «Quepia - Consultora Creativa». Es la continuación de `11a48fc`.
- Cambio: cuatro propiedades nuevas en el `CreativeWork`; el resto del objeto queda igual.
- Archivos: `app/trabajos/[slug]/page.tsx`, `docs/seo/change-log.md`.
- Validación: Node 22.24.0, `pnpm install --frozen-lockfile`, `pnpm exec eslint` sobre el archivo tocado sin errores ni advertencias, `pnpm build` correcto y `pnpm exec tsc --noEmit` correcto (después del build, que regenera `.next/types`), con `NODE_USE_ENV_PROXY=1` contra un mock vacío de Supabase en `127.0.0.1` (sin credenciales). Los casos son dinámicos: se verifican en vivo.
- Publicación: verificada (ver abajo).

### Verificación de publicación (Grokbot)

- Commit: `f61062a`. Vercel: «Vercel – quepia-web» success (30/12, 10:28 ART) y «Vercel – quepia-mcp» success (30/12, 10:26 ART).
- Workflow IndexNow: run 52759943892 (deploy de quepia-web, 30/12, 10:28 ART) success; run 52759609303 (quepia-mcp, 30/12, 10:26 ART) skipped.
- 30/12, 10:29 ART y 31/12, ~10:29 ART: los 16 casos `/trabajos/<slug>` responden HTTP 200 con `@id`, `mainEntityOfPage`, `isPartOf` → `https://quepia.com/#website` e `inLanguage: "es-AR"` en su `CreativeWork`. Las 36 URLs del sitemap responden HTTP 200 en la revisión del 31/12.
- Resultado: publicado y vigente; sin revert.

## 2026-12-31 — Grokbot — Páginas de servicio vinculadas al WebSite en su JSON-LD (WebPage)

- Autor: Grokbot. Fecha: 2026-12-31 (hora de Córdoba, ART).
- Alcance: solo datos estructurados de las 7 páginas `/servicios/<slug>`, empezando por gestión de redes sociales. Se agrega un bloque `WebPage`. Textos visibles, metadata, titles, descriptions, bloques existentes `Service`, `FAQPage` y `BreadcrumbList`, URLs y sitemap sin cambios.
- Evidencia / motivo: en vivo (31/12, ~10:28 ART), las 7 páginas de servicio describían el servicio con `Service` y su proveedor, pero no tenían un nodo de página ni relación con el nodo `WebSite` de la home. /rubros/* ya emite un `WebPage` con `isPartOf` y `mainEntity`, y los casos quedaron vinculados el 30/12. Vincular las páginas de los servicios, en primer lugar la de gestión de redes sociales, al mismo grafo ayuda a Google y a los asistentes de IA a reconocer el idioma y la pertenencia de cada página a «Quepia - Consultora Creativa». Continúa `11a48fc` y `f61062a`; los ítems restantes del backlog requieren datos o aprobación de la usuaria o exceden una mejora chica.
- Cambio: bloque `WebPage` con `@id` (`<url>#webpage`), `url`, `name` y `description` (los mismos de la página), `isPartOf: { "@id": "https://quepia.com/#website" }`, `about: { "@id": "https://quepia.com/#organization" }`, `mainEntity: { "@id": "<url>#service" }` e `inLanguage: "es-AR"`.
- Archivos: `app/servicios/[slug]/page.tsx`, `docs/seo/change-log.md`.
- Validación: Node 22.23.3, `pnpm install --frozen-lockfile`, `pnpm exec eslint` sobre el archivo tocado sin errores ni advertencias, `pnpm build` correcto y `pnpm exec tsc --noEmit` correcto (después del build), con `NODE_USE_ENV_PROXY=1` contra un mock vacío de Supabase en `127.0.0.1` (sin credenciales). HTML generado de los 7 servicios con el `WebPage` nuevo y los bloques `Service` y `FAQPage` conservados.
- Publicación: verificada (ver abajo).

### Verificación de publicación (Grokbot)

- Commit: `531cc94`. Vercel: «Vercel – quepia-web» success (31/12, 10:34 ART) y «Vercel – quepia-mcp» success (31/12, 10:32 ART).
- Workflow IndexNow: run 52974089106 (deploy de quepia-web, 31/12, 10:35 ART) success; run 52973728497 (quepia-mcp, 31/12, 10:32 ART) skipped.
- 01/01, ~10:26 ART: las 7 páginas `/servicios/<slug>` del sitemap responden HTTP 200 con el `WebPage` `<url>#webpage` (referenciado también desde su `mainEntity`).
- Resultado: publicado y vigente; sin revert.

## 2027-01-01 — Grokbot — Páginas de zona vinculadas al WebSite en su JSON-LD (WebPage)

- Autor: Grokbot. Fecha: 2027-01-01 (hora de Córdoba, ART).
- Alcance: solo datos estructurados de las 3 páginas de zona (`/villa-carlos-paz`, `/cordoba`, `/valle-de-punilla`). Se agrega un bloque `WebPage`. Textos visibles, metadata, titles, descriptions, bloques existentes `Service` (`#services`), `FAQPage` y `BreadcrumbList`, URLs y sitemap sin cambios.
- Evidencia / motivo: en vivo (01/01, ~10:24 ART), las 3 zonas emitían un `Service` local con proveedor, pero ningún nodo de página ni relación con el `WebSite` de la home, a diferencia de /rubros/*, los casos (30/12) y los servicios (31/12). Son las landings de búsquedas locales («agencia de comunicación en Villa Carlos Paz», «gestión de redes sociales Córdoba / Punilla»): vincularlas al mismo grafo ayuda a Google y a los asistentes de IA a atribuirlas a «Quepia - Consultora Creativa» y a reconocer su idioma. Continúa `f61062a` y `531cc94`.
- Cambio: bloque `WebPage` con `@id` (`https://quepia.com/<zona>#webpage`), `url`, `name` (el H1), `description` (la meta description de la zona), `isPartOf: { "@id": "https://quepia.com/#website" }`, `about: { "@id": "https://quepia.com/#organization" }`, `mainEntity: { "@id": "https://quepia.com/<zona>#services" }` e `inLanguage: "es-AR"`. Se emite solo cuando la zona tiene datos locales, igual que el `Service`.
- Archivos: `components/seo/LocationPage.tsx`, `docs/seo/change-log.md`.
- Validación: Node 22.24.0, `pnpm install --frozen-lockfile`, `pnpm exec eslint` sobre el archivo tocado sin errores ni advertencias, `pnpm build` correcto y `pnpm exec tsc --noEmit` correcto (después del build), con `NODE_USE_ENV_PROXY=1` contra un mock vacío de Supabase en `127.0.0.1` (sin credenciales). HTML generado de las 3 zonas con el `WebPage` nuevo y el `Service` `#services` conservado.
- Publicación: pendiente de verificación (próximo commit de Grokbot).
