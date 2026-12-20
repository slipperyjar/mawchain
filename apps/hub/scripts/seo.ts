/** robots.txt and sitemap.xml for the hub; URLs are absolute for the target network. */
import { APP_URLS, type DegenEnv } from '@degen/config';

export const SITEMAP_PAGES = ['/', '/status/', '/brand/'] as const;

const base = (env: DegenEnv) => APP_URLS[env].hub.replace(/\/$/, '');

export function robotsTxt(env: DegenEnv): string {
  return `User-agent: *\nAllow: /\n\nSitemap: ${base(env)}/sitemap.xml\n`;
}

export function sitemapXml(env: DegenEnv): string {
  const urls = SITEMAP_PAGES.map((p) => `  <url><loc>${base(env)}${p}</loc></url>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}
