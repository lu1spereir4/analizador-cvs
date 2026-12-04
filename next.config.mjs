const railwayApiUrl = process.env.RAILWAY_API_URL?.trim();
const railwayApiOrigin = railwayApiUrl ? parseRailwayApiOrigin(railwayApiUrl) : null;

if (process.env.VERCEL_ENV === 'production' && !railwayApiOrigin) {
  throw new Error('RAILWAY_API_URL is required for the Vercel production build');
}

function parseRailwayApiOrigin(value) {
  const error = new Error('RAILWAY_API_URL must be an HTTPS origin without credentials, paths, queries, or fragments');
  let url;
  try {
    url = new URL(value);
  } catch {
    throw error;
  }

  const bareOrigin = value === url.origin || value === `${url.origin}/`;
  if (url.protocol !== 'https:' || url.username || url.password || !bareOrigin) {
    throw error;
  }

  return url.origin;
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  ...(railwayApiOrigin && {
    async rewrites() {
      return {
        beforeFiles: [{ source: '/api/:path*', destination: `${railwayApiOrigin}/api/:path*` }],
      };
    },
  }),
  experimental: {
    serverActions: {
      bodySizeLimit: '200mb',
    },
  },
};

export default nextConfig;
