import type { ProxyTransport } from '@mercuryworkshop/proxy-transports';
import type { Controller, Frame } from '@mercuryworkshop/scramjet-controller';
import '@mercuryworkshop/scramjet';
import type { ProxyEngine, RammerheadFrame } from './rammerhead.ts';

type ProxyFrame = Frame | RammerheadFrame;

declare global {
	interface InvisiScramjet {
		engine: ProxyEngine;
		controller?: Controller;
		frame: ProxyFrame | null;
		createFrame: (
			element: HTMLIFrameElement,
			onUrl?: (url: string) => void
		) => ProxyFrame;
		getTransport: () => ProxyTransport | Promise<ProxyTransport>;
		ready: boolean;
	}

	interface Window {
		$invisiScramjet?: InvisiScramjet;
		$invisiScramjetError?: unknown;
		$invisiScramjetInitializing?: Promise<void>;
		$invisiParticles?: () => void;
	}
	const AOS: { init(options?: Record<string, unknown>): void };
}
