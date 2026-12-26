// Family sync. It stores one sealed blob per family and cannot read it: the key never leaves the devices.
const ORIGINS = [/^https:\/\/[\w-]+\.github\.io$/, /^tauri:\/\/localhost$/, /^https?:\/\/tauri\.localhost$/, /^http:\/\/(localhost|127\.0\.0\.1):\d+$/];
export const MAX_BYTES = 900_000;

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') ?? '';
    const headers = { 'Cache-Control': 'no-store', Vary: 'Origin' };
    if (ORIGINS.some((o) => o.test(origin))) {
      headers['Access-Control-Allow-Origin'] = origin;
      headers['Access-Control-Allow-Methods'] = 'GET, PUT, DELETE';
      headers['Access-Control-Allow-Headers'] = 'Content-Type';
    }
    const reply = (status, body) => (body ? Response.json(body, { status, headers }) : new Response(null, { status, headers }));
    if (request.method === 'OPTIONS') return reply(204);

    const id = new URL(request.url).pathname.match(/^\/v1\/([0-9a-f]{64})$/)?.[1];
    if (!id) return reply(404);

    if (request.method === 'GET') {
      const row = await env.DB.prepare('SELECT rev, data FROM box WHERE id = ?').bind(id).first();
      return row ? reply(200, row) : reply(404);
    }
    if (request.method === 'DELETE') {
      await env.DB.prepare('DELETE FROM box WHERE id = ?').bind(id).run();
      return reply(204);
    }
    if (request.method === 'PUT') {
      const text = await request.text();
      if (text.length > MAX_BYTES) return reply(413);
      let body;
      try {
        body = JSON.parse(text);
      } catch {
        return reply(400);
      }
      if (!Number.isInteger(body?.base) || body.base < 0 || typeof body.data !== 'string') return reply(400);
      // The write succeeds only on top of the revision the device has read, so two phones never overwrite each other.
      const result = body.base === 0
        ? await env.DB.prepare('INSERT OR IGNORE INTO box (id, rev, data) VALUES (?, 1, ?)').bind(id, body.data).run()
        : await env.DB.prepare('UPDATE box SET rev = rev + 1, data = ? WHERE id = ? AND rev = ?').bind(body.data, id, body.base).run();
      return result.meta.changes ? reply(200, { rev: body.base + 1 }) : reply(409);
    }
    return reply(405);
  },
};
