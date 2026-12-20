import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
	config,
	dlpccEnabled,
	obfuscationEnabled,
	serverUrl,
} from '../config.ts';
import { isDevelopment, siteDir, stagingDir } from '../constants.ts';
import data from '../data.json' with { type: 'json' };
import { fontCipher } from '../obfuscation/fonts.ts';
import { keywordPool } from '../obfuscation/keywords.ts';
import { getAltPrefix, getPathAliases } from '../obfuscation/paths.ts';
import {
	settingKey,
	valueTokens,
} from '../obfuscation/settings.ts';
import { type HoneypotForm, type SiteValues, setSiteValues } from '../site.ts';
import { builtLocales, loadLocales } from './locales.ts';

const labelKeys = [
	'Bing',
	'Brave',
	'DuckDuckGo',
	'Startpage',
	'Google',
	'libcurl',
];
const labels = Object.fromEntries(labelKeys.map((name) => [name, name]));

const [english, ...others] = loadLocales();
const locales = builtLocales([english, ...others]);

let assetDir = siteDir;
export function readFromStaging(staging: boolean) {
	assetDir = staging ? stagingDir : siteDir;
}

function readAsset(path: string) {
	const realPrefixes = Object.fromEntries(
		Object.entries(getPathAliases())
			.filter(([key]) => key.startsWith('prefixes/'))
			.map(([key, value]) => [value, key.slice('prefixes/'.length)])
	);
	const relative = (
		path.startsWith(serverUrl.pathname)
			? path.slice(serverUrl.pathname.length)
			: path.replace(/^\.\//, '')
	)
		.split('/')
		.map((part) => realPrefixes[part] || part)
		.join('/');
	const location = join(assetDir, relative);
	return existsSync(location) ? readFileSync(location, 'utf8') : undefined;
}

function randomToken(min = 5, max = 9) {
	const length = min + Math.floor(Math.random() * (max - min + 1));
	const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
	let token = alphabet[Math.floor(Math.random() * 26)];
	for (let i = 1; i < length; i++)
		token += alphabet[Math.floor(Math.random() * alphabet.length)];
	return token;
}

function pick<T>(items: readonly T[]): T {
	return items[Math.floor(Math.random() * items.length)];
}

function buildHoneypot(): HoneypotForm {
	const identityNames = ['email', 'login', 'account', 'user', 'userid'];
	const identityLabels = ['Email', 'Username', 'Login', 'Account'];
	const secretNames = ['pass', 'secret', 'pw', 'key', 'token'];
	const secretLabels = ['Password', 'Passphrase', 'Secret'];
	return {
		formId: randomToken(),
		fields: [
			{
				id: randomToken(),
				name: pick(identityNames),
				type: 'text',
				placeholder: pick(identityLabels),
				autocomplete: 'username',
				label: pick(identityLabels),
			},
			{
				id: randomToken(),
				name: pick(secretNames),
				type: 'password',
				placeholder: '•'.repeat(6 + Math.floor(Math.random() * 4)),
				autocomplete: 'current-password',
				label: pick(secretLabels),
			},
		],
	};
}

function codecKey(): string {
	if (config.usingSEO) return '';
	return Array.from(crypto.getRandomValues(new Uint8Array(24)), (byte) =>
		String.fromCharCode(33 + (byte % 94))
	).join('');
}

const proxyCodecKey = codecKey();

export const buildValues: SiteValues = {
	get development() {
		return isDevelopment();
	},
	managedWisp: config.manageWisp !== false,
	usingSEO: config.usingSEO,
	showSplash: config.showSplash,
	disguiseFiles: config.disguiseFiles,
	get inlineAssets() {
		return !isDevelopment() && config.disguiseFiles && config.minifyScripts;
	},
	basePath: serverUrl.pathname,
	get aliases() {
		return getPathAliases();
	},
	get engineTokens() {
		const tokens = valueTokens();
		return {
			primary: tokens.engineScramjet,
			secondary: tokens.engineRammerhead,
		};
	},
	get relayPath() {
		return getAltPrefix('wisp', serverUrl.pathname);
	},
	get transportPaths() {
		const path = (name: string) =>
			`${this.basePath}${getPathAliases()[`prefixes/${name}`] || name}/index.mjs`;
		// Keyed by the per-build tokens and the plain names: development
		// serves unsanitized bundles, and the sanitizer maps the plain keys
		// to the same tokens before the production chunks ship.
		return {
			[settingKey('libcurl')]: path('libcurl'),
			[settingKey('epoxy')]: path('epoxy'),
			libcurl: path('libcurl'),
			epoxy: path('epoxy'),
		};
	},
	cacheBust: {},
	version: String(data.version),
	cacheKey: crypto.getRandomValues(new Uint32Array(1))[0],
	get proxyCodecKey() {
		return obfuscationEnabled() ? proxyCodecKey : '';
	},
	honeypot: buildHoneypot(),
	cloakTypes: {
		none: config.usingSEO ? 'none' : randomToken(),
		blank: config.usingSEO ? 'blank' : randomToken(),
		blob: config.usingSEO ? 'blob' : randomToken(),
	},
	get storageNamespace() {
		return config.usingSEO ? 'ip' : valueTokens().storageNamespace;
	},
	labels,
	defaultSearch: labels.DuckDuckGo,
	splash: [...(config.usingSEO ? data.splashSEO : data.splash)],
	get keywordText() {
		return keywordPool().text;
	},
	get keywordFacts() {
		return keywordPool().facts;
	},
	factAttribute: `data-${randomToken(3, 8)}`,
	characters: [...data.masks.characters],
	maskedTerms: [...english.maskedTerms],
	get fontCipher() {
		return fontCipher();
	},
	errors: {},
	locale: locales[0].code,
	locales: locales.map(({ code, name }) => ({ code, name })),
	patreon: config.patreon === true,
	adblockExceptions: config.adblockExceptions ?? [],
	dlpcc: dlpccEnabled,
	readAsset,
};

setSiteValues(buildValues);
