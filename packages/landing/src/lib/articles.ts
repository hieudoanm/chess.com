import fs from 'node:fs';
import path from 'node:path';

export interface Article {
  slug: string;
  title: string;
  description: string;
  date: string;
  order: number;
  tags: string[];
  content: string;
}

const articlesDirectory = path.join(process.cwd(), 'md', 'posts');
const articleFilePattern = /^[a-z0-9-]+\.md$/i;

const unquote = (value: string): string =>
  value.replace(/^['"]+|['"]+$/g, '');

const parseFrontmatter = (
  raw: string,
): { data: Record<string, string>; body: string } => {
  if (!raw.startsWith('---')) return { data: {}, body: raw };
  const end = raw.indexOf('\n---', 3);
  if (end === -1) return { data: {}, body: raw };

  const data: Record<string, string> = {};
  let key = '';
  for (const line of raw.slice(3, end).split('\n')) {
    if (/^\s+\S/.test(line) && key) {
      data[key] = `${data[key]} ${line.trim()}`.trim();
      continue;
    }
    const idx = line.indexOf(':');
    if (idx === -1) {
      key = '';
      continue;
    }
    key = line.slice(0, idx).trim();
    data[key] = line.slice(idx + 1).trim();
  }
  for (const k of Object.keys(data)) data[k] = unquote(data[k]);

  const body = raw
    .slice(end + 4)
    .replace(/^\n+/, '')
    .replace(/^# [^\n]*\n/, '');
  return { data, body };
};

const parseTags = (value: string | undefined): string[] => {
  if (!value) return [];
  const trimmed = value.trim();
  const list =
    trimmed.startsWith('[') && trimmed.endsWith(']')
      ? trimmed.slice(1, -1).split(',')
      : trimmed.split(',');
  return Array.from(
    new Set(
      list
        .map((tag) => unquote(tag.trim()))
        .filter(Boolean)
        .map((tag) => tag.toLowerCase()),
    ),
  );
};

const readArticle = (filePath: string): Article => {
  const slug = path.basename(filePath).replace(/\.md$/i, '');
  const { data, body } = parseFrontmatter(fs.readFileSync(filePath, 'utf8'));
  const order = data.order !== undefined ? Number(data.order) : 0;
  return {
    slug,
    title: data.title || slug,
    description: data.description || '',
    date: data.date || '',
    order: Number.isNaN(order) ? 0 : order,
    tags: parseTags(data.tags),
    content: body,
  };
};

export const getArticles = (): Article[] => {
  if (!fs.existsSync(articlesDirectory)) return [];
  return fs
    .readdirSync(articlesDirectory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && articleFilePattern.test(entry.name))
    .map((entry) => readArticle(path.join(articlesDirectory, entry.name)))
    .sort(
      (a, b) => a.order - b.order || a.slug.localeCompare(b.slug),
    );
};

export const getArticle = (slug: string): Article | undefined => {
  if (!/^[a-z0-9-]+$/.test(slug)) return undefined;
  return getArticles().find((article) => article.slug === slug);
};
