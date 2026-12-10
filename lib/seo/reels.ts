// Reels de clientes alojados en el propio sitio (public/reels/<código>.mp4 y .webp).
// El código es el del reel original en Instagram; se usa para el enlace «Ver en Instagram».
export type Reel = {
  code: string;
  /** Texto corto debajo del video. */
  caption: string;
  /** Descripción accesible (alt/aria y VideoObject). */
  description: string;
  /** Cuenta de Instagram que lo publicó (sin @). */
  account: string;
  /** Fecha de publicación (AAAA-MM-DD). */
  date: string;
  /** Duración en segundos, redondeada. */
  seconds: number;
  /** true si el archivo se publica sin audio (la pista original lleva música con derechos). */
  silent?: boolean;
};

export type ReelGroup = { id: string; client: string; credit: string; reels: Reel[] };

export const silvestreReels: ReelGroup = {
  id: 'silvestre',
  client: 'Silvestre PizzaMadre',
  credit: 'Silvestre PizzaMadre · Villa Carlos Paz',
  reels: [
    { code: 'DfHqS08Ni11', caption: 'La apertura del local', description: 'Apertura de Silvestre PizzaMadre: la fachada del local en José Hernández 90, Villa Carlos Paz', account: 'silvestre_pizzamadre', date: '2026-10-30', seconds: 26, silent: true },
    { code: 'DfXP9muBWuT', caption: 'Pizza de masa madre, recién hecha', description: 'Primer plano de una pizza de masa madre recién horneada, cortada en Silvestre PizzaMadre', account: 'silvestre_pizzamadre', date: '2026-11-05', seconds: 27 },
    { code: 'DfuwA_evUb6', caption: 'Clientes probando pizzas y panes', description: 'Clientes probando las pizzas y los panes de Silvestre PizzaMadre dentro del local', account: 'silvestre_pizzamadre', date: '2026-11-14', seconds: 34 },
  ],
};

export const propiedadesReels: ReelGroup = {
  id: 'propiedades',
  client: 'Inmobiliarias de Villa Carlos Paz',
  credit: 'Noe García Roñoni Inmobiliaria y Carina M Propiedades',
  reels: [
    { code: 'DdEVJ2BhrAn', caption: 'Departamento céntrico con tomas de dron · Noe García Roñoni', description: 'Recorrido por un departamento de un dormitorio con cochera en zona central, con tomas aéreas de dron, para Noe García Roñoni Inmobiliaria', account: 'noegarciarononiinmobiliaria', date: '2026-09-09', seconds: 45, silent: true },
    { code: 'DbuH3P9y8bn', caption: 'Departamento de dos dormitorios · Noe García Roñoni', description: 'Recorrido por un departamento de dos dormitorios con balcón al frente en Villa Carlos Paz, para Noe García Roñoni Inmobiliaria', account: 'noegarciarononiinmobiliaria', date: '2026-08-06', seconds: 54 },
    { code: 'DgpXL9xyKRL', caption: 'Complejo con pileta en las sierras · Carina M Propiedades', description: 'Complejo de tres departamentos con pileta, quincho y vistas a las sierras en Villa Santa Cruz del Lago, para Carina M Propiedades', account: 'c.malamudpropiedades', date: '2026-12-07', seconds: 38 },
  ],
};

export const egresadosReels: ReelGroup = {
  id: 'egresados',
  client: 'Nueva Generación Turismo',
  credit: 'Nueva Generación Turismo Estudiantil · viajes de egresados',
  reels: [
    { code: 'Dc_i6UstpZf', caption: 'Nueva Generación desde adentro', description: 'Egresados de viaje con Nueva Generación Turismo: risas, amigos y experiencias', account: 'nuevageneracion.turismo', date: '2026-09-07', seconds: 30 },
    { code: 'Dd2WbFAM_gI', caption: 'Cataratas: parque acuático y aventura', description: 'Viaje educativo a Cataratas con Nueva Generación Turismo: parque acuático, naturaleza y grupo de estudiantes', account: 'nuevageneracion.turismo', date: '2026-09-28', seconds: 31 },
    { code: 'DdXfluhpFbx', caption: 'Fiesta en silencio en Carlos Paz', description: 'Fiesta en silencio durante un viaje de egresados a Villa Carlos Paz con Nueva Generación Turismo', account: 'nuevageneracion.turismo', date: '2026-09-16', seconds: 43 },
    { code: 'DdlxqQ2N-o5', caption: 'La Escuela Normal en las Cataratas', description: 'Estudiantes de la Escuela Normal en las Cataratas Argentinas durante un viaje con Nueva Generación Turismo', account: 'nuevageneracion.turismo', date: '2026-09-22', seconds: 31, silent: true },
    { code: 'DdckYgThoXW', caption: 'Cataratas contadas por los chicos', description: 'Estudiantes de la Escuela Normal cuentan cómo vivieron su viaje a Cataratas con Nueva Generación Turismo', account: 'nuevageneracion.turismo', date: '2026-09-18', seconds: 57 },
    { code: 'DdC1W_8pVGM', caption: 'Egresados en Pekos Multiparque', description: 'Viaje de egresados a Carlos Paz con Nueva Generación Turismo: visita a Pekos Multiparque', account: 'nuevageneracion.turismo', date: '2026-09-08', seconds: 47 },
  ],
};

export const bomberosReels: ReelGroup = {
  id: 'bomberos',
  client: 'Bomberos Voluntarios de Villa Carlos Paz',
  credit: 'Bomberos Voluntarios de Villa Carlos Paz',
  reels: [
    { code: 'DeiMspkjdXM', caption: 'Humor de cuartel: el gancho de humo', description: 'Pieza de humor sobre las bromas del cuartel a los cadetes, con el «gancho de humo», para Bomberos Voluntarios de Villa Carlos Paz', account: 'bomberosvillacarlospaz', date: '2026-10-15', seconds: 51 },
    { code: 'DcXBQRuvG_e', caption: 'Simulacro de incendio y rescate', description: 'Simulacro de incendio y rescate de Bomberos Voluntarios de Villa Carlos Paz en el Hotel La Cuesta', account: 'bomberosvillacarlospaz', date: '2026-08-22', seconds: 28 },
    { code: 'Dd4_Md7EYoX', caption: 'Acto por los 60 años del cuartel', description: 'Acto por los 60 años de Bomberos Voluntarios de Villa Carlos Paz', account: 'bomberosvillacarlospaz', date: '2026-09-29', seconds: 43 },
    { code: 'DdSZLpCCuNz', caption: 'El trabajo antes de la sirena', description: 'Mantenimiento de equipos y preparación del cuartel de Bomberos Voluntarios de Villa Carlos Paz en su 60.º aniversario', account: 'bomberosvillacarlospaz', date: '2026-09-14', seconds: 27 },
  ],
};
