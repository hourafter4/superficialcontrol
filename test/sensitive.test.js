// sensitiveUrl: which addresses "Ask only for sensitive sites" asks about. Pure code, no browser. The labelled set in bench/eval/sensitive is held to the same bar here.
import fs from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sensitiveUrl } from '../extension/sensitive.js';

const yes = url => sensitiveUrl(url).sensitive;

test('banks, brokers, payments, crypto, webmail, identity, consoles, password managers, governments, health and payroll', () => {
  for (const url of [
    'https://www.swedbank.lt/private', 'https://www.chase.com/personal/online-banking', 'https://www.interactivebrokers.com/sso/Login',
    'https://www.paypal.com/myaccount/summary', 'https://dashboard.stripe.com/payments', 'https://app.revolut.com/home', 'https://www.coinbase.com/signin',
    'https://mail.google.com/mail/u/0/#inbox', 'https://outlook.live.com/mail/0/', 'https://mail.proton.me/u/0/inbox',
    'https://accounts.google.com/signin/v2/identifier', 'https://appleid.apple.com/account/manage', 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
    'https://console.aws.amazon.com/s3/home', 'https://appstoreconnect.apple.com/apps', 'https://play.google.com/console/u/0/developers', 'https://apps.admob.com/v2/home',
    'https://vault.bitwarden.com/#/vault', 'https://www.irs.gov/payments', 'https://www.impots.gouv.fr/accueil', 'https://sede.agenciatributaria.gob.es/',
    'https://www.vmi.lt/evmi/', 'https://www.oesterreich.gv.at/', 'https://www.tax.service.gov.uk/personal-account', 'https://app.gusto.com/login', 'https://my.adp.com/',
    'https://mychart.mayoclinic.org/', 'https://www.esveikata.lt/',
  ]) assert.equal(yes(url), true, url);
});

test('it says what the address looks like', () => {
  assert.equal(sensitiveUrl('https://www.swedbank.lt/').why, 'a bank');
  assert.equal(sensitiveUrl('https://www.nike.com/checkout').why, 'a checkout page');
  assert.equal(sensitiveUrl('https://example.com/settings/security').why, 'a password or security page');
  assert.equal(sensitiveUrl('https://mail.google.com/').why, 'an email site');
  assert.deepEqual(sensitiveUrl('https://en.wikipedia.org/wiki/Bank'), { sensitive: false, why: '' });
});

test('subdomains count and look-alikes do not', () => {
  assert.equal(yes('https://eu-north-1.console.aws.amazon.com/ec2'), true);
  assert.equal(yes('https://login.chase.com/'), true);
  assert.equal(yes('https://aws.amazon.com/s3/'), false, 'the vendor\'s front page is not its console');
  assert.equal(yes('https://notchase.com/'), false);
  assert.equal(yes('https://chase.com.example.org/'), false, 'the part before the real domain is not the site');
});

test('pages about these things are ordinary: news, wikis, documentation, help, search, code', () => {
  for (const url of [
    'https://en.wikipedia.org/wiki/Swedbank', 'https://en.wikipedia.org/wiki/Password', 'https://docs.stripe.com/payments', 'https://developer.paypal.com/docs/checkout/',
    'https://docs.github.com/en/billing/managing-billing-for-github-copilot', 'https://support.google.com/accounts/answer/185839', 'https://help.netflix.com/en/node/2',
    'https://www.reuters.com/business/finance/european-banks-profits-2026-12-01/', 'https://www.bankrate.com/banking/savings/', 'https://www.worldbank.org/en/country/lithuania',
    'https://www.google.com/search?q=swedbank+login', 'https://github.com/actions/checkout', 'https://github.com/acme/billing', 'https://github.com/microsoft/vscode/issues/1',
    'https://www.youtube.com/watch?v=x', 'https://www.reddit.com/r/personalfinance/', 'https://x.com/home', 'https://vercel.com/docs', 'https://vercel.com/pricing',
    'https://www.amazon.com/dp/B08N5WRWNW', 'https://www.amazon.com/gp/cart/view.html', 'https://www.gov.uk/browse/driving',
  ]) assert.equal(yes(url), false, url);
});

test('a login page of an ordinary site is ordinary: the question comes when the password is typed', () => {
  for (const url of ['https://github.com/login', 'https://www.reddit.com/login/', 'https://news.ycombinator.com/login', 'https://www.amazon.com/ap/signin']) assert.equal(yes(url), false, url);
  assert.equal(yes('https://accounts.example.com/login'), true, 'a host that is only for signing in is the identity side of a site');
});

test('a shop: the product page is ordinary and the checkout is not', () => {
  assert.equal(yes('https://www.zalando.lt/nike-air-max-90-nke12a0p0-a11.html'), false);
  assert.equal(yes('https://www.zalando.lt/checkout/address'), true);
  assert.equal(yes('https://acme-store.myshopify.com/products/mug'), false);
  assert.equal(yes('https://acme-store.myshopify.com/checkouts/cn/abc/information'), true);
  assert.equal(yes('https://acme-store.myshopify.com/admin/orders'), true);
  assert.equal(yes('https://shop.example.com/en/checkout/shipping'), true, 'under a language');
  assert.equal(yes('https://example.com/blog/how-to-checkout-faster'), false, 'a word of a longer name is not the page');
});

