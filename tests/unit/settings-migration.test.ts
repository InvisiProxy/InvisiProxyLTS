import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
	migrateLegacyStorage,
	migrateSettings,
	settingsMigrationVersion,
} from '../../src/browser/settings-migration.ts';

class MemoryStorage implements Storage {
	private data = new Map<string, string>();

	get length() {
		return this.data.size;
	}

	clear() {
		this.data.clear();
	}

	getItem(key: string) {
		return this.data.get(key) ?? null;
	}

	key(index: number) {
		return [...this.data.keys()][index] ?? null;
	}

	removeItem(key: string) {
		this.data.delete(key);
	}

	setItem(key: string, value: string) {
		this.data.set(key, value);
	}
}

describe('Stored settings migration', () => {
	test('The forced Tor region is dropped once; a deliberate choice can be remade.', () => {
		// Both the tokenized spelling (this build writes it) and the plain
		// one (builds from before the tokenized keys) are repaired.
		const settings = { UseSocks5: 'tor' };
		const migrated = migrateSettings(settings);
		assert.equal('UseSocks5' in migrated, false);
		assert.equal(migrated.SettingsMigrated, settingsMigrationVersion);
		assert.equal(migrateSettings({ UseSocks5: 'eu' }).UseSocks5, 'eu');
	});

	test('Already-migrated settings are left alone.', () => {
		const settings = {
			SettingsMigrated: settingsMigrationVersion,
			UseSocks5: 'eu',
		};
		assert.equal(migrateSettings(settings), settings);
	});

	test('Storage from the previous namespace is copied once and removed.', () => {
		const old = atob('bmV0LXRpbWU=');
		const storage = new MemoryStorage();
		storage.setItem(`${old}-storage`, '{"Theme":"light"}');
		storage.setItem(`${old}-bookmarks`, '[]');
		storage.setItem(`${old}-loader-key`, 'agent');
		storage.setItem('unrelated', 'keep');
		migrateLegacyStorage(storage, 'new-build');
		assert.equal(storage.getItem('new-build-storage'), '{"Theme":"light"}');
		assert.equal(storage.getItem('new-build-bookmarks'), '[]');
		assert.equal(storage.getItem('new-build-loader-key'), 'agent');
		assert.equal(storage.getItem(`${old}-storage`), null);
		assert.equal(storage.getItem('unrelated'), 'keep');
	});

	test('Other keys are never touched.', () => {
		const settings = {
			UseSocks5: 'tor',
			Theme: 'light',
			Icon: 'https://example.com/favicon.ico',
		};
		const { UseSocks5, ...rest } = migrateSettings(settings);
		assert.equal(UseSocks5, undefined);
		assert.deepEqual(rest, {
			Theme: 'light',
			Icon: 'https://example.com/favicon.ico',
			SettingsMigrated: settingsMigrationVersion,
		});
	});
});
