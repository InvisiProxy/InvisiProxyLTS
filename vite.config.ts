import { readFileSync } from 'node:fs';
import { defineConfig, type UserConfig } from 'vite';
import solid from 'vite-plugin-solid';
import { siteDevPlugin } from './src/build/dev.ts';
import { serverPort, serverUrl } from './src/config.ts';

function developmentHttps() {
	const cert = process.env.DEV_HTTPS_CERT;
	const key = process.env.DEV_HTTPS_KEY;
	if (!cert && !key) return;
	if (!cert || !key)
		throw new Error(
			'Set both DEV_HTTPS_CERT and DEV_HTTPS_KEY for dev HTTPS.'
		);
	return { cert: readFileSync(cert), key: readFileSync(key) };
}

export default defineConfig(
	async ({ command }): Promise<UserConfig> => ({
		base: serverUrl.pathname,
		publicDir: false,
		plugins: [
			command === 'serve'
				? siteDevPlugin()
				: (await import('./src/build/plugin.ts')).siteBuildPlugin(),
			solid({ ssr: true }),
		],
		server: {
			host: true,
			allowedHosts: true,
			port: serverPort,
			strictPort: true,
			https: command === 'serve' ? developmentHttps() : undefined,
			hmr: { path: '@vite/hmr' },
			watch: {
				ignored: [
					'**/views/dist/**',
					'**/views/dist-new/**',
					'**/dist/**',
				],
			},
		},
	})
);
