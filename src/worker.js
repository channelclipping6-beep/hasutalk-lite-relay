// HasuTalk Lite relay — free Cloudflare Worker + Durable Object mailbox.
export class Mailbox {
  constructor(state) { this.state = state; }
  async fetch(req) {
    const url = new URL(req.url);
    const store = this.state.storage;
    if (url.pathname === '/auth') {
      const { user, token } = await req.json();
      const key = 'tok:' + user;
      const existing = await store.get(key);
      if (!existing) { await store.put(key, token); return Response.json({ ok: true, created: true }); }
      return Response.json({ ok: existing === token }, { status: existing === token ? 200 : 403 });
    }
    if (url.pathname === '/send') {
      const { msgs } = await req.json();
      for (const m of msgs) {
        const to = m[2];
        const box = (await store.get('box:' + to)) || [];
        box.push(m);
        const cutoff = Date.now() - 14 * 864e5;
        await store.put('box:' + to, box.filter(x => x[3] > cutoff).slice(-500));
      }
      return Response.json({ ok: true, n: msgs.length });
    }
    if (url.pathname === '/poll') {
      const user = url.searchParams.get('user');
      const since = Number(url.searchParams.get('since') || 0);
      const box = (await store.get('box:' + user)) || [];
      return Response.json({ m: box.filter(x => x[3] > since) });
    }
    return new Response('not found', { status: 404 });
  }
}
export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const cors = {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': 'content-type,x-ht-user,x-ht-token',
      'access-control-allow-methods': 'GET,POST,OPTIONS',
    };
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    const user = req.headers.get('x-ht-user') || '';
    const token = req.headers.get('x-ht-token') || '';
    if (!/^[a-z0-9_.-]{3,32}$/.test(user) || token.length < 32)
      return Response.json({ error: 'bad auth' }, { status: 401, headers: cors });
    const stub = env.MAILBOX.get(env.MAILBOX.idFromName('global'));
    const auth = await stub.fetch('https://do/auth', {
      method: 'POST', body: JSON.stringify({ user, token }),
    });
    if (!auth.ok) return Response.json({ error: 'wrong PIN for this username' }, { status: 403, headers: cors });
    if (url.pathname === '/send' && req.method === 'POST') {
      const body = await req.json();
      const msgs = (body.m || []).filter(m => Array.isArray(m) && m[1] === user && String(m[4] || '').length <= 4000);
      const r = await stub.fetch('https://do/send', { method: 'POST', body: JSON.stringify({ msgs }) });
      return new Response(await r.text(), { headers: { ...cors, 'content-type': 'application/json' } });
    }
    if (url.pathname === '/poll' && req.method === 'GET') {
      const r = await stub.fetch('https://do/poll?user=' + encodeURIComponent(user) +
        '&since=' + encodeURIComponent(url.searchParams.get('since') || '0'));
      return new Response(await r.text(), { headers: { ...cors, 'content-type': 'application/json' } });
    }
    return Response.json({ ok: true, app: 'HasuTalk Lite relay' }, { headers: cors });
  },
};
