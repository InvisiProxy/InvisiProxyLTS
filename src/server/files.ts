import { existsSync, readFileSync, statSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { config } from '../config.ts';
import { notFoundFile, projectUrl, siteUrl } from '../constants.ts';

const isImage = /\.(?:ico|png|jpg|jpeg)$/;
const cached404 = new Map<string, { mtimeMs: number; body: string | Buffer }>();

// Pass a language code to get that translation of the 404 page, if it exists.
export function preloaded404(language = '', root = siteUrl): string | Buffer {
	const page = language
		? new URL(`locales/${language}/${notFoundFile}`, root)
		: new URL(notFoundFile, root);
	const stat = statSync(page, { throwIfNoEntry: false });
	if (!stat) return language ? preloaded404('', root) : 'Not Found';
	let cached = cached404.get(page.href);
	if (cached?.mtimeMs !== stat.mtimeMs) {
		const html = readFileSync(page, 'utf8');
		cached = {
			mtimeMs: stat.mtimeMs,
			body: config.disguiseFiles ? gzipSync(html) : html,
		};
		cached404.set(page.href, cached);
	}
	return cached.body;
}

export function tryReadFile(
	file: string | URL,
	baseUrl: string | URL = projectUrl,
	isBuffer = config.disguiseFiles,
	notFoundRoot = siteUrl
) {
	const location = new URL(file, baseUrl);
	if (!existsSync(location)) return preloaded404('', notFoundRoot);
	return isImage.test(location.pathname) || isBuffer
		? readFileSync(location)
		: readFileSync(location, 'utf8');
}
