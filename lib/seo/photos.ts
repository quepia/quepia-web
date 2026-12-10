// Galerías de fotos de clientes alojadas en el sitio (public/casos/<cliente>/).
export type Photo = { src: string; width: number; height: number; alt: string; caption: string };
export type PhotoGroup = { id: string; client: string; credit: string; photos: Photo[] };

const h = (src: string, alt: string, caption: string): Photo => ({ src, width: 1600, height: 1067, alt, caption });
const v = (src: string, alt: string, caption: string): Photo => ({ src, width: 1067, height: 1600, alt, caption });

export const carinaPhotos: PhotoGroup = {
  id: 'carina-m-propiedades',
  client: 'Carina M Propiedades',
  credit: 'Carina M Propiedades · Villa Santa Cruz del Lago',
  photos: [
    h('/casos/carina-m-propiedades/complejo-santa-cruz-del-lago-02.webp', 'Pileta del complejo con solárium y vista a las sierras de Villa Santa Cruz del Lago', 'Pileta con vista a las sierras'),
    h('/casos/carina-m-propiedades/complejo-santa-cruz-del-lago-41.webp', 'Pileta con cascada y cielo con nubes en un complejo de Villa Santa Cruz del Lago', 'Pileta con cascada'),
    h('/casos/carina-m-propiedades/complejo-santa-cruz-del-lago-15.webp', 'Detalle de la cascada de piedra sobre la pileta del complejo', 'Detalle de la cascada'),
    h('/casos/carina-m-propiedades/complejo-santa-cruz-del-lago-13.webp', 'Dormitorio con dos camas preparadas y luz cálida en uno de los departamentos', 'Dormitorio'),
    h('/casos/carina-m-propiedades/complejo-santa-cruz-del-lago-26.webp', 'Comedor con mesa redonda y cocina integrada en uno de los departamentos', 'Comedor y cocina'),
    h('/casos/carina-m-propiedades/complejo-santa-cruz-del-lago-19.webp', 'Galería con mesa y sillas de exterior frente a uno de los departamentos', 'Galería exterior'),
  ],
};

export const riberaPhotos: PhotoGroup = {
  id: 'camping-la-ribera',
  client: 'Camping La Ribera',
  credit: 'Camping La Ribera · Villa Carlos Paz',
  photos: [
    h('/casos/camping-la-ribera/camping-la-ribera-9.webp', 'Frente del edificio de Camping La Ribera con sombrillas de paja y cerco rojo', 'El frente del camping'),
    h('/casos/camping-la-ribera/camping-la-ribera-47.webp', 'Sombrillas de paja con mesas y sillas rojas en el parque de Camping La Ribera', 'Sombrillas y mesas en el parque'),
    v('/casos/camping-la-ribera/camping-la-ribera-43.webp', 'Sombrilla de paja con mesa y sillas rojas bajo un cielo con nubes en Camping La Ribera', 'Mesas a la sombra'),
    v('/casos/camping-la-ribera/camping-la-ribera-50.webp', 'Fila de sombrillas de paja con mesas junto al cerco rojo de Camping La Ribera', 'Zona de mesas'),
    h('/casos/camping-la-ribera/camping-la-ribera-55.webp', 'Parque con césped y sombrillas de paja frente al edificio de Camping La Ribera', 'Parque y edificio'),
    h('/casos/camping-la-ribera/camping-la-ribera-62.webp', 'Edificio de dos plantas de Camping La Ribera entre árboles', 'Edificio de alojamiento'),
  ],
};

const w = (src: string, alt: string, caption: string): Photo => ({ src, width: 1600, height: 900, alt, caption });

export const laFugaPhotos: PhotoGroup = {
  id: 'la-fuga',
  client: 'La Fuga Artículos de Limpieza',
  credit: 'La Fuga Artículos de Limpieza · manual de marca',
  photos: [
    w('/casos/la-fuga/manual-de-marca-05.webp', 'Página del manual de marca de La Fuga con la trama del logotipo en rosa, azul y blanco', 'Trama de marca'),
    w('/casos/la-fuga/manual-de-marca-08.webp', 'Página del manual de marca de La Fuga con la cartelería aplicada en el frente del local', 'Cartelería en el local'),
    w('/casos/la-fuga/manual-de-marca-11.webp', 'Página del manual de marca de La Fuga con folleto y tarjetas personales', 'Folletería'),
    w('/casos/la-fuga/manual-de-marca-14.webp', 'Página del manual de marca de La Fuga con remeras rosa y azul con el isotipo', 'Indumentaria'),
  ],
};
