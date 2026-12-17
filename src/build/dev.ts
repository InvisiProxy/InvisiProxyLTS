import {
	mkdirSync,
	mkdtempSync,
	renameSync,
	rmSync,
	writeFileSync,
} from 'node:fs';
import type { IncomingMessage } from 'node:http';
import type { Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Plugin, ViteDevServer } from 'vite';
import { config } from '../config.ts';
import { developmentEnv } from '../constants.ts';
import type { FinalwispInstances } from '../server/finalwisp.ts';
import { applyOriginHeaders } from '../server/headers.ts';
import type { SiteHandler } from '../server/handler.ts';
import {
	isRammerheadPath,
	type RammerheadServer,
	startRammerhead,
} from '../server/rammerhead.ts';
import { developmentAssets } from './dev-assets.ts';
import type { LoadRenderer } from './render.ts';

type HandlerModule = typeof import('../server/handler.ts');

const viteInternal = /\/(?:@vite\/|@id\/|@fs\/|__vite|node_modules\/)/;
const outputPrefix = join(tmpdir(), 'invisiproxy-dev-');

async function writeDocuments(
	outDir: string,
	base: string,
	load: LoadRenderer
) {
	const { renderSite } = await import('./render.ts');
	const files = await renderSite({
		load,
		fresh: true,
		head: `<script type="module" src="${base}@vite/client"></script>`,
	});
	for (const [path, content] of Object.entries(files)) {
		const target = join(outDir, path);
		mkdirSync(dirname(target), { recursive: true });
		writeFileSync(`${target}.tmp`, content);
		renameSync(`${target}.tmp`, target);
	}
}

function attachFinalwisp(server: ViteDevServer) {
	const httpServer = server.httpServer;
	if (!httpServer || config.manageWisp === false) return;
	let started: Promise<FinalwispInstances> | undefined;
	const wisp = () => import('../server/wisp.ts');
	httpServer.once('listening', () => {
		started = import('../server/finalwisp.ts')
			.then(({ startFinalwispInstances }) => startFinalwispInstances())
			.catch((error) => {
				server.config.logger.error(
					`Could not start FinalWisp: ${error}`
				);
				return new Map();
			});
	});
	const upgrade = (req: IncomingMessage, socket: Socket, head: Buffer) => {
		void wisp().then(async ({ wispRegion, fromOwnSite }) => {
			const region = wispRegion(req.url);
			if (region === null) return;
			if (!fromOwnSite(req)) return socket.destroy();
			const instances = await started;
			if (socket.destroyed) return;
			const worker = instances?.get(region);
			if (worker) worker.route(req, socket, head);
			else
				socket.end(
					'HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n'
				);
		});
	};
	httpServer.on('upgrade', upgrade);
	httpServer.once('close', () => {
		httpServer.off('upgrade', upgrade);
		void started?.then(async (instances) => {
			const { stopFinalwispInstances } = await import(
				'../server/finalwisp.ts'
			);
			await stopFinalwispInstances(instances);
		});
	});
	return async (url?: string) => {
		const { wispRegion } = await wisp();
		const region = wispRegion(url);
		if (region === null) return;
		const instances = await started;
		return (await instances?.get(region)?.waitUntilReady(2000)) ?? false;
	};
}

export function siteDevPlugin(): Plugin {
	let refresh = (_render: boolean) => {};
	let close: (() => Promise<void>) | undefined;
	return {
		name: 'invisiproxy-site-dev',
		apply: 'serve',
		config() {
			return {
				server: {
					watch: {
						ignored: [`${outputPrefix.replaceAll('\\', '/')}*/**`],
					},
				},
			};
		},
		configureServer(server) {
			process.env[developmentEnv] = '1';
			const outDir = mkdtempSync(outputPrefix);
			const root = pathToFileURL(outDir + sep);
			const wispReady = attachFinalwisp(server);
			let rammerhead: RammerheadServer | undefined;
			const getRammerhead = (url: string | undefined) => {
				if (!isRammerheadPath(url)) return;
				rammerhead ??= startRammerhead();
				return rammerhead;
			};
			const upgrade = (
				req: IncomingMessage,
				socket: Socket,
				head: Buffer
			) => {
				const proxy = getRammerhead(req.url);
				if (proxy && !proxy.handleUpgrade(req, socket, head))
					socket.destroy();
			};
			server.httpServer?.on('upgrade', upgrade);
			const load: LoadRenderer = () =>
				server.ssrLoadModule(
					'/src/client/entry.tsx'
				) as ReturnType<LoadRenderer>;

			let timer: ReturnType<typeof setTimeout> | undefined;
			let handler: Promise<SiteHandler> | undefined;
			let documents: Promise<void> | undefined;
			let renderNeeded = true;
			let closing = false;
			refresh = (render) => {
				if (closing) return;
				handler = undefined;
				renderNeeded ||= render;
				clearTimeout(timer);
				timer = setTimeout(() => {
					server.ws.send({ type: 'full-reload', path: '*' });
				}, 25);
			};
			const assets = developmentAssets(server, outDir, load, () =>
				refresh(false)
			);
			const getHandler = () => {
				if (handler) return handler;
				if (renderNeeded) {
					renderNeeded = false;
					documents = Promise.resolve(documents)
						.catch(() => {})
						.then(() =>
							writeDocuments(outDir, server.config.base, load)
						);
				}
				const pending = Promise.all([
					server.ssrLoadModule('/src/server/handler.ts'),
					documents,
				]).then(([site]) =>
					(site as HandlerModule).createSiteHandler({
						root,
						prepareAsset: assets.prepare,
					})
				);
				handler = pending;
				void pending.catch(() => {
					if (handler === pending) {
						handler = undefined;
						renderNeeded = true;
					}
				});
				return pending;
			};

			server.middlewares.use((req, res, next) => {
				if (getRammerhead(req.url)?.handle(req, res)) return;
				if (viteInternal.test(req.url || '')) {
					applyOriginHeaders(req, res, true);
					return next();
				}
				void (async () => {
					if (wispReady && req.method === 'HEAD') {
						const ready = await wispReady(req.url);
						if (ready !== undefined) {
							applyOriginHeaders(req, res, true);
							res.setHeader('Cache-Control', 'no-store');
							res.statusCode = ready ? 204 : 503;
							return res.end();
						}
					}
					const handle = await getHandler();
					await handle(req, res);
				})().catch(next);
			});

			const onChange = (event: string, file: string) => {
				const path = relative(server.config.root, file).replaceAll(
					'\\',
					'/'
				);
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
			close = async () => {
				closing = true;
				clearTimeout(timer);
				server.watcher.off('all', onChange);
				server.httpServer?.off('upgrade', upgrade);
				rammerhead?.close();
				await Promise.allSettled([
					handler ?? documents,
					assets.close(),
				]);
				rmSync(outDir, { force: true, recursive: true });
			};
		},
		async closeBundle() {
			if (this.environment.name === 'client') await close?.();
		},
		hotUpdate({ file }) {
			const path = relative(
				this.environment.config.root,
				file
			).replaceAll('\\', '/');
			if (path.startsWith('views/')) return [];
			if (/^(?:src|locales)\//.test(path)) {
				refresh(/^(?:src\/client|locales)\//.test(path));
				return [];
			}
		},
	};
}
