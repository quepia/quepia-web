/** @type {import('tailwindcss').Config} */
module.exports = {
    content: [
        './app/**/*.{js,ts,jsx,tsx,mdx}',
        './components/**/*.{js,ts,jsx,tsx,mdx}',
        './lib/**/*.{js,ts,jsx,tsx,mdx}',
    ],
    theme: {
        extend: {
            colors: {
                background: 'var(--background)',
                foreground: 'var(--foreground)',
                'quepia-purple': 'var(--quepia-purple)',
                'quepia-cyan': 'var(--quepia-cyan)',
                'quepia-dark': 'var(--quepia-dark)',
                'quepia-gray': 'var(--quepia-gray)',
                'quepia-magenta': 'var(--quepia-magenta)',
                // Tablero de /sistema: cambian solos con el tema (ver globals.css).
                sys: Object.fromEntries(
                    ['column', 'card', 'hover', 'panel', 'line', 'strong', 'soft', 'dim', 'danger', 'warn', 'ok', 'accent', 'on']
                        .map((name) => [name, `rgb(var(--sys-${name}) / <alpha-value>)`])
                ),
            },
            fontFamily: {
                sans: ['var(--font-sans)', '-apple-system', 'BlinkMacSystemFont', 'sans-serif'],
                display: ['var(--font-display)', '-apple-system', 'BlinkMacSystemFont', 'sans-serif'],
            },
        },
    },
    plugins: [],
};
