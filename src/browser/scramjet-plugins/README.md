# scramjet-plugins

Controller plugins from [scramjet](https://github.com/MercuryWorkshop/scramjet)'s
`packages/utils` (`@mercuryworkshop/scramjet-utils`). The npm 0.0.3 build
predates the v2.1.0 controller API and breaks at runtime against scramjet
2.1.0, so the sources are built with the site instead. The site loads either
scramjet version at runtime, so each plugin is a class built from that
version's `ManagedPlugin` rather than one that extends a bundled copy.

`url-watcher.ts` is the v2.1.0 release, unchanged apart from that wrapper and
the style. Upstream has not changed it since.

`catch-escaped-links.ts` follows upstream main (b4535bb). Where the v2.1.0
release answered with a redirect, it answers with a page that refreshes to
the shell, so that the shell gets a Window of its own.

`http-cache-plugin.ts` is the v2.1.0 release; `http-cache-plugin3.ts` follows
upstream main (b4535bb). They differ in how a cache miss reaches the page. The
v2.1.0 plugin reads the whole body into memory before storing it, which costs
nothing on Scramjet 2, whose rewriter buffers a document whole anyway. Scramjet
3 rewrites a document as it arrives, so its plugin streams one copy of the
body to the page and another into the cache. No npm release of
`@mercuryworkshop/scramjet-utils` has that change yet.

The v2.1.0 copy carries two fixes that upstream lacks: a stored response's
Set-Cookie lines are kept apart when it is read back, and the response handed
on after a store keeps its raw headers. The Scramjet 3 copy carries only the
first, as upstream main now keeps the raw headers itself. Carry the fixes over
when syncing either file with upstream.

AGPL-3.0-only, like this repo. Only the plugins the site uses are kept; when
scramjet publishes a utils release that works with both versions, this folder
can go away.
