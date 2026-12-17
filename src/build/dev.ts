import type { IncomingMessage, ServerResponse } from 'node:http';
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import type { Socket } from 'node:net';
import { dirname, join, relative } from 'node:path';
import {
	createBuilder,
	type Plugin,
	type Rolldown,
	type ViteDevServer,
} from 'vite';
import { config } from '../config.ts';
import { developmentEnv, siteDir } from '../constants.ts';
import {
	type FinalwispInstances,
	startFinalwispInstances,
	stopFinalwispInstances,
} from '../server/finalwisp.ts';
import { fromOwnSite, isWispRequest, wispRegion } from '../server/wisp.ts';
import { beginObfuscationBuild } from '../obfuscation/state.ts';
import { watchedEnvironments } from './plugin.ts';
import { type LoadRenderer, renderSite, setSharedRenderer } from './render.ts';
import { buildValues } from './values.ts';

type HandlerModule = typeof import('../server/handler.ts');
type Middleware = (req: IncomingMessage, res: ServerResponse) => void;

const viteInternal = /\/(?:@vite\/|@id\/|@fs\/|__vite|node_modules\/)/;

function developmentHandler(server: ViteDevServer) {
	let loaded: HandlerModule | undefined;
	let handler: Middleware | undefined;
	let stale = true;
	return {
		refresh() {
			stale = true;
		},
		async get() {
			const site = (await server.ssrLoadModule(
				'/src/server/handler.ts'
			)) as HandlerModule;
			if (stale || site !== loaded || !handler) {
				loaded = site;
				handler = site.createSiteHandler();
				stale = false;
			}
			return handler;
		},
	};
}

async function writeDocuments(server: ViteDevServer) {
	const files = await renderSite({
		load: (() =>
			server.ssrLoadModule('/src/client/entry.tsx')) as LoadRenderer,
		fresh: true,
		head: `<script type="module" src="${server.config.base}@vite/client"></script>`,
	});
	for (const [path, content] of Object.entries(files)) {
		const target = join(siteDir, path);
		mkdirSync(dirname(target), { recursive: true });
		writeFileSync(`${target}.tmp`, content);
		renameSync(`${target}.tmp`, target);
	}
}

// Dev stand-in for nginx: runs the instances and pipes Wisp upgrades to them.
export function finalwispDevPlugin(): Plugin {
	return {
		name: 'invisiproxy-finalwisp-dev',
		apply: 'serve',
		async configureServer(server: ViteDevServer) {
			if (config.manageWisp === false) return;
			const wisps: FinalwispInstances = await startFinalwispInstances();
			const upgrade = (
				req: IncomingMessage,
				socket: Socket,
				head: Buffer
			) => {
				if (!isWispRequest(req.url)) return;
				const region = wispRegion(req.url);
				if (region === null || !fromOwnSite(req))
					return socket.destroy();
				const wisp = wisps.get(region);
				if (wisp) wisp.route(req, socket, head);
				else socket.destroy();
			};
			server.httpServer?.on('upgrade', upgrade);
			server.httpServer?.once('close', () => {
				server.httpServer?.off('upgrade', upgrade);
				void stopFinalwispInstances(wisps);
			});
		},
	};
}

export function siteDevPlugin(): Plugin {
	let closing = false;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let renderNeeded = false;
	let started = 0;
	let reload = () => {};

	const schedule = (render: boolean) => {
		if (!timer) started = performance.now();
		renderNeeded ||= render;
		clearTimeout(timer);
		timer = setTimeout(() => {
			timer = undefined;
			reload();
		}, 25);
	};

	return {
		name: 'invisiproxy-site-dev',
		apply: 'serve',
		async configureServer(server) {
			process.env[developmentEnv] = '1';
			closing = false;
			clearTimeout(timer);
			timer = undefined;
			renderNeeded = false;
			setSharedRenderer(
				() =>
					server.ssrLoadModule(
						'/src/client/entry.tsx'
					) as unknown as ReturnType<LoadRenderer>
			);
			beginObfuscationBuild();
			const startup = performance.now();
			const site = developmentHandler(server);
			const { logger } = server.config;
			logger.info('[dev] Building site environments...');

			let reloading = Promise.resolve();
			reload = () => {
				reloading = reloading.then(async () => {
					if (closing) return;
					try {
						if (renderNeeded) {
							renderNeeded = false;
							await writeDocuments(server);
						}
						site.refresh();
						server.ws.send({ type: 'full-reload', path: '*' });
						logger.info(
							`[dev] Reloaded in ${Math.round(performance.now() - started)}ms`
						);
					} catch (error) {
						logger.error(String(error));
						server.ws.send({
							type: 'error',
							err: {
								message: String(error),
								stack:
									error instanceof Error
										? error.stack || ''
										: '',
							},
						});
					}
				});
			};

			rmSync(siteDir, { force: true, recursive: true });
			let ready = false;
			const builder = await createBuilder({
				configLoader: server.config.inlineConfig.configLoader,
				logLevel: 'error',
				plugins: [
					{
						name: 'invisiproxy-dev-rebuilt',
						writeBundle() {
							if (ready)
								schedule(
									buildValues.inlineAssets &&
										this.environment.name !== 'client'
								);
						},
					},
				],
			});
			const watchers = (await Promise.all(
				watchedEnvironments().map((name) =>
					builder.build(builder.environments[name])
				)
			)) as Rolldown.RolldownWatcher[];
			await Promise.all(
				watchers.map(
					(watcher) =>
						new Promise<void>((resolve, reject) =>
							watcher.on('event', (event) => {
								if (event.code === 'END') resolve();
								else if (event.code === 'ERROR') {
									if (ready)
										logger.error(String(event.error));
									else reject(event.error);
								}
							})
						)
				)
			);
			logger.info(
				`[dev] Environments built in ${Math.round(performance.now() - startup)}ms; rendering documents...`
			);
			const renderStart = performance.now();
			await writeDocuments(server);
			logger.info(
				`[dev] Documents rendered in ${Math.round(performance.now() - renderStart)}ms`
			);
			ready = true;
			logger.info(
				`[dev] Rebuilt on startup in ${Math.round(performance.now() - startup)}ms`
			);

			server.middlewares.use((req, res, next) => {
				if (viteInternal.test(req.url || '')) return next();
				site.get().then((handler) => handler(req, res), next);
			});

			const root = server.config.root;
			const onChange = (event: string, file: string) => {
				const path = relative(root, file).replaceAll('\\', '/');
				if (
					path === 'config.json' ||
					(event !== 'change' &&
						/^(?:views\/(?!dist)|src\/client\/|locales\/)/.test(
							path
						))
				)
					void server.restart();
			};
			server.watcher.on('all', onChange);
			server.httpServer?.once('close', () => {
				closing = true;
				clearTimeout(timer);
				server.watcher.off('all', onChange);
				setSharedRenderer(undefined);
				for (const watcher of watchers) void watcher.close();
			});
		},
		hotUpdate({ file }) {
			const path = relative(
				this.environment.config.root,
				file
			).replaceAll('\\', '/');
			if (path.startsWith('views/')) return [];
			if (/^(?:src|locales)\//.test(path)) {
				schedule(/^(?:src\/client|locales)\//.test(path));
				return [];
			}
		},
	};
}
