import {
	mkdirSync,
	readFileSync,
	renameSync,
	rmSync,
	statSync,
	writeFileSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, constants, gzipSync, gunzipSync } from 'node:zlib';
import postcss, { type Root } from 'postcss';
import type {
	EnvironmentOptions,
	Plugin,
	Rolldown,
	UserConfig,
	ViteBuilder,
} from 'vite';
import { config, obfuscationEnabled } from '../config.ts';
import {
	isDevelopment,
	projectDir,
	serverDir,
	siteDir,
	stagingDir,
} from '../constants.ts';
import { rewriteSelector } from '../obfuscation/classes.ts';
import {
	browserObfuscationPlugin,
	obfuscateVendorScript,
	stripObfuscatedMarker,
} from '../obfuscation/scripts.ts';
import { saltAsset, saltBlocklist, saltToken } from '../obfuscation/assets.ts';
import { settingTokens } from '../obfuscation/settings.ts';
import {
	builtFonts,
	cipherFontFamilies,
	cipherWrapperRule,
	fontFaceRules,
} from '../obfuscation/fonts.ts';
import { disguiseText } from '../obfuscation/masks.ts';
import { getPathAliases } from '../obfuscation/paths.ts';
import { hideScramjetParams } from '../obfuscation/scramjet-params.ts';
import { scrubScramjetWasm } from '../obfuscation/scramjet-signatures.ts';
import { externalPages } from '../server/links.ts';
import { route } from '../site.ts';
import { beginObfuscationBuild } from '../obfuscation/state.ts';
import {
	getPlainDocuments,
	type LoadRenderer,
	proxyErrorTemplates,
	renderSite,
} from './render.ts';
import { builtLocales, loadLocales, localizeSitemap } from './locales.ts';
import {
	clientScripts,
	faqSearch,
	type SiteFile,
	siteFiles,
	siteScripts,
} from './sources.ts';
import { buildValues, readFromStaging } from './values.ts';

export const scriptEnvironment = (index: number) => `script_${index}`;

const valuesModule = 'build:invisiproxy';
const errorsModule = 'build:invisiproxy-errors';
const emptyEntry = '\0invisiproxy:empty';

const sourcePath = (path: string) =>
	JSON.stringify(fileURLToPath(new URL(path, import.meta.url)));

const clientHiddenAliases = new Set([
	'prefixes/libcurl',
	'prefixes/epoxy',
	'prefixes/wisp',
]);
const externalAliasNames = Object.keys(externalPages);
function clientAliases(aliases: Record<string, string>) {
	return Object.fromEntries(
		Object.entries(aliases).filter(
			([name]) =>
				!clientHiddenAliases.has(name) &&
				!externalAliasNames.some(
					(page) => name === page || name.startsWith(`${page}/`)
				)
		)
	);
}

