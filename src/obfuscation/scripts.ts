import { randomBytes } from 'node:crypto';
import { transformModules as transformSources } from '@sylvieisnton/merp';
import type { Plugin } from 'vite';
import { obfuscationEnabled } from '../config.ts';
import { obfuscatedMarker as marker } from '../constants.ts';
import { rewriteClassReferences } from './classes.ts';
import { scrubScramjetSignatures } from './scramjet-signatures.ts';
import {
	scrubEngineValues,
	scrubSettingKeys,
	scrubStorageKeys,
} from './settings.ts';
import { obfuscationState } from './state.ts';

export function stripObfuscatedMarker(source: string): string {
	return source.trimStart().startsWith(marker)
		? source.replace(marker, '')
		: source;
}

function transformScript(
	source: string,
	name: string,
	rewriteClasses: boolean
): string {
	if (!obfuscationEnabled()) return source;
	if (!source.trim() || source.trimStart().startsWith(marker)) return source;
	const scrubbed = scrubSettingKeys(source);
	const classScrubbed = rewriteClasses
		? rewriteClassReferences(scrubbed, name)
		: scrubbed;
	// Setting keys ship only in site scripts; vendor bundles never touch
	// browser storage. The storage-name suffixes go last, after class
	// rewriting, so class names that contain a part are left alone.
	const prepared = scrubEngineValues(
		scrubStorageKeys(scrubScramjetSignatures(classScrubbed))
	);
	const result = transformSources(
		{ [rewriteClasses ? 'script.js' : name]: prepared },
		{
			seed: `${obfuscationState().seed}:${randomBytes(16).toString('hex')}`,
			renameFiles: false,
			preservePublicNames: true,
			escapeCharacters: rewriteClasses,
		}
	);
	return marker + result.transformed[0].text;
}

function scrubVendorLogs(source: string) {
	return source
		.replaceAll('loaded libcurl.js v', 'loaded transport v')
		.replaceAll('running libcurl.js v', 'running transport v');
}

export function obfuscateScript(source: string, name: string): string {
	return transformScript(source, name, true);
}

export function obfuscateVendorScript(source: string, name: string): string {
	return scrubVendorLogs(transformScript(source, name, false));
}

export function browserObfuscationPlugin(): Plugin {
	return {
		name: 'invisiproxy-obfuscation',
		apply: 'build',
		enforce: 'post',
		// Runs before the bundler's minifier, whose output escapes quoted
		// strings into \x sequences the signature replacements cannot match.
		async renderChunk(code) {
			const scrubbed = scrubEngineValues(scrubSettingKeys(code));
			if (scrubbed === code) return null;
			return { code: scrubbed, map: null };
		},
		generateBundle(_options, bundle) {
			if (!obfuscationEnabled()) return;
			for (const output of Object.values(bundle)) {
				if (output.type === 'chunk') {
					output.code = obfuscateScript(output.code, output.fileName);
					output.map = null;
				}
			}
		},
	};
}
