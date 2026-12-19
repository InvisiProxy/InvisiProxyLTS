import type {
	Frame,
	ManagedPlugin,
} from '@mercuryworkshop/scramjet-controller';

type ManagedPluginCtor = new (
	name: string,
	dependencies: string[]
) => ManagedPlugin;

/**
 * Runs a callback whenever the URL of a Frame changes.
 * Includes hash changes and history.pushState/replaceState.
 * For only true navigation events, use the Frame.hooks.init.post hook.
 *
 * The class is built lazily: the shell page loads the scramjet bundles
 * (which define the controller global) before asking for the plugins.
 */
export function createUrlWatcherPlugin(ManagedPlugin: ManagedPluginCtor) {
	return class UrlWatcherPlugin extends ManagedPlugin {
		private onUrlChange: (url: string) => void;

		constructor(onUrlChange: (url: string) => void) {
			super('url-watcher', []);
			this.onUrlChange = onUrlChange;
		}

		install(frame: Frame): void {
			this.tap(frame.hooks.init.post, (context) => {
				if (!context.isTopLevel) return;

				const notify = () => {
					this.onUrlChange(context.client.url.href);
				};

				notify();

				this.tap(
					context.client.hooks.lifecycle.navigate,
					(_context, props) => {
						this.onUrlChange(props.url);
					}
				);

				// TODO: this will probably make it fire twice if it was triggered by location.hash
				context.window.addEventListener('hashchange', notify, {
					capture: true,
				});
			});
		}
	};
}
