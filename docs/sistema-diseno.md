# Diseño de /sistema

Estilo: herramienta de trabajo tipo Linear. Plano, denso, legible. El color señala, no decora. Sigue el Manual de marca V2 de Quepia.

## Color
Solo tokens `sys-*` (cambian con el tema; valores en `app/globals.css`).

| Token | Uso |
|---|---|
| `strong` / `soft` / `dim` | título y dato / texto / etiqueta y ayuda |
| `column` | fondo de listas, tablas y campos |
| `card` / `hover` | elemento sobre `column` / al pasar el mouse |
| `panel` | ventanas y menús |
| `line` | separadores y bordes |
| `accent` + `on` | acción principal, foco, enlace. Cian en oscuro, magenta en claro |
| `danger` / `warn` / `ok` | vencido o error / atención / hecho |

- Un solo botón `accent` lleno por pantalla o ventana.
- Color de estado: en el texto o el número, y solo si hace falta actuar. Un 0 no va en rojo ni en amarillo.
- Colores de datos (categorías, series, proyecto): se conservan como punto de 8 px o en el gráfico, nunca como fondo de tarjeta.
- Nada de `text-white`, `bg-black/…`, `#hex`, `amber-400`, etc. Excepción: texto sobre una foto (`text-[#fff]` sobre `bg-black/70`).

## Tipografía
Work Sans. 20 px título de pantalla, 15 título de ventana, 13 texto y títulos de sección (semibold), 12 etiquetas. Mínimo 11. Números con `tabular-nums`. Nada en MAYÚSCULAS espaciadas ni `font-mono` salvo código.

## Forma
- `components/sistema/ui.tsx`: `Page`, `PageHeader`, `Section`, `Stats`, `Button`, `IconButton`, `Field`, `INPUT`, `Segmented`, `TabBar`, `Status`, `EmptyState`, `Loading`, `Modal`, `SURFACE`, `ROW`. Menús: `BoardPopover` en `quepia/board-popover.tsx`.
- Radio 6 a 8 px. Sin cajas dentro de cajas: secciones con aire y una línea.
- Las listas son filas en una superficie, no una tarjeta por elemento.
- Alineado a la izquierda; las cifras, a la derecha.

## No va
Barras o bordes laterales de color, degradados, brillos, `backdrop-blur`, sombras de color, íconos en cuadraditos de color, tarjetas que se levantan, pastillas de estado de color, íconos decorativos al lado de cada título, animaciones de entrada.

## Uso
- Lo que se necesita siempre está a la vista. Lo ocasional, en un menú «⋯». Nada depende solo del hover.
- Vacío, cargando y error: siempre resueltos. El vacío dice qué hacer.
- Celular (390 px): sin desborde horizontal de la página, botones de 40 px o más. Las tablas anchas se desplazan dentro de su superficie o pasan a filas.
- Foco visible, `aria-label` en botones de ícono, contraste 4,5 a 1.
- Textos en español rioplatense, cortos y con tildes.
