import type { IncomingMessage, ServerResponse } from 'node:http';
import { createHmac, randomBytes } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { isIPv4, isIPv6 } from 'node:net';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { config } from '../config.ts';
import {
	linkCooldownMs,
	linkDailyLimit,
	linkRotationMs,
	maxTrackedClients,
	projectDir,
} from '../constants.ts';
import { visitorIp } from './visitor.ts';

const linksFile = pathToFileURL(resolve(projectDir, config.mirrorLinksFile));

export type ClientIp = (req: IncomingMessage) => string | undefined;

// The visitor's address, trusted only from the loopback reverse proxy: the
// Cloudflare stamp first for sites behind it, then NGINX's X-Real-IP
// (see visitor.ts).
export const defaultClientIp: ClientIp = visitorIp;

function json(
	res: ServerResponse,
	status: number,
	body: unknown,
	headers: Record<string, string | number> = {}
) {
	const payload = Buffer.from(JSON.stringify(body));
	res.writeHead(status, {
		'Cache-Control': 'no-store',
		'Content-Type': 'application/json; charset=utf-8',
		'Content-Length': payload.length,
		...headers,
	});
	res.end(payload);
}

function parseLinks(text: string) {
	const links = text
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter((line) => line && !line.startsWith('#'))
		.flatMap((line) => {
			try {
				const url = new URL(line);
				return ['https:', 'http:'].includes(url.protocol) &&
					!url.username &&
					!url.password
					? [url.href]
					: [];
			} catch {
				return [];
			}
		});
	return [...new Set(links)];
}

const ipv4Groups = (ip: string) => {
	const [a, b, c, d] = ip.split('.').map(Number);
	return [((a << 8) | b).toString(16), ((c << 8) | d).toString(16)];
};

function ipv6Groups(ip: string) {
	const split = (half: string) =>
		half
			? half
					.split(':')
					.flatMap((group) =>
						group.includes('.') ? ipv4Groups(group) : [group]
					)
			: [];
	const [head, tail] = ip.split('::');
	const left = split(head);
	const right = tail === undefined ? [] : split(tail);
	const gap = tail === undefined ? 0 : 8 - left.length - right.length;
	return [...left, ...Array(gap).fill('0'), ...right].map((group) =>
		Number.parseInt(group, 16).toString(16)
	);
}

// A client is an IPv4 address or an IPv6 /64. It keys the cooldown and the
// assigned link alike, so rotating addresses inside one IPv6 allocation never
// reveals a second mirror.
export function clientKey(address: string) {
	const ip = address.replace(/%.*$/, '').replace(/^::ffff:(?=[\d.]+$)/i, '');
	if (isIPv4(ip)) return ip;
	if (isIPv6(ip)) return `${ipv6Groups(ip).slice(0, 4).join(':')}::/64`;
	return ip;
}

// Rendezvous hashing: removing a dead link only moves the clients that had it.
function assignedLink(
	links: string[],
	area: string,
	epoch: number,
	key: Buffer
) {
	let best = links[0];
	let bestScore: Buffer | undefined;
	for (const link of links) {
		const score = createHmac('sha256', key)
			.update(`${epoch}\n${area}\n${link}`)
			.digest();
		if (!bestScore || Buffer.compare(score, bestScore) > 0) {
			best = link;
			bestScore = score;
		}
	}
	return best;
}

export interface DispenserOptions {
	maxClients?: number;
	dailyLimit?: number;
}

export function createLinkDispenser(
	file: URL = linksFile,
	clientIp: ClientIp = defaultClientIp,
	{
		maxClients = maxTrackedClients,
		dailyLimit = linkDailyLimit,
	}: DispenserOptions = {}
) {
	// Per process, so the assignments can't be computed from the source.
	const key = randomBytes(32);
	// Ordered oldest first: every request re-inserts its client.
	const requests = new Map<string, number>();
	// Links each client was dispensed, oldest first; entries from before the
	// current day don't count against the daily limit.
	const dispensed = new Map<string, number[]>();
	let cached: { mtimeMs: number; size: number; links: string[] } | undefined;

	async function loadLinks() {
		const { mtimeMs, size } = await stat(file);
		if (cached?.mtimeMs !== mtimeMs || cached.size !== size)
			cached = {
				mtimeMs,
				size,
				links: parseLinks(await readFile(file, 'utf8')),
			};
		return cached.links;
	}

	return async (req: IncomingMessage, res: ServerResponse) => {
		req.resume();
		const client = clientKey(clientIp(req) || '');
		const now = Date.now();
		// The daily limit runs on the same UTC day as the assignment epoch.
		const dayStart = Math.floor(now / linkRotationMs) * linkRotationMs;
		const nextRequest = requests.get(client) || 0;
		if (nextRequest > now)
			return json(
				res,
				429,
				{
					error: `Please wait ${linkCooldownMs / 1000} seconds and try again.`,
				},
				{ 'Retry-After': Math.ceil((nextRequest - now) / 1000) }
			);
		// Evicting the oldest clients when full keeps a flood of fresh
		// addresses from locking everyone else out.
		for (const [tracked, expires] of requests) {
			if (expires > now && requests.size < maxClients) break;
			requests.delete(tracked);
		}
		requests.delete(client);
		requests.set(client, now + linkCooldownMs);
		// Same eviction as above: entries that still count block the oldest
		// expired ones, and a flood of fresh addresses can't lock others out.
		for (const [tracked, served] of dispensed) {
			if (
				served.some((at) => at >= dayStart) &&
				dispensed.size < maxClients
			)
				break;
			dispensed.delete(tracked);
		}

		try {
			const links = await loadLinks();
			if (links.length) {
				const served = (dispensed.get(client) ?? []).filter(
					(at) => at >= dayStart
				);
				if (served.length >= dailyLimit && dailyLimit > 0)
					return json(
						res,
						429,
						{
							error: `You can only receive ${dailyLimit} mirror links per day. Please try again later.`,
						},
						{
							// Exactly how long until the allowance resets that day.
							'Retry-After': Math.ceil(
								(dayStart + linkRotationMs - now) / 1000
							),
						}
					);
				dispensed.set(client, [...served, now]);
				return json(res, 200, {
					link: assignedLink(
						links,
						client,
						Math.floor(now / linkRotationMs),
						key
					),
				});
			}
		} catch {}
		return json(res, 503, {
			error: 'No mirror links are available right now. Please check back later.',
		});
	};
}
