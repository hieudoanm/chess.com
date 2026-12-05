import type { MetadataRoute } from 'next';
import { APPS } from '@/app/apps/apps';
import { getArticles } from '@/lib/articles';

export const dynamic = 'force-static';

const SITE_URL = 'https://hieudoanm.github.io/companion.chess.com/';

const sitemap = (): MetadataRoute.Sitemap => [
  { url: `${SITE_URL}`, changeFrequency: 'weekly', priority: 1 },
  { url: `${SITE_URL}apps/`, changeFrequency: 'weekly', priority: 0.8 },
  ...APPS.map((app) => ({
    url: `${SITE_URL}apps/${app.slug}/`,
    changeFrequency: 'monthly' as const,
    priority: 0.7,
  })),
  { url: `${SITE_URL}posts/`, changeFrequency: 'weekly', priority: 0.8 },
  ...getArticles().map((article) => ({
    url: `${SITE_URL}posts/${article.slug}/`,
    changeFrequency: 'monthly' as const,
    priority: 0.6,
  })),
];

export default sitemap;
