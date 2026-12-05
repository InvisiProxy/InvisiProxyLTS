import type { IncomingMessage } from 'node:http';

// A reverse proxy on the same host makes every request arrive from loopback,
// so only then can its forwarded headers be trusted for the visitor's address.
// Cloudflare stamps CF-Connecting-IP at its edge and NGINX forwards it even
// without real_ip configuration, so prefer it for sites behind Cloudflare;
// X-Real-IP covers plain NGINX deployments.
const loopback = /^(?:::ffff:)?127\.|^::1$/;

const firstHeader = (value: string | string[] | undefined) =>
	(Array.isArray(value) ? value[0] : value)?.trim() ?? '';

export function visitorIp(req: IncomingMessage): string {
	const remote = req.socket.remoteAddress ?? '';
	if (!loopback.test(remote)) return remote;
	return (
		firstHeader(req.headers['cf-connecting-ip']) ||
		firstHeader(req.headers['x-real-ip']) ||
		remote
	);
}
