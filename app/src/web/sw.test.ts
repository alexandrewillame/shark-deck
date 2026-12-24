import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * The service worker's offline lookups (src/web/sw.ts), run against a cache
 * that honours `Vary` the way browsers' Cache Storage does.
 *
 * Found on macOS 26 / Chrome 157 with `npm run preview:web`: Vite's preview
 * server answers with `Vary: Origin`, the browser sends the module script and
 * the stylesheet (`crossorigin` in index.html) with an Origin header, so with
 * the server stopped both missed the cache, fell through to the network and
 * failed — the installed page started blank. The manifest and icons, requested
 * without `crossorigin`, came out of the cache fine.
 */

type Handler = (event: unknown) => void;
type FakeRequest = {
  method: string;
  url: string;
  mode: string;
  headers: { get(name: string): string | null };
};

const SCOPE = 'http://127.0.0.1:4174/';
const SCRIPT = `${SCOPE}assets/index-abc123.js`;
const handlers: Record<string, Handler> = {};
/** url -> what was stored: the request's headers and the response. */
const stored = new Map<string, { reqHeaders: Record<string, string>; res: Response }>();
/** What an install fetched, and what it took over from the version before. */
const downloaded: string[] = [];
const installed = new Map<string, Response>();
const g = globalThis as Record<string, unknown>;
const saved = { self: g.self, caches: g.caches, fetch: g.fetch };

function headers(h: Record<string, string>) {
  return { get: (name: string) => h[name.toLowerCase()] ?? null };
}

/** Cache Storage's matching: same URL (query ignored on request), then every
 *  header the response's `Vary` names must be equal on both requests. */
const cache = {
  async addAll(requests: Request[]) {
    downloaded.push(...requests.map((r) => r.url));
  },
  async put(url: string, res: Response) {
    installed.set(url, res);
  },
  async match(
    req: string | FakeRequest,
    opts: { ignoreSearch?: boolean; ignoreVary?: boolean } = {},
  ) {
    const url = typeof req === 'string' ? req : req.url;
    const hit = stored.get(opts.ignoreSearch ? url.split('?')[0]! : url);
    if (!hit) return undefined;
    if (!opts.ignoreVary) {
      for (const name of (hit.res.headers.get('vary') ?? '').split(',')) {
        const h = name.trim().toLowerCase();
        if (!h) continue;
        const asked = typeof req === 'string' ? null : req.headers.get(h);
        if (asked !== (hit.reqHeaders[h] ?? null)) return undefined;
      }
    }
    return hit.res;
  },
};

beforeAll(async () => {
  g.self = {
    registration: { scope: SCOPE },
    location: new URL(SCOPE),
    clients: { claim: async () => {} },
    skipWaiting: async () => {},
    addEventListener: (type: string, fn: Handler) => {
      handlers[type] = fn;
    },
  };
  g.caches = {
    open: async () => cache,
    keys: async () => [],
    delete: async () => true,
    match: cache.match,
  };
  g.__SD_PRECACHE__ = [
    'index.html',
    'assets/index-newnew12.js',
    'assets/attack-shark-v8-black-Dk_3-a9x.webp',
    'icons/icon-original.png',
  ];
  g.__SD_BUILD__ = 'test';
  await import('./sw');
});

afterAll(() => {
  Object.assign(g, saved);
  delete g.__SD_PRECACHE__;
  delete g.__SD_BUILD__;
});

function respond(request: FakeRequest): Promise<Response> {
  let pending: Promise<Response> | undefined;
  handlers.fetch!({ request, respondWith: (p: Promise<Response>) => (pending = p) });
  if (!pending) throw new Error('the worker left this request to the network');
  return pending;
}

describe('installing a new version', () => {
  // 7.5 MB of device photos came down again with every release.
  it('takes the files it shares with the version before from its cache, and downloads the rest', async () => {
    const photo = `${SCOPE}assets/attack-shark-v8-black-Dk_3-a9x.webp`;
    // Every one of them was cached; only a name with a hash says it is unchanged.
    for (const url of [photo, `${SCOPE}index.html`, `${SCOPE}icons/icon-original.png`]) {
      stored.set(url, { reqHeaders: {}, res: new Response('cached before') });
    }
    let done: Promise<unknown> | undefined;
    handlers.install!({ waitUntil: (p: Promise<unknown>) => (done = p) });
    await done;
    stored.clear();

    expect([...installed.keys()]).toEqual([photo]);
    expect(downloaded).toEqual([
      `${SCOPE}index.html`,
      `${SCOPE}assets/index-newnew12.js`,
      `${SCOPE}icons/icon-original.png`,
    ]);
  });
});

describe('the service worker offline', () => {
  it("serves a crossorigin request from the cache even when the file was cached with 'Vary: Origin'", async () => {
    // As cache.addAll stored it at install: a request with no Origin header.
    stored.set(SCRIPT, {
      reqHeaders: {},
      res: new Response('code', { headers: { vary: 'Origin' } }),
    });
    const offline = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    g.fetch = offline;

    // What the browser hands the worker for <script type="module" crossorigin>.
    const res = await respond({
      method: 'GET',
      url: SCRIPT,
      mode: 'cors',
      headers: headers({ origin: SCOPE.slice(0, -1) }),
    });

    expect(await res.text()).toBe('code');
    expect(offline).not.toHaveBeenCalled();
  });

  it('leaves other origins and non-GET requests alone', () => {
    let called = false;
    const event = (request: FakeRequest) => ({ request, respondWith: () => (called = true) });
    handlers.fetch!(
      event({ method: 'GET', url: 'https://example.com/x.js', mode: 'cors', headers: headers({}) }),
    );
    handlers.fetch!(event({ method: 'POST', url: SCRIPT, mode: 'cors', headers: headers({}) }));
    expect(called).toBe(false);
  });
});