function transformStylesheet(root: Root) {
	const file = root.source?.input.file;
	if (file && ['style.css', 'challenge.css'].includes(basename(file)))
		root.append(
			postcss.parse(fontFaceRules() + cipherWrapperRule(), { from: file })
		);
	root.walkDecls((declaration) => {
		declaration.value = declaration.value.replace(
			/url\((["']?)(\/assets\/[^)"']+)\1\)/g,
			(_match, quote, path) => `url(${quote}${route(path)}${quote})`
		);
	});
	if (obfuscationEnabled()) {
		root.walkRules((rule) => {
			rule.selector = rewriteSelector(rule.selector);
		});
		root.append(postcss.parse(`:root{--${saltToken()}:0}`, { from: file }));
	}
	cipherFontFamilies(root);
}

function rewriteAssetReferences(text: string) {
	return text.replace(
		/(["'])(\/?assets\/[^"']+)\1/g,
		(_match, quote, path) => `${quote}${route(path)}${quote}`
	);
}

function maskManifest(data: Record<string, unknown>) {
	if (!config.usingSEO)
		for (const key of [
			'description',
			'short_description',
			'keywords',
			'related_applications',
		])
			delete data[key];
	for (const key of ['name', 'short_name']) {
		const value = data[key];
		if (typeof value === 'string') data[key] = disguiseText(value);
	}
	return data;
}

function readText(file: SiteFile) {
	const raw = readFileSync(file.source);
	const text = (file.source.endsWith('.gz') ? gunzipSync(raw) : raw).toString(
		'utf8'
	);
	if (/^assets\/txt\/.*\.txt$/.test(file.target)) return saltBlocklist(text);
	if (file.target !== 'sitemap.xml' || !config.usingSEO) return text;
	const codes = builtLocales(loadLocales()).map(({ code }) => code);
	return localizeSitemap(text, codes);
}

function dropChunks(bundle: Rolldown.OutputBundle) {
	for (const [name, output] of Object.entries(bundle))
		if (output.type === 'chunk') delete bundle[name];
}

function environments(
	outDir: string,
	files: SiteFile[]
): Record<string, EnvironmentOptions> {
	const development = isDevelopment();
	const watch = development ? {} : null;
	const minify = !development && config.minifyScripts;
	const shared = {
		outDir,
		emptyOutDir: false,
		copyPublicDir: false,
		reportCompressedSize: false,
	};
	const scripts = Object.fromEntries(
		siteScripts(files).map((script, index) => [
			scriptEnvironment(index),
			{
				consumer: 'client',
				build: {
					...shared,
					outDir: join(outDir, dirname(script.target)),
					watch,
					minify,
					target: clientScripts.includes(script)
						? 'es2021'
						: 'esnext',
					lib: {
						entry: script.source,
						formats: ['iife'],
						name:
							script === faqSearch ? 'FAQSearch' : 'InvisiAsset',
						fileName: () => basename(script.target),
					},
					rolldownOptions: clientScripts.includes(script)
						? {}
						: {
								treeshake: false,
								output: { codeSplitting: false },
							},
				},
			} satisfies EnvironmentOptions,
		])
	);
	const styles = files.filter((file) => file.kind === 'style');
	return {
		client: {
			consumer: 'client',
			build: {
				...shared,
				watch,
				rolldownOptions: { input: emptyEntry },
			},
		},
		styles: {
			consumer: 'client',
			build: {
				...shared,
				watch,
				cssCodeSplit: true,
				minify,
				cssMinify: !development,
				rolldownOptions: {
					input: Object.fromEntries(
						styles.map((style) => [
							style.target.replace(/\.css$/, ''),
							style.source,
						])
					),
					output: { assetFileNames: '[name][extname]' },
				},
			},
		},
		...scripts,
		pages: {
			consumer: 'client',
			build: { ...shared, rolldownOptions: { input: emptyEntry } },
		},
		ssr: {
			consumer: 'server',
			resolve: { external: ['send', 'dlpcc', 'rammerhead'] },
			build: {
				outDir: serverDir,
				emptyOutDir: true,
				target: 'node24',
				minify: false,
				rolldownOptions: {
					input: join(projectDir, 'src/server/index.ts'),
					output: {
						entryFileNames: 'server.js',
						codeSplitting: false,
					},
				},
			},
		},
	};
}

async function buildApp(builder: ViteBuilder) {
	const { environments: built } = builder;
	rmSync(stagingDir, { force: true, recursive: true });
	mkdirSync(stagingDir);
	readFromStaging(true);
	try {
		await getPlainDocuments(true);
		// Generate the settings/storage token names before any environment
		// builds: every script and page build must scrub and render with
		// the same mapping.
		settingTokens();
		await builder.build(built.client);
		await Promise.all(
			siteScripts().map((_, index) =>
				builder.build(built[scriptEnvironment(index)])
			)
		);
		await builder.build(built.styles);
		await builder.build(built.pages);
		for (const script of [
			...siteScripts(),
			...siteFiles().filter((file) => file.kind === 'vendor-script'),
		]) {
			const path = join(stagingDir, script.target);
			const source = readFileSync(path, 'utf8');
			const finished = stripObfuscatedMarker(source);
			if (finished !== source) writeFileSync(path, finished);
			if (script.kind === 'vendor-script') {
				writeFileSync(`${path}.gz`, gzipSync(finished));
				writeFileSync(
					`${path}.br`,
					brotliCompressSync(finished, {
						params: { [constants.BROTLI_PARAM_QUALITY]: 4 },
					})
				);
			}
		}
		await builder.build(built.ssr);
		rmSync(siteDir, { force: true, recursive: true });
		renameSync(stagingDir, siteDir);
	} finally {
		readFromStaging(false);
	}
}

export function siteBuildPlugin(dev?: {
	outDir: string;
	files: SiteFile[];
	load: LoadRenderer;
}): Plugin[] {
	const emitted = new Map<string, number>();
	return [
		{
			name: 'invisiproxy-site',
			config(_config, { command }): UserConfig | undefined {
				if (command !== 'build') return;
				if (!isDevelopment()) beginObfuscationBuild();
				return {
					logLevel: isDevelopment()
						? undefined
						: config.verbose
							? 'info'
							: 'warn',
					environments: environments(
						dev?.outDir ?? stagingDir,
						dev?.files ?? siteFiles()
					),
					css: {
						postcss: {
							plugins: [
								{
									postcssPlugin: 'invisiproxy-styles',
									Once: transformStylesheet,
								},
							],
						},
					},
					builder: { buildApp, sharedConfigBuild: true },
				};
			},
			resolveId(id) {
				if (id === emptyEntry) return id;
				if (id === valuesModule || id === errorsModule)
					return `\0${id}`;
			},
			async load(id) {
				if (id === emptyEntry) return '';
				if (id === `\0${errorsModule}`)
					return `import { values, renderProxyError } from '${valuesModule}'; values.errors = ${JSON.stringify(await proxyErrorTemplates(dev?.load))}; export { renderProxyError };`;
				if (id !== `\0${valuesModule}`) return;
				const { readAsset, ...values } = buildValues;
				const clientValues = {
					...values,
					aliases: clientAliases(values.aliases),
				};
				const site = sourcePath('../site.ts');
				const masks = sourcePath('../obfuscation/masks.ts');
				return `import { setSiteValues } from ${site}; setSiteValues(${JSON.stringify(clientValues)}); export * from ${site}; export * from ${masks};`;
			},
		},
		{
			name: 'invisiproxy-static',
			applyToEnvironment: (environment) => environment.name === 'client',
			async generateBundle(_options, bundle) {
				dropChunks(bundle);
				const development = isDevelopment();
				const obfuscate = obfuscationEnabled();
				for (const [name, source] of await builtFonts())
					this.emitFile({
						type: 'asset',
						fileName: `assets/webfonts/${getPathAliases()[`files/${name}`] || name}`,
						source,
					});
				for (const file of siteFiles()) {
					if (file.kind === 'script' || file.kind === 'style')
						continue;
					if (development) {
						this.addWatchFile(file.source);
						const modified = statSync(file.source).mtimeMs;
						if (emitted.get(file.source) === modified) continue;
						emitted.set(file.source, modified);
					}
					const original =
						file.kind === 'copy'
							? saltAsset(
									file.target,
									obfuscate &&
										basename(file.source) ===
											'scramjet.wasm'
										? scrubScramjetWasm(
												readFileSync(file.source)
											)
										: readFileSync(file.source)
								)
							: file.kind === 'vendor-script'
								? readFileSync(file.source)
								: file.kind === 'json'
									? rewriteAssetReferences(
											JSON.stringify(
												maskManifest(
													JSON.parse(
														readFileSync(
															file.source,
															'utf8'
														)
													)
												)
											)
										)
									: rewriteAssetReferences(readText(file));
					const source =
						obfuscate && file.kind === 'vendor-script'
							? obfuscateVendorScript(
									basename(file.source) === 'scramjet.js'
										? hideScramjetParams(
												original.toString(),
												buildValues.proxyCodecKey
											)
										: original.toString(),
									file.target
								)
							: original;
					this.emitFile({
						type: 'asset',
						fileName: file.target,
						source,
					});
					if (
						!development &&
						file.kind !== 'vendor-script' &&
						/^(?:(?:scram|libcurl)\/.*\.(?:m?js|wasm)|assets\/txt\/.*\.txt)$/.test(
							file.target
						)
					) {
						this.emitFile({
							type: 'asset',
							fileName: `${file.target}.gz`,
							source: gzipSync(source),
						});
						this.emitFile({
							type: 'asset',
							fileName: `${file.target}.br`,
							source: brotliCompressSync(source, {
								params: { [constants.BROTLI_PARAM_QUALITY]: 4 },
							}),
						});
					}
				}
			},
		},
		{
			name: 'invisiproxy-styles',
			applyToEnvironment: (environment) => environment.name === 'styles',
			generateBundle(_options, bundle) {
				dropChunks(bundle);
			},
		},
		{
			...browserObfuscationPlugin(),
			applyToEnvironment: (environment) =>
				environment.name.startsWith('script_'),
		},
		{
			name: 'invisiproxy-pages',
			applyToEnvironment: (environment) => environment.name === 'pages',
			async generateBundle(_options, bundle) {
				dropChunks(bundle);
				for (const [fileName, source] of Object.entries(
					await renderSite()
				))
					this.emitFile({ type: 'asset', fileName, source });
			},
		},
	];
}
