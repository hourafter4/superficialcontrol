// Real-site capability check: drives one web pattern per case through the same tools a harness gets,
// and checks the outcome on the page. Deterministic (no LLM): tells us what the tools can and can't do.
//   node scripts/capability-check.js [only-case-id ...]
// The first visit asks you to allow the-internet.herokuapp.com: choose "Always allow" once.
process.env.SC_BROWSER ||= 'main';      // your own Chrome, as before: not the agent browser
const { BrowserClient } = await import('../bridge/client.js');

const T = 'https://the-internet.herokuapp.com';
const b = new BrowserClient('capability-check', process.env.SC_SESSION || 'capability');
const txt = c => c.filter(x => x.type === 'text').map(x => x.text).join('\n');
const call = async (tool, args = {}) => txt(await b.call(tool, tool === 'read_page' ? { full: true, ...args } : args));   // full: it re-reads pages it has seen, and "unchanged" would hide the listing
const ref = (tree, re) => {
  const line = tree.split('\n').find(l => /\[ref_\d+\]/.test(l) && re.test(l));
  if (!line) throw new Error(`no element matching ${re}`);
  return line.match(/\[(ref_\d+)\]/)[1];
};
const click = async (tree, re) => call('computer', { action: 'left_click', ref: ref(tree, re) });
const open = async url => { await call('navigate', { url }); return call('read_page', {}); };
const expect = (cond, msg) => { if (!cond) throw new Error(msg); };

