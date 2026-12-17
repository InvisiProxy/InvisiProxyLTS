import type { IncomingMessage, ServerResponse } from 'node:http';
import { isIPv4 } from 'node:net';
import type { TLSSocket } from 'node:tls';

function isLocalhost(host: string | undefined) {
	if (!host) return false;
	try {
		const hostname = new URL(`http://${host}`).hostname.replace(/\.$/, '');
		return (
			hostname === 'localhost' ||
			hostname.endsWith('.localhost') ||
			(isIPv4(hostname) && hostname.startsWith('127.')) ||
			hostname === '[::1]'
		);
	} catch {
		return false;
	}
}

export function applyOriginHeaders(
	req: IncomingMessage,
	res: ServerResponse,
	development: boolean
) {
	const forwarded = req.headers['x-forwarded-proto'];
	const https =
		(req.socket as TLSSocket).encrypted === true ||
		(typeof forwarded === 'string' &&
			forwarded.split(',', 1)[0].trim() === 'https');
	if (!https && !isLocalhost(req.headers.host)) return false;
	res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
	res.setHeader('Origin-Agent-Cluster', '?1');
	if (https && !development)
		res.setHeader(
			'Strict-Transport-Security',
			'max-age=31536000; includeSubDomains'
		);
	return true;
}
