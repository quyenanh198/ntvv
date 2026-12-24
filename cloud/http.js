// The part of Fastify that server/src/core.js uses, on top of Request and Response. Fastify itself compiles code at
// run time, which Workers do not allow. The same file as in the Chat repository, less uploads and cookies.
import { Buffer } from 'node:buffer';

const JSON_LIMIT = 1024 * 1024;
const STALL_MS = 30_000;

const httpError = (statusCode, message) => Object.assign(new Error(message), { statusCode });

class Reply {
  statusCode = 200;
  headers = new Headers();
  body = undefined;
  sent = false;

  code(status) {
    this.statusCode = status;
    return this;
  }
  header(name, value) {
    this.headers.set(name, value);
    return this;
  }
  type(value) {
    return this.header('content-type', value);
  }
  redirect(url) {
    return this.code(302).header('location', url).send();
  }
  send(body) {
    this.sent = true;
    const isRaw = body === undefined || body === null || typeof body === 'string' || body instanceof Uint8Array;
    if (!isRaw && !this.headers.has('content-type')) this.type('application/json; charset=utf-8');
    this.body = isRaw ? body : JSON.stringify(body);
    return this;
  }
}

// The whole body in one buffer sized from Content-Length, so it is not held twice. A body over the limit
// is read to its end but not kept: answering before that would reach the browser as a broken connection.
async function readBody(request, limit) {
  const declared = Number(request.headers.get('content-length'));
  if (!request.body) return Buffer.alloc(0);
  let tooLarge = declared > limit;
  let bytes = Buffer.alloc(tooLarge ? 0 : declared || 64 * 1024);
  let length = 0;
  const reader = request.body.getReader();
  for (;;) {
    let timer;
    const stalled = new Promise((_, reject) => {
      timer = setTimeout(() => reject(httpError(408, 'upload_stalled')), STALL_MS);
    });
    const { done, value } = await Promise.race([reader.read(), stalled]).finally(() => clearTimeout(timer));
    if (done) break;
    tooLarge ||= length + value.length > limit;
    if (tooLarge) continue;
    if (length + value.length > bytes.length) {
      const larger = Buffer.alloc(Math.min(limit, Math.max(bytes.length * 2, length + value.length)));
      bytes.copy(larger, 0, 0, length);
      bytes = larger;
    }
    bytes.set(value, length);
    length += value.length;
  }
  if (tooLarge) throw httpError(413, 'body_too_large');
  return bytes.subarray(0, length);
}

function compile(path) {
  const names = [];
  const source = path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/:(\w+)/g, (_, name) => {
    names.push(name);
    return '([^/]+)';
  });
  return { names, pattern: new RegExp(`^${source}$`) };
}

export function createApp() {
  const routes = [];
  const hooks = { onRoute: [], onReady: [], onRequest: [], onSend: [], onResponse: [] };
  const plugins = [];
  let ready;

  const log = { error: (...args) => console.error(...args), warn: (...args) => console.warn(...args) };

  function addRoutes(target, prefix, preHandlers) {
    for (const method of ['get', 'post', 'put', 'patch', 'delete']) {
      target[method] = (path, handler) => {
        const route = { method: method.toUpperCase(), url: prefix + path, handler };
        routes.push({ route, ...compile(route.url), scoped: preHandlers });
      };
    }
  }

  const app = {
    log,
    addHook(name, hook) {
      if (!hooks[name]) throw new Error(`Unsupported hook: ${name}`);
      hooks[name].push(hook);
    },
    register(plugin, { prefix = '' } = {}) {
      const preHandlers = [];
      const scope = Object.create(app);
      addRoutes(scope, prefix, preHandlers);
      scope.addHook = (name, hook) => {
        if (name !== 'preHandler') throw new Error(`Unsupported hook in a plugin: ${name}`);
        preHandlers.push(hook);
      };
      plugins.push(() => plugin(scope));
    },
    handle,
  };
  addRoutes(app, '', []);

  async function start() {
    for (const plugin of plugins) await plugin();
    for (const hook of hooks.onRoute) routes.forEach(({ route }) => hook(route));
    for (const hook of hooks.onReady) await hook();
  }

  async function run(request, url, input, reply) {
    let match;
    const found = routes.find(({ route, pattern }) => route.method === request.method && (match = pattern.exec(url.pathname)));
    if (!found) return reply.code(404).send({ error: 'not_found' });
    const { route, names, scoped } = found;
    input.routeOptions = { url: route.url };
    names.forEach((name, i) => {
      try {
        input.params[name] = decodeURIComponent(match[i + 1]);
      } catch {
        throw httpError(400, 'invalid_url');
      }
    });
    if (request.method !== 'GET') {
      const text = (await readBody(request, JSON_LIMIT)).toString();
      if (request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
        try {
          input.body = JSON.parse(text);
        } catch {
          throw httpError(400, 'invalid_json');
        }
      } else if (text) {
        throw httpError(415, 'unsupported_media_type');
      }
    }
    for (const preHandler of [...scoped, route.preHandler ?? []].flat()) {
      await preHandler(input, reply);
      if (reply.sent) return reply;
    }
    return route.handler(input, reply);
  }

  async function handle(request) {
    await (ready ??= start());
    const url = new URL(request.url);
    const reply = new Reply();
    const input = {
      id: crypto.randomUUID(),
      method: request.method,
      url: url.pathname + url.search,
      raw: { url: url.pathname + url.search },
      protocol: url.protocol.slice(0, -1),
      params: {},
      query: Object.fromEntries(url.searchParams),
      headers: { ...Object.fromEntries(request.headers), host: url.host },
      log,
      body: undefined,
    };
    for (const hook of hooks.onRequest) await hook(input, reply);
    try {
      const result = await run(request, url, input, reply);
      if (!reply.sent) reply.send(result);
    } catch (err) {
      if (!err.statusCode) console.error(err);
      reply.headers = new Headers();
      reply.code(err.statusCode ?? 500).send({ error: err.statusCode ? err.message : 'server_error' });
    }
    for (const hook of hooks.onSend) await hook(input, reply, reply.body);
    for (const hook of hooks.onResponse) await hook(input, reply);
    return new Response(reply.body, { status: reply.statusCode, headers: reply.headers });
  }

  return app;
}