const CASES = {
  async checkboxes() {
    const t = await open(`${T}/checkboxes`);
    await click(t, /checkbox "checkbox 1"/);
    expect(/checkbox "checkbox 1" \[ref_\d+\] checked[\s\S]*checkbox "checkbox 2" \[ref_\d+\] checked/.test(await call('read_page')), 'first box not checked');
  },
  async dropdown() {
    const t = await open(`${T}/dropdown`);
    await call('form_input', { ref: ref(t, /combobox/), value: 'Option 2' });
    expect(/value="Option 2"/.test(await call('read_page')), 'select not set');
  },
  async login_form() {
    const t = await open(`${T}/login`);
    await call('browser_batch', { actions: [
      { tool: 'computer', args: { action: 'type', ref: ref(t, /textbox "Username"/), text: 'tomsmith' } },
      { tool: 'computer', args: { action: 'type', ref: ref(t, /textbox "Password"/), text: 'SuperSecretPassword!' } },
      { tool: 'computer', args: { action: 'key', text: 'Enter' } },
    ] });
    expect(/You logged into a secure area|Welcome to the Secure Area/.test(await call('get_page_text')), 'not logged in');
  },
  async js_confirm() {
    const t = await open(`${T}/javascript_alerts`);
    const r = await click(t, /button "Click for JS Confirm"/);
    expect(/dialog confirm .* is open/.test(r), 'dialog not held for the agent');
    await call('computer', { action: 'key', text: 'Enter' });
    expect(/You clicked: Ok/.test(await call('get_page_text')), 'confirm not accepted');
  },
  async new_window() {
    const t = await open(`${T}/windows`);
    const r = await click(t, /link "Click Here"/);
    expect(/opened a new tab/.test(r), 'new tab not reported');
    expect(/New Window/.test(await call('get_page_text')), 'not on the new tab');
    const id = Number(r.match(/tabId=(\d+)/)[1]);
    await call('tabs_close', { tabId: id });
  },
  async hover_reveal() {
    await open(`${T}/hovers`);
    await call('computer', { action: 'hover', coordinate: await centerOf('.figure img') });
    expect(/link "View profile"/.test(await call('read_page')), 'hover did not reveal link');
  },
  async dynamic_loading() {
    const t = await open(`${T}/dynamic_loading/2`);
    await click(t, /button "Start"/);
    for (let i = 0; i < 10 && !/Hello World!/.test(await call('get_page_text')); i++) await call('computer', { action: 'wait', duration: 1 });
    expect(/Hello World!/.test(await call('get_page_text')), 'content never appeared');
  },
  async key_presses() {
    const t = await open(`${T}/key_presses`);
    await click(t, /textbox/);
    await call('computer', { action: 'key', text: 'Tab' });
    expect(/You entered: TAB/.test(await call('get_page_text')), 'key not received');
  },
  async infinite_scroll() {
    await open(`${T}/infinite_scroll`);
    const before = (await call('get_page_text')).length;
    for (let i = 0; i < 3; i++) await call('computer', { action: 'scroll', scroll_direction: 'down', scroll_amount: 10 });
    await call('computer', { action: 'wait', duration: 1 });
    expect((await call('get_page_text')).length > before * 1.3, 'no new content loaded');
  },
  async context_menu() {
    await open(`${T}/context_menu`);
    const r = await call('computer', { action: 'right_click', coordinate: await centerOf('#hot-spot') });
    expect(/alert dialog appeared: "You selected a context menu"/.test(r), 'context menu alert not reported');
  },
  async iframe_same_origin() {
    await open(`${T}/iframe`);
    const t = await call('read_page');
    expect(/textbox|Your content goes here/.test(t), 'iframe content not visible in read_page');
  },
  async shadow_dom() {
    await open(`${T}/shadowdom`);
    expect(/Let's have some different text!/.test(await call('get_page_text')) && /In a list!/.test(await call('get_page_text')), 'shadow DOM text missing');
  },
  async drag_and_drop() {
    const t = await open(`${T}/drag_and_drop`);
    const r = await call('computer', { action: 'left_click_drag', start_ref: ref(t, /draggable "A"/), ref: ref(t, /draggable "B"/) });
    expect(/draggable "B"[\s\S]*draggable "A"/.test(await call('read_page')), `columns not swapped (${r.split('\n')[0]})`);
  },
  async file_upload() {
    const t = await open(`${T}/upload`);
    await call('file_upload', { ref: ref(t, /button "Choose file/), paths: [new URL('../README.md', import.meta.url).pathname] });
    await click(await call('read_page'), /button "Upload"/);
    expect(/File Uploaded!/.test(await call('get_page_text')), 'upload failed');
  },
  async react_todomvc() {
    const t = await open('https://todomvc.com/examples/react/dist/');
    const box = ref(t, /textbox/);
    await call('computer', { action: 'type', ref: box, text: 'buy milk' });
    await call('computer', { action: 'key', text: 'Enter' });
    await call('computer', { action: 'type', ref: box, text: 'write tests' });
    await call('computer', { action: 'key', text: 'Enter' });
    const t2 = await call('read_page');
    await click(t2, /checkbox "buy milk"/);
    expect(/1 item left/.test(await call('get_page_text')), 'React state not updated');
  },
};

// Centre of a CSS selector in viewport px. Test-only: asks the demo Chrome's DevTools port directly,
// so the check doesn't depend on the agent tools it is testing.
async function centerOf(sel, port = 9555) {
  const url = (await call('tabs_context')).match(/^\* .* — (\S+)$/m)[1];
  const t = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(x => x.type === 'page' && x.url === url);
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise(r => ws.onopen = r);
  const res = await new Promise(r => {
    ws.onmessage = m => r(JSON.parse(m.data));
    ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { returnByValue: true,
      expression: `(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.scrollIntoView({block:'center'}); const b = e.getBoundingClientRect(); return [b.left + b.width/2, b.top + b.height/2]; })()` } }));
  });
  ws.close();
  return res.result.result.value;
}

const only = process.argv.slice(2);
const results = [];
for (const [id, fn] of Object.entries(CASES)) {
  if (only.length && !only.includes(id)) continue;
  const t0 = Date.now();
  try { await fn(); results.push([id, 'PASS', '']); } catch (e) { results.push([id, 'FAIL', e.message.slice(0, 120)]); }
  console.log(`${results.at(-1)[1]}  ${id.padEnd(20)} ${((Date.now() - t0) / 1000).toFixed(1)}s ${results.at(-1)[2]}`);
}
b.close();
console.log(`\n${results.filter(r => r[1] === 'PASS').length}/${results.length} passed`);
