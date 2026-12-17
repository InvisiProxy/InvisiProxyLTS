import type { Rolldown, ViteDevServer } from 'vite';
import type { LoadRenderer } from './render.ts';

export function developmentAssets(
	server: ViteDevServer,
	outDir: string,
	load: LoadRenderer,
	reload: () => void
) {
	const builds = new Map<string, Promise<void>>();
	const watchers = new Set<Rolldown.RolldownWatcher>();
	let closed = false;
	let setup: ReturnType<typeof createBuild> | undefined;

	async function createBuild() {
		const [
			{ createBuilder },
			{ default: solid },
			{ scriptEnvironment, siteBuildPlugin },
			{ siteFiles, siteScripts },
			{ gustPageFile },
		] = await Promise.all([
			import('vite'),
			import('vite-plugin-solid'),
			import('./plugin.ts'),
			import('./sources.ts'),
			import('../gust/index.ts'),
		]);
		const files = siteFiles();
		const targets = new Map(
			files.map(({ target, kind }) => [
				target,
				kind === 'style' ? 'styles' : 'client',
			])
		);
		siteScripts(files).forEach(({ target }, index) => {
			targets.set(target, scriptEnvironment(index));
		});
		targets.set(gustPageFile, 'client');
		targets.set('assets/ico/wind.svg', 'client');
		const builder = await createBuilder({
			configFile: false,
			root: server.config.root,
			base: server.config.base,
			publicDir: false,
			logLevel: 'error',
			plugins: [
				...siteBuildPlugin({ outDir, files, load }),
				solid({ ssr: true }),
			],
		});
		return { builder, targets };
	}

	async function prepare(file: string) {
		setup ??= createBuild();
		const { builder, targets } = await setup;
		const name =
			targets.get(file) ??
			(file.startsWith('assets/webfonts/') ? 'client' : undefined);
		if (!name || closed) return;
		let pending = builds.get(name);
		if (pending) return pending;

		pending = (async () => {
			const watcher = (await builder.build(
				builder.environments[name]
			)) as Rolldown.RolldownWatcher;
			watchers.add(watcher);
			let ready = false;
			await new Promise<void>((resolve, reject) => {
				watcher.on('event', (event) => {
					if (event.code === 'END') {
						if (ready) reload();
						else {
							ready = true;
							resolve();
						}
					} else if (event.code === 'ERROR') {
						if (ready)
							server.config.logger.error(String(event.error));
						else {
							void watcher.close();
							watchers.delete(watcher);
							reject(event.error);
						}
					}
				});
			});
		})();
		builds.set(name, pending);
		try {
			await pending;
		} catch (error) {
			builds.delete(name);
			throw error;
		}
	}

	return {
		prepare(file: string) {
			if (file === 'assets/json/splash.json') return;
			return prepare(file);
		},
		async close() {
			closed = true;
			await Promise.allSettled(builds.values());
			await Promise.all([...watchers].map((watcher) => watcher.close()));
		},
	};
}
