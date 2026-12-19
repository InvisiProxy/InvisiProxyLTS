import type { EventEmitter } from 'node:events';
import { mkdirSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import type { Duplex } from 'node:stream';
import { projectDir } from '../constants.ts';
import { visitorIp } from './visitor.ts';

const require = createRequire(import.meta.url);

interface RammerheadServerInfo {
	hostname: string;
	port: number;
	crossDomainPort?: number;
	protocol: string;
	wss?: unknown;
}

interface RammerheadLogger {
	info(...args: unknown[]): void;
	warn(...args: unknown[]): void;
	error(...args: unknown[]): void;
}

interface RammerheadProxy {
	server1: EventEmitter;
	wss1: unknown;
	rewriteServerHeaders: Record<
		string,
		((value?: string) => string | undefined) | null
	>;
	_rewriteServerInfo(req: IncomingMessage): RammerheadServerInfo;
	GET(
		route: string,
		handler:
			| Record<string, unknown>
			| ((req: IncomingMessage, res: ServerResponse) => void)
	): void;
	close(): void;
}

interface RammerheadSession {
	data: Record<string, unknown>;
	serializeSession(): string;
}

interface RammerheadSessionStore {
	keys(): string[];
	has(id: string): boolean;
	add(id: string): RammerheadSession;
	delete(id: string): boolean;
	addSerializedSession(id: string, serializedSession: string): void;
	attachToProxy(proxy: RammerheadProxy): void;
}

interface RammerheadModule {
	RammerheadProxy: new (options: {
		logger: RammerheadLogger;
		loggerGetIP: (req: IncomingMessage) => string;
		bindingAddress: string;
		port: number;
		crossDomainPort: number | null;
		dontListen: boolean;
		ssl: null;
		getServerInfo: (req: IncomingMessage) => RammerheadServerInfo;
		disableLocalStorageSync: boolean;
		disableHttp2: boolean;
		requestTimeoutAjax: number;
		requestTimeoutPage: number;
		stuckRequestTimeout: number;
	}) => RammerheadProxy;
	RammerheadLogging: new (options: {
		logLevel: string;
		generatePrefix: (level: string) => string;
	}) => RammerheadLogger;
	RammerheadSessionFileCache: new (options: {
		logger: RammerheadLogger;
		saveDirectory: string;
		cacheTimeout: number;
		cacheCheckInterval: number;
		deleteUnused: boolean;
		deleteCorruptedSessions: boolean;
		staleCleanupOptions: {
			staleTimeout: number;
			maxToLive: number | null;
			staleCheckInterval: number;
		};
	}) => RammerheadSessionStore;
	generateId: () => string;
}

const servicePaths = new Set([
	'/api/dictionary',
	'/deletesession',
	'/editsession',
	'/hammerhead.js',
	'/iframe-task.js',
	'/mainport',
	'/messaging',
	'/needpassword',
	'/newsession',
	'/rammerhead.js',
	'/sessionexists',
	'/syncLocalStorage',
	'/task.js',
	'/transport-worker.js',
	'/worker-hammerhead.js',
]);

const sessionSegment = /^[a-z0-9]{32}(?:[!*][^/]*)?$/i;

export function isRammerheadPath(url: string | undefined): boolean {
	const path = (url ?? '/').split(/[?#]/, 1)[0];
	if (servicePaths.has(path)) return true;
	if (path.startsWith('/api/cloudflare-bulldozer')) return true;
	const segment = path.split('/')[1] ?? '';
	return sessionSegment.test(segment);
}

const firstHeader = (value: string | string[] | undefined) =>
	(Array.isArray(value) ? value[0] : value)?.split(',')[0].trim() ?? '';

function normalizeHttp2Headers(req: IncomingMessage) {
	if (req.httpVersionMajor !== 2) return;
	const headers = Object.fromEntries(
		Object.entries(req.headers).filter(([name]) => !name.startsWith(':'))
	);
	headers.host ??= req.headers[':authority'];
	Object.defineProperty(req, 'headers', { value: headers, writable: true });
}

function protocolFor(req: IncomingMessage): string {
	const forwarded = firstHeader(req.headers['x-forwarded-proto']);
	if (forwarded === 'https' || forwarded === 'http') return `${forwarded}:`;
	return (req.socket as Duplex & { encrypted?: boolean }).encrypted
		? 'https:'
		: 'http:';
}

function serverInfo(req: IncomingMessage): RammerheadServerInfo {
	const host =
		firstHeader(req.headers['x-forwarded-host']) ||
		firstHeader(req.headers.host) ||
		'localhost';
	const protocol = protocolFor(req);
	let hostname = host;
	let port = protocol === 'https:' ? 443 : 80;
	try {
		const parsed = new URL(`${protocol}//${host}`);
		hostname = parsed.hostname;
		if (parsed.port) port = Number(parsed.port);
	} catch {}
	return { hostname, port, protocol };
}

function dispatch(
	server: EventEmitter,
	event: 'request' | 'upgrade',
	...args: unknown[]
) {
	const listeners = server.listeners(event);
	if (!listeners.length) return false;
	for (const listener of listeners) {
		const failed = (error: unknown) => {
			console.error(`Rammerhead ${event} handler failed`, error);
			const target = args[1] as { destroy?: () => void } | undefined;
			try {
				target?.destroy?.();
			} catch {}
		};
		try {
			const result: unknown = listener.apply(server, args);
			if (result instanceof Promise) result.catch(failed);
		} catch (error) {
			failed(error);
		}
	}
	return true;
}

export interface RammerheadServer {
	handle(req: IncomingMessage, res: ServerResponse): boolean;
	handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): boolean;
	close(): void;
}

export function startRammerhead(): RammerheadServer {
	const rammerhead = require('rammerhead') as RammerheadModule;
	const logger = new rammerhead.RammerheadLogging({
		logLevel: 'warn',
		generatePrefix: (level) => `[Rammerhead] [${level.toUpperCase()}] `,
	});
	const proxy = new rammerhead.RammerheadProxy({
		logger,
		loggerGetIP: visitorIp,
		bindingAddress: '127.0.0.1',
		port: 80,
		crossDomainPort: null,
		dontListen: true,
		ssl: null,
		getServerInfo: serverInfo,
		disableLocalStorageSync: false,
		disableHttp2: false,
		requestTimeoutAjax: 2 * 60 * 1000,
		requestTimeoutPage: 25 * 1000,
		stuckRequestTimeout: 3 * 60 * 1000,
	});

	proxy.rewriteServerHeaders['x-frame-options'] = null;
	for (const header of [
		'connection',
		'keep-alive',
		'proxy-connection',
		'te',
		'transfer-encoding',
		'upgrade',
	])
		proxy.rewriteServerHeaders[header] = null;

	const rewriteServerInfo = proxy._rewriteServerInfo.bind(proxy);
	proxy._rewriteServerInfo = (req) => ({
		...rewriteServerInfo(req),
		wss: proxy.wss1,
	});

	const sessionsDir = join(projectDir, 'private/rammerhead-sessions');
	mkdirSync(sessionsDir, { recursive: true });
	const sessionStore = new rammerhead.RammerheadSessionFileCache({
		logger,
		saveDirectory: sessionsDir,
		cacheTimeout: 1000 * 60 * 10,
		cacheCheckInterval: 1000 * 60 * 5,
		deleteUnused: true,
		deleteCorruptedSessions: true,
		staleCleanupOptions: {
			staleTimeout: 1000 * 60 * 60 * 24,
			maxToLive: 1000 * 60 * 60 * 24 * 3,
			staleCheckInterval: 1000 * 60 * 60,
		},
	});
	sessionStore.attachToProxy(proxy);

	const maxSessions = 10_000;
	proxy.GET('/newsession', (_req, res) => {
		res.setHeader('Cache-Control', 'no-store');
		if (sessionStore.keys().length >= maxSessions) {
			res.statusCode = 503;
			return res.end('too many sessions');
		}
		const id = rammerhead.generateId();
		sessionStore.add(id);
		res.end(id);
	});
	proxy.GET('/sessionexists', (req, res) => {
		const id = new URL(req.url ?? '/', 'http://a').searchParams.get('id');
		res.setHeader('Cache-Control', 'no-store');
		res.end(id && sessionStore.has(id) ? 'exists' : 'not found');
	});
	proxy.GET('/deletesession', (req, res) => {
		const id = new URL(req.url ?? '/', 'http://a').searchParams.get('id');
		if (id) sessionStore.delete(id);
		res.setHeader('Cache-Control', 'no-store');
		res.end('Success');
	});

	return {
		handle(req, res) {
			if (!isRammerheadPath(req.url)) return false;
			normalizeHttp2Headers(req);
			return dispatch(proxy.server1, 'request', req, res);
		},
		handleUpgrade(req, socket, head) {
			if (!isRammerheadPath(req.url)) return false;
			if ((req.url ?? '').split('?')[0] === '/messaging') return false;
			return dispatch(proxy.server1, 'upgrade', req, socket, head);
		},
		close() {
			proxy.close();
		},
	};
}
