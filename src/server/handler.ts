import { existsSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import send from 'send';
import { config, serverUrl } from '../config.ts';
import {
	disguiseExtension,
	entryPointFile,
	isDevelopment,
	siteUrl,
} from '../constants.ts';
import { apiPath, getPathAliases, getAltPrefix } from '../obfuscation/paths.ts';
import { settingKey } from '../obfuscation/settings.ts';
import { createAds, type SiteAds, withHead } from './ads.ts';
import { preloaded404, tryReadFile } from './files.ts';
import { applyOriginHeaders } from './headers.ts';
import { loadLanguages, pickLanguage } from './language.ts';
import { type ClientIp, createLinkDispenser } from './link-dispenser.ts';
import type { ExternalPages } from './links.ts';
import { loadRoutes } from './routes.ts';
import { nonWSRedirect, nonWSResponse, wispPath } from './wisp.ts';

export type SiteHandler = (
	req: IncomingMessage,
	res: ServerResponse
) => void | Promise<void>;

export interface SiteOptions {
	root?: URL;
	prepareAsset?: (file: string) => Promise<void> | undefined;
	wispRedirect?: string;
	wispResponse?: string;
	clientIp?: ClientIp;
	ads?: (req: IncomingMessage) => SiteAds | undefined;
}

type Disguise = 'pass' | 'loader' | 'modified';

const securityHeaders: [string, string][] = [
	['Cross-Origin-Resource-Policy', 'same-origin'],
	['Referrer-Policy', 'no-referrer'],
	['X-Content-Type-Options', 'nosniff'],
	['X-DNS-Prefetch-Control', 'off'],
	['X-Download-Options', 'noopen'],
	['X-Frame-Options', 'SAMEORIGIN'],
	['X-Permitted-Cross-Domain-Policies', 'none'],
	['X-XSS-Protection', '0'],
];

const pageTypes: Record<string, string> = {
	default: config.disguiseFiles ? 'image/vnd.microsoft.icon' : 'text/html',
	html: 'text/html',
	txt: 'text/plain',
	xml: 'application/xml',
	ico: 'image/vnd.microsoft.icon',
};

const precompressedTypes: Record<string, string> = {
	js: 'application/javascript; charset=utf-8',
	mjs: 'application/javascript; charset=utf-8',
	wasm: 'application/wasm',
	txt: 'text/plain; charset=utf-8',
};
const encodings = [
	['br', '.br'],
	['gzip', '.gz'],
] as const;

const trimSlash = (path: string) =>
	path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path;

const decode = (path: string) => {
	try {
		return decodeURIComponent(path);
	} catch {
		return path;
	}
};

const extension = (file: string) => file.slice(file.lastIndexOf('.') + 1);

function reply(
	res: ServerResponse,
	status: number,
	type?: string,
	body?: string | Buffer
) {
	const payload = typeof body === 'string' ? Buffer.from(body) : body;
	res.statusCode = status;
	if (type) res.setHeader('Content-Type', type);
	res.setHeader('Content-Length', payload?.length ?? 0);
	res.end(payload);
}

function redirect(res: ServerResponse, location: string) {
	res.setHeader('Location', location);
	reply(res, 302);
}

function clearSiteData(res: ServerResponse) {
	res.setHeader('Clear-Site-Data', '"cache", "cookies", "storage"');
	res.setHeader('Cache-Control', 'no-store');
	reply(res, 200);
}

function disguiseCheck(
	pages: Record<string, string>,
	externalPages: ExternalPages
): (url: string) => Disguise {
	if (!config.disguiseFiles) return () => 'pass';
	const base = serverUrl.pathname;
	const otherFile = new RegExp(
		`\\.(?!html$|${disguiseExtension}$)[\\w-]+$`,
		'i'
	);
	const exemptDirs = [
		'assets',
		'scram',
		'scram3',
		'libcurl',
		'epoxy',
		'wisp',
	].map((dir) => getAltPrefix(dir, base).slice(base.length, -1));
	const exemptPages = ['', 'favicon.ico'];
	for (const [name, target] of Object.entries(externalPages))
		(typeof target === 'string' ? exemptPages : exemptDirs).push(name);
	exemptPages.push(...exemptDirs);

	return (url) => {
		let path: string;
		try {
			path = new URL(url, serverUrl).pathname.slice(base.length);
		} catch {
			return 'pass';
		}
		if (
			otherFile.test(path) ||
			exemptDirs.some((dir) => path.startsWith(`${dir}/`)) ||
			exemptPages.includes(path)
		)
			return 'pass';
		if (!path.endsWith(`.${disguiseExtension}`)) return 'loader';
		if (!Object.hasOwn(pages, path) && !path.endsWith('favicon.ico'))
			return 'modified';
		return 'pass';
	};
}

function applyResponseHooks(
	req: IncomingMessage,
	res: ServerResponse,
	development: boolean
) {
	const trustworthyOrigin = applyOriginHeaders(req, res, development);
	for (const [name, value] of securityHeaders) res.setHeader(name, value);
	const cookies = (req.headers.cookie || '').split('; ');
	// Both the per-build cookie names and the plain ones: development
	// ships unsanitized and an old state file must not break the cookies.
	const siteFixesNames = [
		settingKey('ExperimentalSiteFixes'),
		settingKey('AutoSiteFixes'),
		'ExperimentalSiteFixes',
		'AutoSiteFixes',
	];
	if (
		trustworthyOrigin &&
		siteFixesNames.some((name) => cookies.includes(`${name}=true`))
	)
		res.setHeader('Cross-Origin-Embedder-Policy', 'credentialless');
	const historyHide = [settingKey('HistoryHide'), 'HistoryHide']
		.map((name) => cookies.find((cookie) => cookie.startsWith(`${name}=`)))
		.find(Boolean)
		?.split('=')[1];
	const hide =
		historyHide === 'true' && req.headers['sec-fetch-dest'] === 'document';
	if (!hide && !development) return;
	const writeHead = res.writeHead;
	res.writeHead = function (
		this: ServerResponse,
		statusCode: number,
		...args: unknown[]
	) {
		if (development) {
			for (const arg of args)
				if (arg && typeof arg === 'object' && !Array.isArray(arg))
					for (const key of Object.keys(arg))
						if (key.toLowerCase() === 'cache-control')
							delete (arg as Record<string, unknown>)[key];
			this.setHeader('Cache-Control', 'no-store');
		}
		return (writeHead as (...args: unknown[]) => ServerResponse).call(
			this,
			hide &&
				!(
					statusCode >= 300 &&
					statusCode < 400 &&
					this.hasHeader('Location')
				)
				? 404
				: statusCode,
			...args
		);
	} as typeof res.writeHead;
}

export function createSiteHandler({
	root = siteUrl,
	prepareAsset,
	wispRedirect = nonWSRedirect,
	wispResponse = nonWSResponse,
	clientIp,
	// Patreon instances are ad-free.
	ads = config.patreon === true ? () => undefined : createAds(),
}: SiteOptions = {}): SiteHandler {
	const { pages, externalPages } = loadRoutes(root);
	const directory = fileURLToPath(root);
	const read = (file: string, isBuffer?: boolean) =>
		tryReadFile(file, root, isBuffer, root);
	const serveAsset = (file: string, serve: () => void) => {
		const ready = prepareAsset?.(file);
		return ready ? ready.then(serve) : serve();
	};
	const base = serverUrl.pathname;
	const baseRoute = trimSlash(base);
	const development = isDevelopment();
	const dispenserPath = `${base}${apiPath('link')}`;
	const clearDataPath = `${base}${apiPath('clear')}`;
	const unitsPath = `${base}${apiPath('units')}`;
	const dispense = createLinkDispenser(undefined, clientIp);
	const wispRoute = trimSlash(wispPath());
	const checkDisguise = disguiseCheck(pages, externalPages);
	const loaderPage = config.disguiseFiles
		? read('pages/misc/deobf/loader.html', false)
		: '';
	const serviceWorkers = new Map(
		['sw.js', 'sw-blacklist.js', 'swv2.js', 'swv2-blacklist.js'].map(
			(file) => {
				const name = getPathAliases()[`files/${file}`] || file;
				return [base + name, name];
			}
		)
	);

	const noStorePrefixes = [
		'scram',
		'scram3',
		'libcurl',
		'epoxy',
		'wisp',
		'network',
		'network3',
	].map((prefix) => getAltPrefix(prefix, base));

	const staticDirs = ['assets', 'scram', 'scram3', 'libcurl', 'epoxy'].map(
		(prefix) => ({
			prefix: getAltPrefix(prefix, base),
			root: join(directory, prefix),
			assetPath: prefix,
			precompressed: !development,
			vary: prefix !== 'assets',
		})
	);
	const pagesDir = {
		prefix: base,
		root: join(directory, 'pages'),
		assetPath: 'pages',
		precompressed: false,
		vary: false,
	};
	type StaticDir = typeof pagesDir;

	const languages = loadLanguages(root);
	const languageVary = config.geoLanguage
		? 'Cookie, Accept-Language, CF-IPCountry'
		: 'Cookie, Accept-Language';
	const prefixedLanguages = config.usingSEO
		? languages.codes.filter((code) => code !== languages.default)
		: [];
	const redirectToLanguage =
		prefixedLanguages.length > 0 && !config.disguiseFiles;
	const languageFor = (req: IncomingMessage) => {
		if (languages.codes.length < 2) return '';
		const useCountry =
			config.geoLanguage &&
			(!config.usingSEO || !!req.headers['accept-language']);
		const language = pickLanguage(req, languages, useCountry);
		return language === languages.default ? '' : language;
	};
	const translated = (file: string, language: string) => {
		const copy = `locales/${language}/${file}`;
		return language &&
			file.endsWith('.html') &&
			existsSync(new URL(copy, root))
			? copy
			: file;
	};

	const browsingFile = 'pages/proxnav/scramjet.html';

	const notFound = (res: ServerResponse, language: string) =>
		reply(res, 404, pageTypes.default, preloaded404(language, root));

	const undisguise = (path: string) =>
		path.slice(0, path.length - 1 - disguiseExtension.length);

	function servePage(
		req: IncomingMessage,
		res: ServerResponse,
		name: string,
		modified: boolean,
		language: string,
		fromPath: boolean,
		head: string
	) {
		if (name === 'favicon.ico') return reply(res, 200);

		if (Object.hasOwn(externalPages, name)) {
			if (modified || fromPath)
				return reply(
					res,
					404,
					pageTypes.html,
					preloaded404(language, root)
				);
			const target = externalPages[name];
			return redirect(
				res,
				typeof target === 'string' ? target : target.default
			);
		}

		if (!Object.hasOwn(pages, name)) return notFound(res, language);
		const file =
			!name && config.disguiseFiles && !modified
				? entryPointFile
				: !name && !config.usingSEO
					? browsingFile
					: pages[name];
		const type = modified
			? pageTypes[disguiseExtension]
			: pageTypes[extension(file)] || pageTypes.default;
		if (file === entryPointFile)
			return reply(res, 200, type, withHead(read(file), head));
		if (fromPath && !file.endsWith('.html')) return notFound(res, language);
		if (!fromPath && languages.codes.length > 1)
			res.setHeader('Vary', languageVary);
		if (
			redirectToLanguage &&
			!fromPath &&
			language &&
			file.endsWith('.html')
		) {
			const url = req.url || '';
			const query = url.includes('?') ? url.slice(url.indexOf('?')) : '';
			return redirect(res, `${base}${language}/${name}${query}`);
		}
		return serveAsset(file, () => {
			const body = read(translated(file, language));
			reply(
				res,
				200,
				type,
				file.endsWith('.html') ? withHead(body, head) : body
			);
		});
	}

	function serveStatic(
		req: IncomingMessage,
		res: ServerResponse,
		dir: StaticDir,
		file: string,
		language: string
	) {
		res.removeHeader('Content-Type');
		const type = precompressedTypes[extension(file)];
		const accepted = String(req.headers['accept-encoding'] || '');
		const candidates =
			dir.precompressed && type
				? encodings.filter(([name]) => accepted.includes(name))
				: [];
		const attempt = (index: number) => {
			const encoding = candidates[index];
			const stream = send(req, `/${file}${encoding ? encoding[1] : ''}`, {
				root: dir.root,
				index: false,
			});
			stream.on('headers', () => {
				if (type) res.setHeader('Content-Type', type);
				if (encoding) res.setHeader('Content-Encoding', encoding[0]);
				if (dir.vary || encoding)
					res.setHeader('Vary', 'Accept-Encoding');
			});
			stream.on('directory', () => notFound(res, language));
			stream.on('error', () =>
				index < candidates.length
					? attempt(index + 1)
					: notFound(res, language)
			);
			stream.pipe(res);
		};
		return serveAsset(`${dir.assetPath}/${decode(file)}`, () => attempt(0));
	}

	return (req, res) => {
		applyResponseHooks(req, res, development);
		// Emergency lever for poisoned client state (a bad release that
		// persisted broken settings): while true, wrapper navigations
		// carry Clear-Site-Data and wipe the browser's storage, caches and
		// cookies for this origin -- users lose bookmarks and tabs too, so
		// leave it off outside a one-release repair window. Only browser
		// document navigations carry it; the service worker's fetches (dest
		// "empty") never do, so proxied sessions are not wiped mid-flight.
		if (
			config.forceClearSiteData &&
			(req.method === 'GET' || req.method === 'HEAD') &&
			req.headers['sec-fetch-dest'] === 'document'
		)
			res.setHeader('Clear-Site-Data', '"cache", "cookies", "storage"');
		let url = req.url || '/';
		let path = trimSlash(url.split('?')[0].replace(/\/{2,}/g, '/'));
		// /fr/questions is the French copy of /questions.
		const prefix = prefixedLanguages.find(
			(code) => path === base + code || path.startsWith(`${base}${code}/`)
		);
		if (prefix) {
			const query = url.indexOf('?');
			path = trimSlash(
				base +
					path.slice(base.length + prefix.length).replace(/^\//, '')
			);
			url = path + (query < 0 ? '' : url.slice(query));
		}
		const language = prefix || languageFor(req);
		const siteAds = ads(req);
		const head = siteAds?.head ?? '';
		// Ad networks credit impressions by the Referer origin, so domains
		// running ads send their origin, never the path.
		if (siteAds) res.setHeader('Referrer-Policy', 'strict-origin');
		const rootPath = url.split('?')[0];
		if (siteAds && (req.method === 'GET' || req.method === 'HEAD')) {
			if (rootPath === '/ads.txt' && siteAds.adsTxt)
				return reply(
					res,
					200,
					'text/plain; charset=utf-8',
					siteAds.adsTxt
				);
			if (Object.hasOwn(siteAds.files, rootPath))
				return reply(
					res,
					200,
					'text/plain; charset=utf-8',
					siteAds.files[rootPath]
				);
		}
		if (req.method === 'GET' && path === unitsPath) {
			res.setHeader('Cache-Control', 'private, max-age=60');
			return reply(
				res,
				200,
				'application/json; charset=utf-8',
				JSON.stringify(siteAds?.client ?? {})
			);
		}

		if (req.method === 'POST' && path === dispenserPath)
			return void dispense(req, res);
		if (
			req.method === 'POST' &&
			path === clearDataPath &&
			req.headers['sec-fetch-site'] === 'same-origin'
		)
			return clearSiteData(res);

		if (path !== baseRoute && !path.startsWith(base))
			return reply(res, 404, 'text/plain', 'Not Found');
		if (
			serviceWorkers.has(path) ||
			noStorePrefixes.some((prefix) => `${path}/`.startsWith(prefix))
		)
			res.setHeader('Cache-Control', 'no-store');

		const disguise = checkDisguise(url);
		if (disguise === 'loader')
			return reply(res, 200, pageTypes.html, withHead(loaderPage, head));
		const modified = disguise === 'modified';
		if (modified) {
			res.setHeader('Content-Type', pageTypes[disguiseExtension]);
			res.setHeader('Access-Control-Allow-Origin', 'null');
		}
		if (req.method !== 'GET' && req.method !== 'HEAD')
			return notFound(res, language);

		if (path === wispRoute)
			return wispRedirect
				? redirect(res, wispRedirect)
				: reply(res, 200, 'text/plain', wispResponse);

		const serviceWorker = serviceWorkers.get(path);
		if (serviceWorker !== undefined) {
			res.setHeader('Service-Worker-Allowed', base);
			return serveAsset(serviceWorker, () =>
				reply(res, 200, 'application/javascript', read(serviceWorker))
			);
		}

		const relative = path === baseRoute ? '' : path.slice(base.length);
		if (!relative.includes('/')) {
			const name = decode(relative);
			return servePage(
				req,
				res,
				modified ? undisguise(name) : name,
				modified,
				language,
				!!prefix,
				head
			);
		}

		const link = /^([^/]+)\/([^/]+)$/.exec(relative);
		const links =
			link && Object.hasOwn(externalPages, decode(link[1]))
				? externalPages[decode(link[1])]
				: undefined;
		if (link && links && typeof links !== 'string') {
			const name = decode(link[2]);
			return Object.hasOwn(links, name)
				? redirect(res, links[name])
				: notFound(res, language);
		}

		const dir =
			staticDirs.find((dir) => path.startsWith(dir.prefix)) || pagesDir;
		const file = path.slice(dir.prefix.length);
		return serveStatic(
			req,
			res,
			dir,
			modified ? undisguise(file) : file,
			language
		);
	};
}