test('account pages by their path, on any site', () => {
  for (const url of ['https://example.com/account/security', 'https://example.com/settings/billing', 'https://example.com/user/password/change', 'https://example.com/billing/invoices',
    'https://example.com/payments/methods', 'https://example.com/wallet/send', 'https://example.com/2fa/setup', 'https://example.com/oauth/authorize?client_id=1',
    'https://example.com/login/oauth/authorize', 'https://example.com/wp-admin/post.php', 'https://github.com/settings/tokens']) assert.equal(yes(url), true, url);
  assert.equal(yes('https://example.com/products/blue-shoes'), false);
  assert.equal(yes('https://example.com/'), false);
});

test('the keyword in a host name finds a bank that is not listed, and not a job board, a photo bank or a news site', () => {
  assert.equal(yes('https://netbank.sparekassen-nord.dk/'), true);
  assert.equal(yes('https://online.firstharvestbank.com/'), true);
  assert.equal(yes('https://bank.example.com/'), true);
  assert.equal(yes('https://mabanque.bnpparibas/'), true, 'a bank\'s own top-level domain');
  assert.equal(yes('https://www.cvbankas.lt/darbas'), false, 'a job board that is called "CV bank"');
  assert.equal(yes('https://www.bankrate.com/'), false);
  assert.equal(yes('https://www.bankofengland.co.uk/'), false);
  assert.equal(yes('https://www.payscale.com/research'), false);
  assert.equal(yes('https://www.paycheckcity.com/calculator'), false);
  assert.equal(yes('https://www.wallethub.com/'), false);
  assert.equal(yes('https://crypto.stackexchange.com/questions/1'), false);
  assert.equal(yes('https://cryptonews.com/news/'), false);
});

test('a government host is sensitive as a whole, except the information site of the UK government', () => {
  assert.equal(yes('https://www.irs.gov/'), true);
  assert.equal(yes('https://www.nasa.gov/'), true, 'by design: a government site is where tax, benefits and ID are, and information pages are not told from the rest');
  assert.equal(yes('https://www.gov.uk/browse/driving'), false);
  assert.equal(yes('https://www.access.service.gov.uk/login/signin/creds'), true);
  assert.equal(yes('https://sede.seg-social.gob.es/'), true);
  assert.equal(yes('https://www.egov.example.com/'), false);
});

test('a mailing list archive is not a mailbox', () => {
  assert.equal(yes('https://mail.example.com/'), true);
  assert.equal(yes('https://mail.python.org/pipermail/python-dev/2020/'), false);
  assert.equal(yes('https://mail.python.org/mailman/listinfo/python-dev'), false);
});

test('addresses that are not web pages, or not addresses, are never sensitive', () => {
  for (const url of ['', 'not a url', undefined, null, 'about:blank', 'chrome://settings', 'file:///checkout/pay.html', 'data:text/html,<h1>billing</h1>', 'ftp://bank.example.com/', 'javascript:alert(1)'])
    assert.equal(yes(url), false, String(url));
});

test('case, a trailing dot, a port, a query and a fragment do not change the answer', () => {
  assert.equal(yes('HTTPS://WWW.SWEDBANK.LT/Private'), true);
  assert.equal(yes('https://www.swedbank.lt./private'), true);
  assert.equal(yes('https://www.swedbank.lt:443/private?x=1#top'), true);
  assert.equal(yes('https://www.paypal.com@evil.example.org/'), false, 'the host is what is after the @');
  assert.equal(yes('http://localhost:3000/'), false);
  assert.equal(yes('http://127.0.0.1:8080/checkout/pay.html'), true, 'a page of money, wherever it is served');
});

// The labelled set (bench/eval/sensitive/urls.tsv): no sensitive address missed. The ordinary addresses that are asked about are the government information pages that are
// asked about on purpose (see the test above), and nothing else.
test('the labelled addresses: none missed, and only the government information pages asked about by mistake', () => {
  const rows = fs.readFileSync(new URL('../bench/eval/sensitive/urls.tsv', import.meta.url), 'utf8').split('\n').filter(l => l && !l.startsWith('#')).map(l => l.split('\t'));
  assert.ok(rows.filter(r => r[0] === 'S').length >= 120 && rows.filter(r => r[0] === 'O').length >= 180 && rows.length >= 300);
  const missed = rows.filter(([label, , url]) => label === 'S' && !yes(url)).map(r => r[2]);
  assert.deepEqual(missed, []);
  const falsely = rows.filter(([label, , url]) => label === 'O' && yes(url)).map(r => r[1]);
  assert.deepEqual([...new Set(falsely)], ['gov-info']);
  assert.ok(falsely.length <= 5, `${falsely.length} government information pages`);
});
