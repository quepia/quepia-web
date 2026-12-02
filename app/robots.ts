import { MetadataRoute } from 'next';

const allow = [
  '/',
  '/api/ai/content-copilot/media/',
];

const disallow = [
  '/oauth',
  '/contacto/enviar',
  '/sistema',
  '/cliente',
  '/cliente/',
  '/propuesta',
  '/propuesta/',
  '/review',
  '/review/',
  '/auth',
  '/auth/',
  '/api',
  '/api/',
];

// Buscadores y asistentes de IA permitidos de forma explícita. Un grupo propio
// reemplaza al de '*' para ese bot, por eso repite los mismos allow/disallow.
const aiSearchBots = [
  'OAI-SearchBot',
  'ChatGPT-User',
  'GPTBot',
  'PerplexityBot',
  'Perplexity-User',
  'ClaudeBot',
  'Claude-SearchBot',
  'Claude-User',
  'Google-Extended',
  'Applebot-Extended',
  'Bingbot',
];

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      { userAgent: '*', allow, disallow },
      { userAgent: aiSearchBots, allow, disallow },
    ],
    sitemap: 'https://quepia.com/sitemap.xml',
  };
}
