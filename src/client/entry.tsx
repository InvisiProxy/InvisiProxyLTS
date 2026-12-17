import { renderToString } from 'solid-js/web';
import { setSiteValues, type SiteValues } from '../site.ts';
import Document from './Document.tsx';
import { pageDefinitions } from './pages.ts';
import type { PageDefinition } from './types.ts';
import { maskDocument } from '../obfuscation/mask-document.ts';

export function pageRoutes(): Record<string, string> {
	const definitions: Record<string, PageDefinition> = pageDefinitions;
	return Object.fromEntries(
		Object.entries(definitions).flatMap(([path, { route }]) =>
			(route === undefined ? [] : [route].flat()).map((name) => [
				name,
				path,
			])
		)
	);
}

export function renderDocuments(
	context: SiteValues,
	paths?: readonly string[]
) {
	setSiteValues({ ...context, pageNames: Object.keys(pageRoutes()) });
	const definitions = Object.entries(pageDefinitions).filter(
		([path]) => !paths || paths.includes(path)
	);
	const documents = Object.fromEntries(
		definitions.map(([path, definition]) => [
			path,
			maskDocument(
				'<!doctype html>\n' +
					renderToString(() => <Document {...definition} />)
			),
		])
	);
	return documents;
}
