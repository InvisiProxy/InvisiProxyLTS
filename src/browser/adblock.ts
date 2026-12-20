export function matchesSite(
	hostname: string | null | undefined,
	site: string
): boolean {
	if (!hostname) return false;
	const entry = site
		.trim()
		.toLowerCase()
		.replace(/^\*?\.+/, '')
		.replace(/\.+$/, '');
	if (!entry) return false;
	const host = hostname.trim().toLowerCase().replace(/\.+$/, '');
	return host === entry || host.endsWith(`.${entry}`);
}

export function isAdblockException(
	hostnames: readonly (string | null | undefined)[],
	exceptions: readonly string[]
): boolean {
	return hostnames.some((hostname) =>
		exceptions.some((site) => matchesSite(hostname, site))
	);
}
