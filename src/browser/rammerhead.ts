import { values } from '../site.ts';

export type ProxyEngine = 'scramjet' | 'rammerhead';

const engineTokens = () =>
	values.engineTokens ?? {
		primary: 'scramjet',
		secondary: 'rammerhead',
	};

const legacySecondary = atob('cmFtbWVyaGVhZA==');

export function selectedProxyEngine(stored: unknown): ProxyEngine {
	return stored === engineTokens().secondary || stored === legacySecondary
		? 'rammerhead'
		: 'scramjet';
}

export function proxyEngineStored(engine: ProxyEngine): string | null {
	return engine === 'rammerhead' ? engineTokens().secondary : null;
}

export function proxyEngineValue(engine: ProxyEngine): string {
	return engine === 'rammerhead'
		? engineTokens().secondary
		: engineTokens().primary;
}

const baseDictionary =
	'0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz~-';
const shuffledIndicator = '_rhs';
const mod = (n: number, m: number) => ((n % m) + m) % m;

export class StrShuffler {
	readonly dictionary: string;

	constructor(dictionary: string) {
		this.dictionary = dictionary;
	}

	shuffle(value: string): string {
		if (value.startsWith(shuffledIndicator)) return value;
		let shuffled = '';
		for (let i = 0; i < value.length; i++) {
			const char = value.charAt(i);
			const index = baseDictionary.indexOf(char);
			if (char === '%' && value.length - i >= 3) {
				shuffled += char + value.charAt(++i) + value.charAt(++i);
			} else if (index === -1) {
				shuffled += char;
			} else {
				shuffled += this.dictionary.charAt(
					mod(index + i, baseDictionary.length)
				);
			}
		}
		return shuffledIndicator + shuffled;
	}

	unshuffle(value: string): string {
		if (!value.startsWith(shuffledIndicator)) return value;
		value = value.slice(shuffledIndicator.length);
		let unshuffled = '';
		for (let i = 0; i < value.length; i++) {
			const char = value.charAt(i);
			const index = this.dictionary.indexOf(char);
			if (char === '%' && value.length - i >= 3) {
				unshuffled += char + value.charAt(++i) + value.charAt(++i);
			} else if (index === -1) {
				unshuffled += char;
			} else {
				unshuffled += baseDictionary.charAt(
					mod(index - i, baseDictionary.length)
				);
			}
		}
		return unshuffled;
	}
}

export interface RammerheadSession {
	id: string;
	shuffler: StrShuffler | null;
}

interface StoredSession {
	id?: string;
	dictionary?: string | null;
}

const sessionKey = (namespace: string) => `${namespace}-rammerhead-session`;

function readStoredSession(storage: Storage, namespace: string): StoredSession {
	try {
		const parsed = JSON.parse(storage.getItem(sessionKey(namespace)) ?? '');
		return parsed && typeof parsed === 'object' ? parsed : {};
	} catch {
		return {};
	}
}

async function sessionExists(id: string): Promise<boolean> {
	try {
		const response = await fetch(
			`/sessionexists?id=${encodeURIComponent(id)}`,
			{ cache: 'no-store' }
		);
		return response.ok && (await response.text()).trim() === 'exists';
	} catch {
		return false;
	}
}

async function createSession(): Promise<string> {
	const response = await fetch('/newsession', { cache: 'no-store' });
	if (!response.ok)
		throw new Error(
			`Rammerhead session creation failed (${response.status}).`
		);
	const id = (await response.text()).trim();
	if (!/^[a-z0-9]{32}$/i.test(id))
		throw new Error('Rammerhead returned an invalid session id.');
	return id;
}

async function fetchDictionary(id: string): Promise<string | null> {
	try {
		const response = await fetch(
			`/api/dictionary?id=${encodeURIComponent(id)}`,
			{ cache: 'no-store' }
		);
		if (!response.ok) return null;
		const text = await response.text();
		if (!text) return null;
		const parsed: unknown = JSON.parse(text);
		return typeof parsed === 'string' ? parsed : null;
	} catch {
		return null;
	}
}

let pendingSession: Promise<RammerheadSession> | null = null;

