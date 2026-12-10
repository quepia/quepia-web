import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  outputFileTracingIncludes: {
    "/api/ai/stories": ["./public/fonts/story/*"],
    "/api/internal/stories/process": ["./public/fonts/story/*"],
    // PDFKit loads built-in fonts dynamically; Next's tracer misses them.
    '/api/invoicing/**/pdf': [
      './node_modules/.pnpm/pdfkit@*/node_modules/pdfkit/js/standard-fonts/**/*',
      './node_modules/.pnpm/pdfkit@*/node_modules/pdfkit/js/data/**/*',
      './node_modules/pdfkit/js/standard-fonts/**/*',
      './node_modules/pdfkit/js/data/**/*',
    ],
    '/api/ai/content-copilot/media/[versionId]': [
      './vendor/ffmpeg*',
    ],
    '/api/zernio/publish': [
      './vendor/ffmpeg*',
    ],
  },
  async headers() {
    // Avoid custom security headers during local development,
    // they can interfere with Next dev asset delivery/hot reload.
    if (process.env.NODE_ENV !== 'production') {
      return [];
    }

    const contentSecurityPolicy = [
      "default-src 'self'",
      "base-uri 'self'",
      "font-src 'self' data: https://fonts.gstatic.com https://use.typekit.net https://p.typekit.net",
      "img-src 'self' data: blob: https:",
      "object-src 'none'",
      "script-src 'self' 'unsafe-inline' blob: https://connect.facebook.net https://www.googletagmanager.com",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://use.typekit.net https://p.typekit.net",
      "connect-src 'self' https://www.googleapis.com https://*.supabase.co https://*.supabase.com https://api.resend.com https://vitals.vercel-insights.com https://*.vercel-insights.com https://connect.facebook.net https://www.facebook.com https://www.googletagmanager.com https://www.google-analytics.com https://region1.google-analytics.com",
      "frame-ancestors 'self'",
      "form-action 'self'",
      'upgrade-insecure-requests',
    ].join('; ');

    const securityHeaders = [
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
      { key: 'X-XSS-Protection', value: '1; mode=block' },
      { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
      { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
      { key: 'Content-Security-Policy', value: contentSecurityPolicy },
    ];

    const noIndexHeader = { key: 'X-Robots-Tag', value: 'noindex, nofollow' };
    const mediaCacheHeader = {
      key: 'Cache-Control',
      value: 'public, max-age=604800, stale-while-revalidate=2592000',
    };

    return [
      {
        source: '/hero-bg.mp4',
        headers: [mediaCacheHeader],
      },
      {
        source: '/logo.png',
        headers: [mediaCacheHeader],
      },
      {
        source: '/Logo_Quepia.svg',
        headers: [mediaCacheHeader],
      },
      {
        source: '/og-image.jpg',
        headers: [mediaCacheHeader],
      },
      {
        source: '/images/:path*',
        headers: [mediaCacheHeader],
      },
      {
        source: '/reels/:path*',
        headers: [mediaCacheHeader],
      },
      {
        source: '/casos/:path*',
        headers: [mediaCacheHeader],
      },
      {
        source: '/:path*',
        headers: securityHeaders,
      },
      // Block indexing of private/internal routes
      {
        source: '/sistema/:path*',
        headers: [...securityHeaders, noIndexHeader],
      },
      {
        source: '/cliente/:path*',
        headers: [...securityHeaders, noIndexHeader],
      },
      {
        source: '/auth/:path*',
        headers: [...securityHeaders, noIndexHeader],
      },
      {
        source: '/propuesta/:path*',
        headers: [...securityHeaders, noIndexHeader],
      },
      {
        source: '/review/:path*',
        headers: [...securityHeaders, noIndexHeader],
      },
      {
        source: '/api/:path*',
        headers: [...securityHeaders, noIndexHeader],
      },
    ];
  },
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: '*.supabase.co',
        pathname: '/storage/v1/**',
      },
      {
        protocol: 'https',
        hostname: 'placehold.co',
      },
      {
        protocol: 'https',
        hostname: 'lh3.googleusercontent.com',
      },
    ],
  },
  transpilePackages: ['three', '@react-three/fiber', '@react-three/drei', '@react-three/rapier'],
  webpack: (config, { isServer }) => {
    // Handle WASM files (needed by @react-three/rapier)
    config.experiments = {
      ...config.experiments,
      asyncWebAssembly: true,
    };
    // Prevent WASM from being processed on server side
    if (isServer) {
      config.externals = config.externals || [];
    }
    return config;
  },
};

export default nextConfig;
