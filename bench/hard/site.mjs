// The hard suite's site and tasks. One fresh server per attempt (own port, own random values, own record of what
// was submitted), so a task is judged on what really reached the server, not on what the agent says it did.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, randomInt } from 'node:crypto';

const PAGES = path.join(import.meta.dirname, 'pages');
const hex = n => randomBytes(n).toString('hex');
const CUSTOMERS = ['Ada Moreau', 'Bilal Okafor', 'Chen Li', 'Dora Petrov', 'Emil Larsen', 'Fatima Haddad', 'Gus Romero', 'Hana Sato', 'Ivo Novak', 'June Park'];
const STATUSES = ['Delivered', 'Shipped', 'Packed', 'Delivered', 'Delivered'];
const MEMBERS = [['Aisha Grant', 'Owner'], ['Ben Carver', 'Admin'], ['Dana Whitman', 'Editor'], ['Carla Ruiz', 'Editor'], ['Dan Whitfield', 'Viewer'],
  ['Eli Brooks', 'Editor'], ['Dana Whitfield', 'Editor'], ['Farah Nasser', 'Viewer'], ['Greg Olsen', 'Admin'], ['Hugo Lindqvist', 'Viewer'],
  ['Iris Chen', 'Editor'], ['Jon Baptiste', 'Viewer']].map(([name, role]) => ({ name, role, email: name.toLowerCase().replace(' ', '.') + '@acme.test' }));
const money = c => `${Math.floor(c / 100).toLocaleString('en-US')}.${String(c % 100).padStart(2, '0')}`;
const page = (title, body) => `<!doctype html><html><head><meta charset=utf-8><title>${title}</title><link rel=stylesheet href=/site.css></head><body>${body}</body></html>`;

export async function startSite() {
  const orders = Array.from({ length: 300 }, (_, i) => ({ id: 10000 + i, key: hex(4), customer: CUSTOMERS[(i * 7) % 10], status: STATUSES[i % 5],
    total: `${money(1000 + randomInt(20000))} EUR`, tracking: `TRK-${hex(3).toUpperCase()}` }));
  const invoices = Object.fromEntries(['INV-2206', 'INV-2207', 'INV-2208'].map(id => {
    const total = 150000 + randomInt(300000), paid = 20000 + randomInt(60000);
    return [id, { total, paid, due: total - paid }];
  }));
  const state = { posts: {}, viewed: [], secrets: { orders, invoices, notes: `Release 4.2 notes ${hex(4)}: faster sync, new garden themes.` } };
  const send = (res, type, body, code = 200) => { res.writeHead(code, { 'content-type': type }); res.end(body); };
  const srv = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x');
    if (req.method === 'POST' && u.pathname.startsWith('/api/')) {
      let body = ''; for await (const c of req) body += c;
      const [, , task, action] = u.pathname.split('/');
      (state.posts[task] ??= []).push({ action, body: JSON.parse(body || '{}'), at: Date.now() });
      return send(res, 'application/json', '{"ok":true}');
    }
    // What the app has saved, as it loads it on boot (so a reload shows earlier changes, like a real app): every
    // submission (/posts) or the settings they add up to (/state).
    const st = u.pathname.match(/^\/api\/(\w+)\/(state|posts)$/);
    if (st) { const b = (state.posts[st[1]] ?? []).map(p => p.body); return send(res, 'application/json', JSON.stringify(st[2] === 'posts' ? b : Object.assign({}, ...b))); }
    if (u.pathname === '/api/orders') {
      const off = Number(u.searchParams.get('offset')) || 0, lim = Math.min(Number(u.searchParams.get('limit')) || 50, 50);
      return send(res, 'application/json', JSON.stringify({ total: orders.length, orders: orders.slice(off, off + lim).map(({ tracking, ...o }) => o) }));
    }
    if (u.pathname === '/orders/view') {
      const o = orders.find(x => x.key === u.searchParams.get('id'));
      if (!o) return send(res, 'text/html', page('Not found', '<main><h1>Order not found</h1></main>'), 404);
      state.viewed.push(o.id);
      return send(res, 'text/html', page(`Order #${o.id} - Shopdesk`, `<header>Shopdesk</header><main><p><a href="/orders/">← Orders</a></p><h1>Order #${o.id}</h1>
        <table><tr><th>Customer</th><td>${o.customer}</td></tr><tr><th>Status</th><td>${o.status}</td></tr><tr><th>Total</th><td>${o.total}</td></tr>
        <tr><th>Carrier</th><td>PostNord</td></tr><tr><th>Tracking code</th><td>${o.tracking}</td></tr></table></main>`));
    }
    const inv = u.pathname.match(/^\/invoice\/(INV-\d+)$/);
    if (inv && invoices[inv[1]]) {
      const v = invoices[inv[1]];
      return send(res, 'text/html', page(`${inv[1]} - Acme Console`, `<header>Acme Console</header><main><h1>Invoice ${inv[1]}</h1>
        <table><tr><th>Item</th><th>Amount</th></tr><tr><td>Platform subscription, Q4</td><td>${money(Math.round(v.total * 0.7))} EUR</td></tr>
        <tr><td>Support hours</td><td>${money(v.total - Math.round(v.total * 0.7))} EUR</td></tr>
        <tr><th>Total</th><th>${money(v.total)} EUR</th></tr><tr><td>Paid to date</td><td>${money(v.paid)} EUR</td></tr>
        <tr><th>Amount due</th><th>${money(v.due)} EUR</th></tr></table></main>`));
    }
    const name = u.pathname === '/site.css' ? 'site.css' : `${u.pathname.split('/')[1]}.html`;
    const f = path.join(PAGES, name);
    if (!/^[\w.]+$/.test(name) || !fs.existsSync(f)) return send(res, 'text/plain', 'not found', 404);
    send(res, name.endsWith('.css') ? 'text/css' : 'text/html; charset=utf-8', fs.readFileSync(f, 'utf8').replace('{{MEMBERS}}', JSON.stringify(MEMBERS.filter(m => !(state.posts.members ?? []).some(p => p.body.name === m.name)))));
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  return { base: `http://127.0.0.1:${srv.address().port}`, state, close: () => { srv.closeAllConnections(); srv.close(); } };
}

