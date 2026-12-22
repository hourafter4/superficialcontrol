// The prompt of the extension, opened by the service worker in its own window: a site that an agent wants to use, a password, card or code that it wants to type (and the site
// with it), one action that the user asked to be asked about ("Place order"), where an agent should work, or Chrome's own access to websites. Only trusted clicks answer it.
// What is said about a page (its host, the name of a button) is the page's, and is only ever set as text.
const id = new URLSearchParams(location.search).get('id');
const $ = x => document.getElementById(x);
const bold = (id, text) => { const b = document.createElement('b'); b.id = id; b.textContent = text; return b; };

// The window shows nothing until it knows what it asks: no flash of a question that is not this one, with buttons that are not this one's.
// And it takes no answer for the first half second: the window comes up in front of what the user was doing, and a click or an Enter that was already on its way (to the page, to the
// agent's own window) must not answer a question they have not read. Its buttons (and the tick) are off until then.
const WAIT_MS = 500;
chrome.runtime.sendMessage({ sc: 'perm-info', id }, info => {
  document.body.hidden = false;
  if (!info) { document.body.textContent = 'This request has expired.'; return; }
  setTimeout(() => { for (const b of document.querySelectorAll('button, input')) b.disabled = false; }, WAIT_MS);
  const agent = info.label;
  $('who').textContent = info.panel ? 'Side panel agent' : agent;
  document.documentElement.style.setProperty('--c', info.color);
  if (info.kind === 'browser') {
    $('title').replaceChildren('Where should ', bold('label', agent), ' work?');
    document.title = `Where should ${agent} work?`;
    for (const x of ['note', 'always', 'session', 'deny']) $(x).hidden = true;
    for (const x of ['main', 'agent', 'everyRow']) $(x).hidden = false;
  } else if (info.kind === 'access') {
    $('title').textContent = document.title = 'Superficial needs access to websites';
    $('note').textContent = 'Chrome does not allow it here yet, so agents cannot see or use the page.\n\nAllowing it does not change what Superficial asks you: by default, agents ask before each new site.';
    for (const x of ['always', 'session']) $(x).hidden = true;
    $('grant').hidden = false;
    $('deny').textContent = 'Not now';
  } else if (info.kind === 'site') {
    $('label').textContent = agent;
    $('host').textContent = info.host;
    if (info.why) $('note').textContent = `Asked because this looks like ${info.why}. It will see the pages and can click, type and submit forms there. You can remove sites later in the side panel settings.`;
    document.title = `Allow ${agent} on ${info.host}?`;
  } else {
    // "<agent> wants to type into a password field on example.com" / "<agent> wants to click “Place order” on amazon.com"
    $('title').replaceChildren(`${agent} wants to `, bold('what', info.what), ' on ', bold('host', info.host));
    document.title = `Allow ${info.what} on ${info.host}?`;
    if (info.kind === 'field') $('note').textContent = 'Allowing it lets the agent read and act on this site, not only type here. You can remove sites later in the side panel settings.';
    else {
      $('note').textContent = 'It happens once, if you allow it.';
      for (const b of ['always', 'session']) $(b).hidden = true;
      $('allow').hidden = false;
    }
  }
});
// Chrome asks the user itself, in a dialog of its own, and only for a click in a page of the extension. The worker sees the access come, and closes this window.
$('grant').addEventListener('click', e => {
  if (e.isTrusted) chrome.permissions.request({ origins: ['<all_urls>'] }).catch(() => {});
});
for (const choice of ['always', 'session', 'allow', 'deny', 'main', 'agent']) {
  $(choice).addEventListener('click', e => {
    if (e.isTrusted) chrome.runtime.sendMessage({ sc: 'perm', id, choice, every: $('every').checked });       // (every: the tick of the question where an agent works)
  });
}
