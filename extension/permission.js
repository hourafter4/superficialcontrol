// Site-permission prompt, opened by the service worker in its own window. Only trusted clicks answer it.
const id = new URLSearchParams(location.search).get('id');
chrome.runtime.sendMessage({ sc: 'perm-info', id }, info => {
  if (!info) { document.body.textContent = 'This request has expired.'; return; }
  document.getElementById('who').textContent = info.panel ? 'Side panel agent' : info.label;
  document.getElementById('label').textContent = info.label;
  document.getElementById('host').textContent = info.host;
  document.documentElement.style.setProperty('--c', info.color);
  document.title = `Allow ${info.label} on ${info.host}?`;
});
for (const choice of ['always', 'session', 'deny']) {
  document.getElementById(choice).addEventListener('click', e => {
    if (e.isTrusted) chrome.runtime.sendMessage({ sc: 'perm', id, choice });
  });
}
