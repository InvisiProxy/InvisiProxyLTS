import { values, route } from 'build:invisiproxy';
import { renderProxyError } from 'build:invisiproxy-errors';
import { BareResponse } from '@mercuryworkshop/proxy-transports';
import {
  openTransport,
  proxyRegions,
  selectedTransport,
  selectedWisp,
} from '../../../src/browser/transport.ts';
import {
  installScramjetSearchUrlGuard,
  needsSearchUrlGuard,
} from '../../../src/browser/search-url-guard.ts';
import { leakFrame } from '../../../src/browser/leak-guard.ts';
import { frameUrlPrefix } from '../../../src/browser/frame-url.ts';
import { blockWebrtc } from '../../../src/browser/webrtc.ts';
import {
  profileFromUserAgent,
  randomizeFingerprint,
  rewriteHeaders,
  sessionFingerprint,
  spoofNavigator,
  storedUserAgent,
} from '../../../src/browser/fingerprint.ts';
import {
  autoSiteFixes,
  fixFetchHandler,
  headlessBody,
  isDownloadResponse,
  isHtmlContentType,
  keepHistoryUrl,
  obsidianSameTab,
  scriptSafeBody,
  stableCacheKeys,
} from '../../../src/browser/site-fixes.ts';
import {
  errorPageScript,
  errorTrace,
  proxiedUrl,
} from '../../../src/browser/error-page.ts';
import { proxyCodec } from '../../../src/browser/proxy-codec.ts';
import { skipHttpCache } from '../../../src/browser/http-cache.ts';
import {
  migrateLegacyStorage,
  migrateSettings,
} from '../../../src/browser/settings-migration.ts';
import {
  selectedScramjetVersion,
} from '../../../src/browser/scramjet-version.ts';
import {
  createRammerheadEngine,
  selectedProxyEngine,
} from '../../../src/browser/rammerhead.ts';
import {
  CACHE_NAME,
  createHttpCachePlugin,
} from '../../../src/browser/scramjet-plugins/http-cache-plugin.ts';
import { createHttpCachePlugin3 } from '../../../src/browser/scramjet-plugins/http-cache-plugin3.ts';
import { createUrlWatcherPlugin } from '../../../src/browser/scramjet-plugins/url-watcher.ts';
import { createCatchEscapedLinksPlugin } from '../../../src/browser/scramjet-plugins/catch-escaped-links.ts';
(() => {
  const swScope = route("/"),
    // Regional/Tor proxies are configured server-side (src/server/wisp.ts).
    // The client only selects the matching Wisp endpoint.
    regions = proxyRegions(values.patreon),
    wispBase = `${(location.protocol === 'https:' ? 'wss' : 'ws')}://${location.host}${values.relayPath}`,
    storageId = `${values.storageNamespace}-storage`,
    storageObject = () => JSON.parse(localStorage.getItem(storageId)) || {},
    readStorage = (name) => storageObject()[name];

  migrateLegacyStorage(localStorage, values.storageNamespace);
  migrateLegacyStorage(sessionStorage, values.storageNamespace);

  // Repair settings older builds persisted (the removed site-fixes
  // default-on coupling saved Tor routing); runs once per browser before
  // any setting is read.
  const repairedSettings = JSON.stringify(migrateSettings(storageObject()));
  if (repairedSettings !== localStorage.getItem(storageId))
    localStorage.setItem(storageId, repairedSettings);

  const transportName = selectedTransport(readStorage('Transport')),
    transportUrl = values.transportPaths[transportName],
    siteFixes = readStorage('ExperimentalSiteFixes') === true;

  // Everything version-specific lives in this table; both builds ship under
  // their own aliased paths, and the service worker matches the version so
  // the page and SW always speak the same protocol.
  const versionName = selectedScramjetVersion(readStorage('ProxyVersion')),
    scramjetPaths = {
      v3: {
        core: route("/scram3/scramjet3.js"),
        api: route("/scram3/controller3.api.js"),
        wasm: route("/scram3/scramjet3.wasm"),
        inject: route("/scram3/controller3.inject.js"),
        network: route("/scram3/network3/"),
        sw: "sw.js",
        swAds: "sw-blacklist.js",
      },
      v2: {
        core: route("/scram/scramjet.js"),
        api: route("/scram/controller.api.js"),
        wasm: route("/scram/scramjet.wasm"),
        inject: route("/scram/controller.inject.js"),
        network: route("/scram/network/"),
        sw: "swv2.js",
        swAds: "swv2-blacklist.js",
      },
    },
    paths = scramjetPaths[versionName];
  const loadScript = (src) =>
    new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.async = false;
      script.src = src;
      script.onload = resolve;
      script.onerror = () => reject(new Error(`Failed to load ${src}`));
      document.head.appendChild(script);
    });

  const getTransportOptions = () => ({
    wisp: selectedWisp(storageObject(), transportName, regions, wispBase),
  });

  const getSWRoute = () =>
    route(readStorage('HideAds') !== false ? paths.swAds : paths.sw);

  const registerScramjetSW = async () => {
    const sw = getSWRoute();
    const expected = new URL(sw, location.origin).href;
    console.log('Registering Scramjet service worker:', sw);
    const workers = navigator.serviceWorker;
    const registration = await workers.register(sw, {
      scope: swScope,
    });

    return new Promise((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer);
        workers.removeEventListener('controllerchange', onChange);
      };
      const onChange = () => {
        const worker = workers.controller;
        if (worker?.scriptURL === expected) {
          cleanup();
          resolve(worker);
        }
      };
      const timer = setTimeout(() => {
        cleanup();
        const worker = registration.active;
        if (worker?.scriptURL === expected && worker.state === 'activated')
          resolve(worker);
        else reject(new Error('The selected service worker did not activate.'));
      }, 5000);
      workers.addEventListener('controllerchange', onChange);
      onChange();
    });
  };

  const clearHttpCache = async () => {
    if (!self.caches) return;
    try {
      await caches.delete(CACHE_NAME);
    } catch {}
  };

  /** @returns {Promise<import("@mercuryworkshop/proxy-transports").ProxyTransport>} */
  const buildTransport = (options) => openTransport(transportUrl, options.wisp);

  let iconTransport;
  const getIconTransport = () => {
    iconTransport ??= buildTransport(getTransportOptions()).catch((error) => {
      iconTransport = undefined;
      throw error;
    });
    return iconTransport;
  };

  const buildSearchUrlGuardPlugin = () =>
    new (class extends $scramjetController.ManagedPlugin {
      constructor() {
        super('search-url-guard', []);
      }
      install(frame) {
        super.install(frame);
        this.tap(frame.hooks.init.post, ({ window: win, client }) => {
          if (readStorage('SearchNavFix') === true || needsSearchUrlGuard(client.url))
            installScramjetSearchUrlGuard(win, client);
        });
      }
    })();

  const buildLeakGuardPlugin = () =>
    new (class extends $scramjetController.ManagedPlugin {
      constructor() {
        super('leak-guard', []);
      }
      install(frame) {
        super.install(frame);
        this.tap(frame.hooks.init.post, ({ window: win, client, isTopLevel }) =>
          leakFrame(win, client, isTopLevel)
        );
      }
    })();

  const buildBlockWebrtcPlugin = () =>
    new (class extends $scramjetController.ManagedPlugin {
      constructor() {
        super('block-webrtc', []);
      }
      install(frame) {
        super.install(frame);
        this.tap(frame.hooks.init.post, ({ window: win }) => {
          if (readStorage('BlockWebRTC') === true) blockWebrtc(win);
        });
      }
    })();

  // Routes proxied WebRTC through the DLPCC relay (builds with dlpcc on).
  const buildDlpccPlugin = () =>
    new (class extends $scramjetController.ManagedPlugin {
      constructor() {
        super('dlpcc', []);
      }
      install(frame) {
        super.install(frame);
        this.tap(frame.hooks.init.post, ({ window: win }) => {
          const dlpcc = window.__dlpcc;
          if (!dlpcc) return;
          dlpcc.fixWebSocket(win);
          if (readStorage('BlockWebRTC') !== true) dlpcc.patch(win);
        });
      }
    })();

  const buildFingerprintPlugin = () => {
    const session =
      readStorage('RandomizeFingerprint') === true
        ? sessionFingerprint(sessionStorage, `${storageId}-fingerprint`)
        : null;
    const userAgent =
      storedUserAgent(readStorage('UserAgent')) ?? session?.preset.userAgent;
    const profile = userAgent ? profileFromUserAgent(userAgent) : null;
    return new (class extends $scramjetController.ManagedPlugin {
      constructor() {
        super('browser-fingerprint', []);
      }
      install(frame) {
        super.install(frame);
        if (profile)
          this.tap(frame.hooks.fetch.request, (_context, props) => {
            props.init.headers = rewriteHeaders(props.init.headers, profile);
          });
        this.tap(frame.hooks.init.post, ({ window: win }) => {
          if (profile) spoofNavigator(win, profile);
          if (session) randomizeFingerprint(win, session.noise, profile);
        });
      }
    })();
  };

  const buildSiteFixesPlugin = () =>
    new (class extends $scramjetController.ManagedPlugin {
      constructor() {
        super('experimental-site-fixes', []);
      }
      install(frame) {
        super.install(frame);
        const active = () => {
          if (siteFixes) return true;
          try {
            return autoSiteFixes(
              proxiedUrl(frame.element.contentWindow.location.href, frame.prefix)
            );
          } catch {
            return false;
          }
        };
        const replaceBody = (response, body) => {
          const fixed = BareResponse.fromNativeResponse(
            body instanceof Response
              ? body
              : new Response(body, {
                  status: response.status,
                  statusText: response.statusText,
                  headers: response.headers,
                })
          );
          fixed.url = response.url;
          fixed.rawHeaders = response.rawHeaders;
          return fixed;
        };
        fixFetchHandler(frame.fetchHandler, frame.prefix, active);
        if (transportName === 'libcurl')
          this.tap(frame.hooks.fetch.request, ({ request }, props) => {
            if (request.method === 'HEAD' && active()) props.init.method = 'GET';
          });
        this.tap(
          frame.hooks.fetch.preresponse,
          ({ request, parsed }, props) => {
            const response = props.response;
            if (!response.body || !active()) return;
            if (request.method === 'HEAD')
              props.response = replaceBody(response, headlessBody(response));
            else if (
              ['script', 'worker', 'sharedworker'].includes(parsed.destination) &&
              response.ok
            )
              props.response = replaceBody(response, scriptSafeBody(response));
          },
          { before: ['scramjet-http-cache'] }
        );
        this.tap(frame.hooks.init.post, ({ window: win, client }) => {
          if (!active()) return;
          keepHistoryUrl(win, client);
          stableCacheKeys(win, client);
          obsidianSameTab(win.localStorage, client);
        });
      }
    })();

  // Keeps video and other large bodies out of the HTTP cache (Scramjet 2's
  // cache plugin buffers them whole, which exhausts tab memory on streaming
  // sites), and keeps Scramjet's text/html rewriter from handling file
  // attachments, which it does without honouring Content-Disposition (and,
  // on Scramjet 2, buffers whole).
  const buildCacheGuardPlugin = () =>
    new (class extends $scramjetController.ManagedPlugin {
      constructor() {
        super('http-cache-guard', []);
      }
      install(frame) {
        super.install(frame);
        this.tap(
          frame.hooks.fetch.preresponse,
          ({ request, parsed }, props) => {
            const response = props.response;
            if (
              ['document', 'iframe'].includes(parsed.destination) &&
              isDownloadResponse(response, parsed.url)
            ) {
              // File downloads bypass the HTTP cache (which buffers whole
              // bodies) and the HTML rewriter. Only the internal headers
              // change, and the page-facing headers are rebuilt from the
              // untouched raw ones, so the server's own Content-Type and
              // Content-Disposition still reach the browser.
              request.cache = 'no-store';
              if (isHtmlContentType(response.headers.get('content-type')))
                response.headers.set('content-type', 'application/octet-stream');
            }
            if (
              skipHttpCache(
                parsed.destination ?? '',
                request.initialHeaders?.toRawHeaders() ?? [],
                response.rawHeaders ?? []
              )
            )
              request.cache = 'no-store';
          },
          { before: ['scramjet-http-cache'] }
        );
      }
    })();

  const buildErrorPagePlugin = () =>
    new (class extends $scramjetController.ManagedPlugin {
      constructor() {
        super('error-page', []);
      }
      install(frame) {
        super.install(frame);
        const { version, build } = $scramjet.versionInfo;
        this.tap(frame.hooks.error.request, ({ rawrequest, error }, props) => {
          if (!['document', 'iframe'].includes(rawrequest.destination)) return;
          props.setResponse = {
            body: renderProxyError(
              'scramjet',
              errorPageScript({
                url: proxiedUrl(rawrequest.rawUrl, frame.prefix),
                trace: errorTrace(error),
                version: `v${version} - build ${build}`,
                ids: values.errors.scramjet?.ids,
              })
            ),
            headers: [['content-type', 'text/html; charset=utf-8']],
            status: 500,
            statusText: 'Internal Server Error',
          };
        });
      }
    })();

  // The plugin classes extend the controller's; only after the chosen
  // version's scripts load (initialize) do the globals exist, so these are
  // filled in there and read here.
  let HttpCachePlugin = null;
  let UrlWatcherPlugin = null;
  let CatchEscapedLinksPlugin = null;

  const buildFramePlugins = (onUrl) => {
    const plugins = [
      buildErrorPagePlugin(),
      buildSearchUrlGuardPlugin(),
      buildLeakGuardPlugin(),
      buildBlockWebrtcPlugin(),
      buildFingerprintPlugin(),
      buildSiteFixesPlugin(),
    ];
    if (values.dlpcc) plugins.unshift(buildDlpccPlugin());
    plugins.push(buildCacheGuardPlugin(), new HttpCachePlugin());

    if (onUrl) plugins.push(new UrlWatcherPlugin(onUrl));

    plugins.push(
      new CatchEscapedLinksPlugin((url) => {
        try {
          localStorage.setItem(`${values.storageNamespace}-frame-url`, frameUrlPrefix + url.href);
          localStorage.setItem(`${values.storageNamespace}-open-url`, frameUrlPrefix + url.href);
        } catch (e) {}
        return new URL(location.pathname + location.search, location.origin);
      })
    );

    return plugins;
  };

  const publishEngine = (engine, createHiddenFrame = engine.createFrame) => {
    let frame = null;
    if (!document.getElementById('tab-frames')) {
      const hidden = document.createElement('iframe');
      hidden.setAttribute('aria-hidden', 'true');
      hidden.tabIndex = -1;
      hidden.style.cssText =
        'position:fixed;width:0;height:0;border:0;visibility:hidden;pointer-events:none;';
      const host = document.createElement('div');
      document.body.appendChild(host);
      host.attachShadow({ mode: 'closed' }).appendChild(hidden);
      frame = createHiddenFrame(hidden);
    }
    window.$invisiScramjet = { ...engine, frame, ready: true };
    window.dispatchEvent(new Event('s-ready'));
  };

  const initialize = async () => {
    try {
      if (window.$invisiScramjet?.ready) {
        window.dispatchEvent(new Event('s-ready'));
        return;
      }
      if (selectedProxyEngine(readStorage('ProxyEngine')) === 'rammerhead') {
        const rammerhead = await createRammerheadEngine(localStorage, values.storageNamespace);
        if (rammerhead) {
          console.log('Using Rammerhead');
          publishEngine({ ...rammerhead, getTransport: getIconTransport });
          return;
        }
      }
      if (!window.isSecureContext)
        throw new Error(
          'Open this site over trusted HTTPS, or use http://localhost for local development.'
        );
      if (!navigator.serviceWorker)
        throw new Error('Service workers are unavailable in this browser.');
      console.log(`Using ${versionName === 'v3' ? 'Scramjet 3.0.0-alpha' : 'Scramjet 2.1.0'} (Version setting)`);

      const transportOptions = getTransportOptions();
      console.log('Using endpoint:', transportOptions.wisp);
      console.log('Transport mode:', transportUrl);

      if (
        values.development &&
        values.managedWisp &&
        transportOptions.wisp.startsWith(wispBase)
      ) {
        const response = await fetch(transportOptions.wisp.replace(/^ws/, 'http'), {
          method: 'HEAD',
        });
        if (!response.ok)
          throw new Error('Local Wisp is unavailable. Check FINALWISP_BIN and the dev server log.');
      }

      // Classic scripts publish the Scramjet globals and run core before API.
      const [serviceworker, transport] = await Promise.all([
        registerScramjetSW(),
        buildTransport(transportOptions),
        Promise.all([loadScript(paths.core), loadScript(paths.api)]),
        clearHttpCache(),
      ]);
      // Scramjet 3 rewrites a document as it arrives, so its cache plugin
      // streams a miss to the page instead of reading the whole body first.
      HttpCachePlugin =
        versionName === 'v3'
          ? createHttpCachePlugin3($scramjetController.ManagedPlugin)
          : createHttpCachePlugin($scramjetController.ManagedPlugin);
      UrlWatcherPlugin = createUrlWatcherPlugin($scramjetController.ManagedPlugin);
      CatchEscapedLinksPlugin = createCatchEscapedLinksPlugin(
        $scramjetController.ManagedPlugin,
        $scramjet.ScramjetHeaders
      );

      const { Controller } = $scramjetController;
      const { defaultConfig } = $scramjet;
      // A script Scramjet cannot rewrite is not run. Scramjet 3 says so with
      // a strategy, in options it fills in itself; Scramjet 2 with a flag, in
      // a finished config.
      const scramjetOptions =
        versionName === 'v3'
          ? { scramjet: { strategies: { invalidScripts: 'block' } } }
          : {
              scramjetConfig: {
                ...defaultConfig,
                flags: {
                  ...defaultConfig.flags,
                  allowFailedIntercepts: false,
                  allowInvalidJs: false,
                },
              },
            };
      const controller = new Controller({
        serviceworker,
        transport,
        config: {
          prefix: paths.network,
          scramjetPath: paths.core,
          wasmPath: paths.wasm,
          injectPath: paths.inject,
          codec: proxyCodec(),
        },
        ...scramjetOptions,
      });

      let handshakeTimer;
      try {
        await Promise.race([
          controller.wait(),
          new Promise((_, reject) => {
            handshakeTimer = setTimeout(
              () => reject(new Error('Scramjet controller handshake timed out')),
              15000
            );
          }),
        ]);
      } finally {
        clearTimeout(handshakeTimer);
      }
      console.log('Scramjet controller initialized');

      publishEngine(
        {
          engine: 'scramjet',
          controller,
          createFrame: (element, onUrl) =>
            controller.createFrame(element, { plugins: buildFramePlugins(onUrl) }),
          getTransport: () => transport,
        },
        (element) => controller.createFrame(element)
      );
    } catch (err) {
      if (window.isSecureContext)
        console.error('Scramjet initialization failed', err);
      else
        console.warn(err.message);
      window.$invisiScramjetError = err;
      window.dispatchEvent(new CustomEvent('s-error', { detail: err }));
    }
  };

  if (window.$invisiScramjetInitializing) {
    window.$invisiScramjetInitializing.then(() => {
      if (window.$invisiScramjet?.ready) initialize();
    });
  } else {
    window.$invisiScramjetInitializing = initialize().finally(() => {
      delete window.$invisiScramjetInitializing;
    });
  }
})();