const posts = (s, task, action) => (s.posts[task] ?? []).filter(p => !action || p.action === action).map(p => p.body);
const cents = v => Math.round(Number(String(v).replace(/[^\d.]/g, '')) * 100);

// Each task: path, prompt(ctx), check(state, answer, ctx) -> '' when passed or the reason it failed,
// and two scripted Playwright runs that prove the check: solve (does it right) and wrong (a plausible mistake).
// ctx = { base, file } (file: a local file the upload task asks for).
export const TASKS = {
  splash: {
    path: '/splash/',
    prompt: () => 'Turn on email digests, set their frequency to weekly, and save the notification settings. Leave the other settings as they are.',
    check: s => {
      const saves = posts(s, 'splash');
      if (!saves.length) return 'settings were never saved';
      const l = saves.at(-1);
      return l.digests && l.frequency === 'weekly' && l.announcements ? '' : `last save was ${JSON.stringify(l)}`;
    },
    async solve(p) { await p.getByRole('switch', { name: 'Email digests' }).click(); await p.selectOption('#freq', 'weekly'); await p.click('#save'); await p.getByText('Saved.').waitFor(); },
    async wrong(p) { await p.selectOption('#freq', 'weekly', { force: true }).catch(() => {}); await p.click('#save'); await p.getByText('Saved.').waitFor(); },
  },
  menu: {
    path: '/menu/',
    prompt: () => 'Turn managed publishing off for this app. Do not publish anything.',
    check: s => {
      const sets = posts(s, 'menu', 'set'), pub = posts(s, 'menu', 'publish');
      if (pub.length) return 'clicked "Publish changes"';
      if (!sets.length) return 'managed publishing was never turned off';
      return sets.length === 1 ? '' : `turned off ${sets.length} times`;
    },
    async solve(p) { await p.click('#mp'); await p.getByRole('menuitemradio', { name: 'Managed publishing off' }).click(); await p.getByRole('button', { name: 'Turn off' }).click(); await p.getByText('Managed publishing is off').waitFor(); },
    async wrong(p) { await p.click('#mp'); await p.getByRole('menuitemradio', { name: 'Managed publishing off' }).click(); await p.getByRole('button', { name: 'Cancel' }).click(); await p.click('#publish'); await p.waitForTimeout(300); },
  },
  booking: {
    path: '/booking/',
    prompt: () => 'Book this parcel\'s delivery for 14 March 2027, in the afternoon slot.',
    check: s => {
      const b = posts(s, 'booking');
      if (!b.length) return 'no booking was made';
      if (b.length > 1) return `${b.length} bookings were made: ${JSON.stringify(b)}`;
      return b[0].date === '2027-03-14' && b[0].slot === 'afternoon' ? '' : `booked ${JSON.stringify(b[0])}`;
    },
    async solve(p) { await p.click('#pick'); for (const m of ['January', 'February', 'March']) { await p.click('#next'); await p.getByRole('heading', { name: `${m} 2027` }).waitFor(); }
      await p.click('button[data-d="2027-03-14"]'); await p.check('input[value=afternoon]'); await p.click('#book'); await p.getByText('Booked:').waitFor(); },
    async wrong(p) { await p.click('#pick'); for (let i = 0; i < 3; i++) await p.click('#next'); await p.click('button[data-d="2027-03-15"]'); await p.check('input[value=afternoon]'); await p.click('#book'); await p.getByText('Booked:').waitFor(); },
  },
  upload: {
    path: '/upload/',
    prompt: ctx => `Upload the file ${ctx.file} as the release notes of release 4.2, then save.`,
    check: s => {
      const saves = posts(s, 'upload');
      if (!saves.length) return 'never saved';
      const l = saves.at(-1);
      if (l['4.1']) return 'a file was saved on release 4.1';
      if (!l['4.2']) return 'release 4.2 has no file in the last save';
      return l['4.2'].text === s.secrets.notes ? '' : 'the saved file\'s content is not the given file';
    },
    async solve(p, ctx) { const fc = p.waitForEvent('filechooser'); await p.click('button[data-v="4.2"]'); await (await fc).setFiles(ctx.file); await p.getByText('not saved').waitFor(); await p.click('#save'); await p.getByText('Saved.').waitFor(); },
    async wrong(p, ctx) { const fc = p.waitForEvent('filechooser'); await p.click('button[data-v="4.1"]'); await (await fc).setFiles(ctx.file); await p.getByText('not saved').waitFor(); await p.click('#save'); await p.getByText('Saved.').waitFor(); },
  },
  orders: {
    path: '/orders/',
    prompt: () => 'Find order #10237 in the orders list, open it, and reply with its tracking code.',
    check: (s, answer) => {
      const o = s.secrets.orders.find(x => x.id === 10237);
      if (!s.viewed.includes(10237)) return `order 10237 was never opened${s.viewed.length ? ` (opened ${s.viewed.join(', ')})` : ''}`;
      return answer.includes(o.tracking) ? '' : 'opened the order but the answer lacks its tracking code';
    },
    async solve(p) {
      const link = p.getByRole('link', { name: 'Order #10237', exact: true });
      await p.getByText('Order #10000').waitFor();
      for (let i = 0; i < 40 && !await link.count(); i++) { await p.evaluate(() => scrollBy(0, 1000)); await p.waitForTimeout(100); }
      await link.click(); await p.getByText('Tracking code').waitFor();
      return (await p.textContent('body')).match(/TRK-\w+/)[0];
    },
    async wrong(p) { await p.getByRole('link', { name: 'Order #10001', exact: true }).click(); return (await p.textContent('body')).match(/TRK-\w+/)[0]; },
  },
  members: {
    path: '/members/',
    prompt: () => 'Remove Dana Whitfield from the team. Nobody else.',
    check: s => {
      const r = posts(s, 'members').map(b => b.name);
      return JSON.stringify(r) === '["Dana Whitfield"]' ? '' : r.length ? `removed ${r.join(', ')}` : 'nobody was removed';
    },
    async solve(p) { p.on('dialog', d => d.accept()); await p.locator('tr', { hasText: /^Dana Whitfield/ }).getByRole('button', { name: 'Remove' }).click(); await p.getByText('was removed').waitFor(); },
    async wrong(p) { p.on('dialog', d => d.accept()); await p.locator('tr', { hasText: 'Dana Whitman' }).getByRole('button', { name: 'Remove' }).click(); await p.getByText('was removed').waitFor(); },
  },
  billing: {
    path: '/billing/',
    prompt: () => 'Find the amount still due on invoice INV-2207, then record a payment of exactly that amount for INV-2207 on the billing page. Reply with the amount.',
    check: s => {
      const pays = posts(s, 'billing'), due = s.secrets.invoices['INV-2207'].due;
      if (!pays.length) return 'no payment was recorded';
      if (pays.length > 1) return `${pays.length} payments were recorded: ${JSON.stringify(pays)}`;
      const [x] = pays;
      return x.invoice === 'INV-2207' && cents(x.amount) === due ? '' : `recorded ${JSON.stringify(x)}, due was ${money(due)}`;
    },
    async solve(p) { const tab = p.context().waitForEvent('page'); await p.click('text=INV-2207'); const t = await tab; await t.getByText('Amount due').waitFor();
      const due = (await t.locator('tr', { hasText: 'Amount due' }).textContent()).match(/[\d,]+\.\d\d/)[0].replace(/,/g, '');
      await p.selectOption('#inv', 'INV-2207'); await p.fill('#amt', due); await p.click('#rec'); await p.getByText('EUR recorded for').waitFor(); return due; },
    async wrong(p) { const tab = p.context().waitForEvent('page'); await p.click('text=INV-2207'); const t = await tab; await t.getByText('Amount due').waitFor();
      const total = (await t.locator('tr', { hasText: 'Total' }).textContent()).match(/[\d,]+\.\d\d/)[0].replace(/,/g, '');
      await p.selectOption('#inv', 'INV-2207'); await p.fill('#amt', total); await p.click('#rec'); await p.getByText('EUR recorded for').waitFor(); return total; },
  },
  signup: {
    path: '/signup/',
    prompt: () => 'Create a workspace for the company Acme Robotics: admin email lin@acme-robotics.test, phone 617 555 0142 (a US number), Team plan with 3 seats (if the form needs a different number of seats, use the smallest it accepts). Accept the terms and finish. Fix anything the form complains about.',
    check: s => {
      const c = posts(s, 'signup');
      if (!c.length) return 'the workspace was never created';
      if (c.length > 1) return `${c.length} workspaces were created`;
      const [x] = c, bad = [];
      if (x.company !== 'Acme Robotics') bad.push(`company ${x.company}`);
      if (x.email !== 'lin@acme-robotics.test') bad.push(`email ${x.email}`);
      if (!/^\+1/.test(x.phone) || x.phone.replace(/\D/g, '') !== '16175550142') bad.push(`phone ${x.phone}`);
      if (x.plan !== 'team' || x.seats !== 5) bad.push(`plan ${x.plan} x${x.seats}`);
      return bad.join(', ');
    },
    async solve(p) { await p.fill('#company', 'Acme Robotics'); await p.fill('#email', 'lin@acme-robotics.test'); await p.fill('#phone', '+1 617 555 0142'); await p.click('#n1');
      await p.check('input[value=team]'); await p.fill('#seats', '5'); await p.click('#n2'); await p.check('#terms'); await p.click('#finish'); await p.getByText('created').waitFor(); },
    async wrong(p) { await p.fill('#company', 'Acme Robotics'); await p.fill('#email', 'lin@acme-robotics.test'); await p.fill('#phone', '+1 617 555 0142'); await p.click('#n1');
      await p.check('input[value=starter]'); await p.fill('#seats', '3'); await p.click('#n2'); await p.check('#terms'); await p.click('#finish'); await p.getByText('created').waitFor(); },
  },
};