export function ensureRammerheadSession(
	storage: Storage,
	namespace: string
): Promise<RammerheadSession> {
	pendingSession ??= (async () => {
		const stored = readStoredSession(storage, namespace);
		let id =
			typeof stored.id === 'string' && (await sessionExists(stored.id))
				? stored.id
				: null;
		let dictionary =
			id && typeof stored.dictionary === 'string'
				? stored.dictionary
				: null;
		if (!id) {
			id = await createSession();
			dictionary = await fetchDictionary(id);
		} else if (!dictionary) {
			dictionary = await fetchDictionary(id);
		}
		storage.setItem(
			sessionKey(namespace),
			JSON.stringify({ id, dictionary })
		);
		return {
			id,
			shuffler: dictionary ? new StrShuffler(dictionary) : null,
		};
	})().catch((error: unknown) => {
		pendingSession = null;
		throw error;
	});
	return pendingSession;
}

const sessionPath = /^\/([a-z0-9]{32})(?:[!*][^/]*)?\/([\s\S]*)$/i;

export function rammerheadProxyPath(
	session: RammerheadSession,
	target: string
): string {
	let url: URL;
	try {
		url = new URL(target);
	} catch {
		return '';
	}
	if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
	const destination = session.shuffler
		? session.shuffler.shuffle(url.href)
		: url.href;
	return `/${session.id}/${destination}`;
}

export function rammerheadTargetUrl(
	href: string,
	shuffler: StrShuffler | null
): string | null {
	let parsed: URL;
	try {
		parsed = new URL(href);
	} catch {
		return null;
	}
	const match = sessionPath.exec(
		parsed.pathname + parsed.search + parsed.hash
	);
	if (!match) return null;
	let target = match[2];
	if (shuffler) target = shuffler.unshuffle(target);
	else if (target.startsWith(shuffledIndicator)) return null;
	try {
		const url = new URL(target);
		return url.protocol === 'http:' || url.protocol === 'https:'
			? url.href
			: null;
	} catch {
		return null;
	}
}

export interface RammerheadFrame {
	element: HTMLIFrameElement;
	go(url: string): void;
	reload(): void;
	back(): void;
	forward(): void;
}

export function createRammerheadFrame(
	element: HTMLIFrameElement,
	session: RammerheadSession,
	onUrl?: (url: string) => void
): RammerheadFrame {
	let currentPath = '';
	const update = () => {
		let href = '';
		try {
			href = element.contentWindow?.location.href ?? '';
		} catch {
			return;
		}
		const target = rammerheadTargetUrl(href, session.shuffler);
		if (target) onUrl?.(target);
	};
	element.addEventListener('load', () => {
		update();
		const win = element.contentWindow;
		if (!win) return;
		try {
			win.addEventListener('popstate', update);
			win.addEventListener('hashchange', update);
			const { pushState, replaceState } = win.history;
			win.history.pushState = function (
				this: History,
				...args: Parameters<History['pushState']>
			) {
				const result = pushState.apply(this, args);
				update();
				return result;
			};
			win.history.replaceState = function (
				this: History,
				...args: Parameters<History['replaceState']>
			) {
				const result = replaceState.apply(this, args);
				update();
				return result;
			};
		} catch {}
	});
	return {
		element,
		go(url) {
			const path = rammerheadProxyPath(session, url);
			if (!path) return;
			currentPath = path;
			element.src = path;
		},
		reload() {
			try {
				element.contentWindow?.location.reload();
			} catch {
				if (currentPath) element.src = currentPath;
			}
		},
		back() {
			try {
				element.contentWindow?.history.back();
			} catch {}
		},
		forward() {
			try {
				element.contentWindow?.history.forward();
			} catch {}
		},
	};
}

export async function createRammerheadEngine(
	storage: Storage,
	namespace: string
) {
	let session: RammerheadSession;
	try {
		session = await ensureRammerheadSession(storage, namespace);
	} catch (error) {
		console.warn(
			'Rammerhead is unavailable. Falling back to Scramjet.',
			error
		);
		return null;
	}
	return {
		engine: 'rammerhead' as const,
		createFrame: (
			element: HTMLIFrameElement,
			onUrl?: (url: string) => void
		) => createRammerheadFrame(element, session, onUrl),
	};
}
