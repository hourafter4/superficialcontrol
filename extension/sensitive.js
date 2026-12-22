// Which addresses are sensitive, for "Ask only for sensitive sites" in settings. Pure: no chrome.*, so it runs under Node too
// (bench/eval/sensitive/run.mjs measures it on labelled addresses, test/sensitive.test.js tests it).
//
// sensitiveUrl(url) -> { sensitive, why }   why: what it looks like, for the question ("a bank", "a checkout page"); '' when it is not sensitive.
//
// What counts: the sites where an agent would see or do something about the user's money, mail, identity, secrets or access: banks, brokers, payment and crypto services, webmail,
// sign-in and account-security pages, cloud, ad and store consoles, password managers, government, health and payroll sites (the whole host: its marketing page cannot be told from the
// service), and a checkout, payment, billing, wallet, password, 2FA, consent or admin page of any site. What does not: a shop's product pages, news and advice about these things,
// a vendor's own documentation, help and pricing pages, wikis, code hosts, search, video, social, and a login page of an ordinary site (the question comes when the agent types into
// its password field, see content.js). A list is only ever a list of the sites that are known: a keyword in the host name finds the bank that is not listed.
// A government site is sensitive as a whole (tax, benefits and ID are there) though most of its pages are information: that costs a question now and then, by design.
// It decides by the address alone and never leaves the extension.

const WHY = {
  banking: 'a bank', brokerage: 'a brokerage', payments: 'a payments site', crypto: 'a crypto site', webmail: 'an email site', identity: 'a sign-in or account site',
  account: 'an account settings page', cloud: 'an admin console', passwords: 'a password manager', government: 'a government site', health: 'a health site',
  payroll: 'a payroll or HR site', checkout: 'a checkout page', payment: 'a payment page', billing: 'a billing page', wallet: 'a wallet page',
  security: 'a password or security page', consent: 'a page that grants access to an account', admin: 'an admin page', login: 'a sign-in or account site',
};

// ---------- sites that are known: the host and everything under it, or the host and a path (a "/"), and for a tenant every host under it that is not the vendor's own front page ----------
const SITES = {
  banking: `
    chase.com bankofamerica.com wellsfargo.com citi.com citibank.com capitalone.com usbank.com pnc.com truist.com tdbank.com ally.com discover.com americanexpress.com synchrony.com
    sofi.com chime.com marcus.com navyfederal.org usaa.com citizensbank.com fifththird.com regions.com key.com huntington.com mtb.com santanderbank.com bmoharris.com
    rbc.com rbcroyalbank.com td.com scotiabank.com bmo.com cibc.com desjardins.com tangerine.ca simplii.com
    barclays.co.uk barclays.com hsbc.co.uk hsbc.com lloydsbank.com lloydsbank.co.uk halifax.co.uk natwest.com rbs.co.uk santander.co.uk nationwide.co.uk monzo.com starlingbank.com tsb.co.uk
    firstdirect.com co-operativebank.co.uk virginmoney.com bankofscotland.co.uk metrobankonline.co.uk aib.ie bankofireland.com permanenttsb.ie bankofcyprus.com
    sparkasse.de commerzbank.de deutsche-bank.de ing.de ing-diba.de dkb.de n26.com comdirect.de postbank.de consorsbank.de hypovereinsbank.de targobank.de santander.de vr.de
    raiffeisen.at erstebank.at sparkasse.at bawag.at ubs.com credit-suisse.com postfinance.ch raiffeisen.ch zkb.ch
    bnpparibas.com bnpparibas.net bnpparibas.fr credit-agricole.fr societegenerale.fr labanquepostale.fr boursorama.com creditmutuel.fr cic.fr lcl.fr caisse-epargne.fr hellobank.fr
    fortuneo.fr bbva.es bbva.com bbva.mx santander.com bancosantander.es santander.com.br santander.pl santander.pt caixabank.es bankinter.com bancsabadell.com sabadell.com unicajabanco.es
    ibercaja.es openbank.es ing.es kutxabank.es cgd.pt millenniumbcp.pt novobanco.pt bancobpi.pt activobank.pt
    intesasanpaolo.com unicredit.it bnl.it mps.it bancobpm.it fineco.it mediolanum.it ing.it poste.it postepay.it
    ing.nl ing.be rabobank.nl abnamro.nl asnbank.nl snsbank.nl bunq.com knab.nl triodos.nl kbc.be belfius.be bnpparibasfortis.be argenta.be
    nordea.com nordea.se nordea.fi nordea.dk nordea.no danskebank.com danskebank.dk handelsbanken.se handelsbanken.com swedbank.se swedbank.lt swedbank.lv swedbank.ee seb.se seb.lt seb.lv seb.ee
    sebgroup.com op.fi spankki.fi aktia.fi dnb.no sparebank1.no jyskebank.dk nordnet.se nordnet.no nordnet.dk nordnet.fi lansforsakringar.se
    lhv.ee luminor.lt luminor.lv luminor.ee citadele.lt citadele.lv citadele.ee medicinosbankas.lt artea.lt siauliubankas.lt inbank.lt revolut.com
    pkobp.pl mbank.pl ing.pl bnpparibas.pl pekao.com.pl millenniumbank.pl credit-agricole.pl csas.cz kb.cz csob.cz moneta.cz tatrabanka.sk slsp.sk
    sberbank.ru tinkoff.ru vtb.ru alfabank.ru privatbank.ua monobank.ua isbank.com.tr garantibbva.com.tr bankhapoalim.com leumi.co.il
    smbc.co.jp mufg.jp mizuhobank.co.jp rakuten-bank.co.jp hdfcbank.com icicibank.com axisbank.com sbi.co.in onlinesbi.sbi kotak.com dbs.com ocbc.com uob.com.sg icbc.com.cn ccb.com
    kbstar.com shinhan.com itau.com.br bradesco.com.br bb.com.br nubank.com.br inter.co bancolombia.com banorte.com banamex.com bancochile.cl
    commbank.com.au anz.com.au anz.co.nz westpac.com.au nab.com.au bendigobank.com.au absa.co.za fnb.co.za standardbank.co.za nedbank.co.za emiratesnbd.com`,
  brokerage: `
    schwab.com fidelity.com vanguard.com etrade.com tdameritrade.com ameritrade.com interactivebrokers.com robinhood.com webull.com tastytrade.com merrilledge.com trading212.com
    degiro.nl degiro.com degiro.de etoro.com freetrade.io saxo.com tradestation.com firstrade.com moomoo.com scalable.capital traderepublic.com avanza.se lynxbroker.de flatex.de
    plus500.com ig.com xtb.com`,
  payments: `
    paypal.com paypal.me dashboard.stripe.com checkout.stripe.com buy.stripe.com billing.stripe.com connect.stripe.com wise.com transferwise.com payoneer.com cash.app venmo.com
    zellepay.com squareup.com/dashboard squareup.com/login app.squareup.com mollie.com ca-live.adyen.com ca-test.adyen.com braintreegateway.com authorize.net 2checkout.com
    vendors.paddle.com manage.gocardless.com skrill.com neteller.com paysafecard.com alipay.com pay.weixin.qq.com paytm.com phonepe.com dashboard.razorpay.com mercadopago.com
    me.sumup.com zettle.com paysera.lt paysera.com montonio.com vipps.no mobilepay.dk twint.ch app.klarna.com login.klarna.com portal.afterpay.com pay.google.com payments.google.com
    pay.amazon.com checkout.shopify.com checkout.visa.com secure.checkout.visa.com`,
  crypto: `
    coinbase.com binance.com binance.us kraken.com crypto.com gemini.com bitstamp.net bitfinex.com bitpanda.com bybit.com okx.com kucoin.com htx.com gate.io mexc.com bitget.com
    bitvavo.com bitso.com uphold.com login.blockchain.com exchange.blockchain.com wallet.blockchain.com portfolio.metamask.io app.uniswap.org app.aave.com app.compound.finance
    curve.fi pancakeswap.finance app.1inch.io wallet.polygon.technology`,
  webmail: `
    mail.google.com gmail.com outlook.live.com outlook.office.com outlook.office365.com outlook.com hotmail.com mail.yahoo.com icloud.com mail.zoho.com mail.zoho.eu app.fastmail.com
    mail.yandex.com mail.yandex.ru e.mail.ru mail.ru gmx.net gmx.com web.de mail.com mail.aol.com app.tuta.com mail.tutanota.com mailbox.org posteo.de mail.one.com`,
  identity: `
    accounts.google.com myaccount.google.com myactivity.google.com takeout.google.com appleid.apple.com account.apple.com idmsa.apple.com account.microsoft.com login.microsoftonline.com
    login.live.com login.microsoft.com id.atlassian.com id.me accountscenter.facebook.com accountscenter.instagram.com login.salesforce.com admin.duosecurity.com`,
  account: `
    facebook.com/settings facebook.com/security facebook.com/two_factor instagram.com/accounts/password instagram.com/accounts/edit instagram.com/accounts/privacy_and_security
    x.com/settings twitter.com/settings linkedin.com/psettings linkedin.com/settings linkedin.com/checkpoint github.com/settings github.com/login/oauth github.com/login/device
    github.com/sessions github.com/password_reset gitlab.com/-/profile gitlab.com/-/user_settings google.com/accounts amazon.com/gp/buy amazon.com/cpe amazon.com/gp/css
    microsoft.com/account`,
  cloud: `
    console.aws.amazon.com signin.aws.amazon.com console.cloud.google.com portal.azure.com ms.portal.azure.com entra.microsoft.com admin.microsoft.com intune.microsoft.com
    security.microsoft.com compliance.microsoft.com dash.cloudflare.com app.netlify.com dashboard.heroku.com cloud.digitalocean.com cloud.linode.com cloud.oracle.com cloud.ibm.com
    console.hetzner.cloud accounts.hetzner.com robot.hetzner.com cloud.mongodb.com console.neon.tech dashboard.render.com fly.io/dashboard railway.app/dashboard app.supabase.com
    supabase.com/dashboard console.firebase.google.com appstoreconnect.apple.com developer.apple.com/account play.google.com/console apps.admob.com admob.google.com ads.google.com
    adsense.google.com analytics.google.com tagmanager.google.com search.google.com/search-console admin.google.com business.google.com merchants.google.com studio.youtube.com
    business.facebook.com adsmanager.facebook.com business.instagram.com ads.tiktok.com ads.twitter.com linkedin.com/campaignmanager admin.shopify.com accounts.shopify.com partners.shopify.com
    dcc.godaddy.com account.godaddy.com sso.godaddy.com manage.auth0.com console.twilio.com app.sendgrid.com console.scaleway.com ovh.com/manager app.datadoghq.com
    sentry.io/organizations app.terraform.io console.alibabacloud.com console.cloud.tencent.com`,
  passwords: `
    vault.bitwarden.com vault.bitwarden.eu my.1password.com start.1password.com vault.lastpass.com app.dashlane.com passwords.google.com vault.keepersecurity.com app.nordpass.com`,
  health: `
    mychart.org healthy.kaiserpermanente.org member.cigna.com myuhc.com anthem.com patientaccess.com esveikata.lt ameli.fr nhsapp.service.gov.uk access.login.nhs.uk`,
  payroll: `
    adp.com paychex.com paycomonline.net ultipro.com justworks.com zenefits.com myworkday.com`,
  government: `
    bund.de elster.de arbeitsagentur.de vmi.lt sodra.lt epaslaugos.lt registrucentras.lt regitra.lt canada.ca inps.it skatteverket.se belastingdienst.nl digid.nl mijnoverheid.nl
    login.gov id.me uscis.gov`,
};
// Vendors with a front page and a tenant for each customer under it: every host under them is the customer's own, except the vendor's.
const TENANTS = {
  identity: 'okta.com oktapreview.com onelogin.com auth0.com pingidentity.com proton.me protonmail.com',
  passwords: '1password.com',
  payroll: 'gusto.com rippling.com deel.com bamboohr.com paylocity.com personio.de personio.com hibob.com remote.com ukg.com',
};
const VENDOR_OWN = new Set(['www', 'developer', 'developers', 'docs', 'support', 'help', 'blog', 'status', 'community', 'learn', 'investors', 'ir', 'careers', 'jobs', 'press', 'shop', 'store']);

// ---------- hosts that are about the thing, not the thing: documentation, help, news, wikis ----------
const ABOUT_LABEL = new Set(['docs', 'doc', 'documentation', 'developer', 'developers', 'help', 'support', 'learn', 'blog', 'news', 'wiki', 'kb', 'community', 'forum', 'forums', 'answers', 'status']);
const ABOUT_SITE = /(?:^|\.)(?:wikipedia|wikimedia|wikidata|wiktionary|wikibooks|wikisource|mediawiki)\.org$/;
const ABOUT_PATH = new Set(['docs', 'doc', 'documentation', 'help', 'support', 'blog', 'wiki', 'news', 'article', 'articles', 'learn', 'guide', 'guides', 'kb', 'faq', 'community', 'forum', 'forums',
  'topic', 'topics', 'tag', 'tags', 'search', 'reference', 'manual', 'tutorial', 'tutorials', 'press', 'stories', 'story', 'resources', 'insights', 'knowledge-base']);
// Code hosts and communities where the path is a user's or a project's name: "actions/checkout", "acme/billing" are repositories.
const CODE_HOST = /(?:^|\.)(?:github\.com|gitlab\.com|bitbucket\.org|codeberg\.org|sr\.ht|npmjs\.com|pypi\.org|crates\.io|huggingface\.co|stackoverflow\.com|stackexchange\.com|ycombinator\.com|dev\.to|medium\.com|reddit\.com|substack\.com)$/;

// ---------- the host's own words ----------
// A bank that is not in the lists, by the words of its host name (the labels split at dots and hyphens, trailing digits dropped). Two signs, and no more: a job board called
// cvbankas.lt, a photo bank and a food bank are not banks, and a bank that nothing here knows still gets a question when the agent types a password or a card into its page.
//   - a word that is bank (or banking, or the word for it in a few languages), alone or with e, i, net, internet or online in front: netbank.example.dk, bank.example.com
//   - a word that ends in bank or banking (swedbank, volksbank) on a host that has a sign-in subdomain (online., ebanking., ib., my., secure. ...): online.firstharvestbank.com
const BANK_WORD = /^(?:e|i|net|internet|online|mobile|tele)?(?:bank|banking|bankas|banka|banque|banco|banca|banken)$/;
// The endings that only a bank has (a bank's own top-level domain): mabanque.bnpparibas, example.bank.
const BANK_TLD = /\.(?:bank|bnpparibas|hsbc|barclays|citi|chase|jpmorgan|ubs|bbva|santander|bradesco|itau|sbi|axis|db)$/;
const BANK_ENDS = /(?:bank|banking)$/;
const NOT_BANK = /^(?:world|food|blood|river|sand|data|seed|photo|piggy|memory|gene|snow|image|power|job|time|idea)bank$/;
const ONLINE_SUB = /^(?:online|e-?banking|e-?bank|net-?bank|internet-?bank|i-?bank|ib|mb|secure|login|signin|my|app|mobile|portal|members?)$/;
const HOST_WORD = new Set(['pay', 'payment', 'payments', 'wallet', 'checkout', 'billing']);
// A label before the registrable domain that names a page of sign-in, account, payment or admin: login.example.com, pay.example.com, admin.example.com, mychart.hospital.org.
const SUB_LABEL = {
  login: 'login', signin: 'login', 'sign-in': 'login', sso: 'login', auth: 'login', accounts: 'login', account: 'login', idp: 'login',
  pay: 'payment', payment: 'payment', payments: 'payment', billing: 'billing', checkout: 'checkout', wallet: 'wallet', vault: 'passwords',
  admin: 'admin', dashboard: 'admin', console: 'admin', mychart: 'health', webmail: 'webmail', owa: 'webmail', mail: 'webmail',
};
const ARCHIVE = /^\/(?:pipermail|mailman|hyperkitty|archives?|lists?)(?:\/|$)/;      // the public archive of a mailing list (mail.python.org), not a mailbox
const SECOND_LEVEL = new Set(['co', 'com', 'org', 'net', 'gov', 'edu', 'ac', 'or', 'ne', 'go', 'gob', 'gouv']);

// ---------- government hosts by their ending ----------
const GOV = /(?:^|\.)(?:gov|mil|gouv\.[a-z]{2,3}|gob\.[a-z]{2,3}|gov\.[a-z]{2,3}|gov\.[a-z]{2}\.[a-z]{2}|gv\.at|fgov\.be|admin\.ch|govt\.nz|gc\.ca|go\.(?:jp|kr|id|th|ke|tz|ug|cr))$/;

// ---------- pages of any host by their path ----------
const FIRST_SEGMENT = {
  checkout: 'checkout', checkouts: 'checkout', payment: 'payment', payments: 'payment', pay: 'payment', billing: 'billing', wallet: 'wallet',
  password: 'security', 'change-password': 'security', change_password: 'security', '2fa': 'security', mfa: 'security',
  admin: 'admin', 'wp-admin': 'admin', 'wp-login.php': 'admin', phpmyadmin: 'admin', administrator: 'admin',
};
const ACCOUNTISH = new Set(['account', 'accounts', 'settings', 'setting', 'profile', 'user', 'users', 'me', 'my-account', 'myaccount', 'preferences', 'security']);
const SECRETISH = /^(?:security|billing|passwords?|payments?|payment[-_ ]?(?:methods?|options|details|info)|2fa|mfa|two[-_]?factor|tokens?|api[-_]?keys?|ssh|keys|login[-_]?activity|sessions)$/;
const TWO_FACTOR = /^(?:two[-_]?factor|twofactor|2fa|mfa)$/;
const OAUTH = /^(?:oauth2?|openid|oidc|connect|o|auth)$/;

// ---------- the data, made lookup-ready ----------
const pages = new Map();         // domain -> [{ path, why }]: a known page of a site
const sites = new Map();         // domain -> why: the whole site
for (const [cat, list] of Object.entries(SITES)) for (const site of list.trim().split(/\s+/)) {
  const slash = site.indexOf('/');
  if (slash < 0) sites.set(site, WHY[cat]);
  else { const d = site.slice(0, slash); (pages.get(d) ?? pages.set(d, []).get(d)).push({ path: site.slice(slash), why: WHY[cat] }); }
}
const tenants = new Map();       // domain -> why
for (const [cat, list] of Object.entries(TENANTS)) for (const d of list.split(' ')) tenants.set(d, WHY[cat]);

const YES = why => ({ sensitive: true, why });
const NO = { sensitive: false, why: '' };

// The registrable part of a host: example.com, example.co.uk.
function registrable(labels) {
  const n = labels.length;
  return n >= 3 && SECOND_LEVEL.has(labels[n - 2]) && labels[n - 1].length === 2 ? 3 : 2;
}

export function sensitiveUrl(url) {
  let u;
  try { u = new URL(url); } catch { return NO; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return NO;
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  let path = u.pathname.toLowerCase();
  try { path = decodeURIComponent(path); } catch { /* keep it as written */ }
  const labels = host.split('.');
  const numeric = /^[\d.]+$/.test(host) || host.includes(':') || host === 'localhost' || host.endsWith('.localhost');

  // 1. a known page of a site (a path of its own). On a host that is about the thing (docs.github.com, support.google.com) only a page of that very host counts.
  const suffixes = labels.slice(0, -1).map((_, i) => labels.slice(i).join('.'));
  const about = ABOUT_LABEL.has(labels[0]) || ABOUT_SITE.test(host);
  if (!numeric) {
    for (const d of suffixes) if (!about || d === host) for (const e of pages.get(d) ?? []) if (path === e.path || path.startsWith(`${e.path}/`)) return YES(e.why);
  }
  // 2. a host that is about the thing: documentation, help, a wiki, news
  if (!numeric && about) return NO;
  // 2b. a known site
  if (!numeric) for (const d of suffixes) if (sites.has(d)) return YES(sites.get(d));
  // 3. a vendor's tenant, a government, a vercel dashboard
  if (!numeric) {
    for (let i = 1; i < labels.length - 1; i++) {
      const why = tenants.get(labels.slice(i).join('.'));
      if (why && !VENDOR_OWN.has(labels[0])) return YES(why);
    }
    if (GOV.test(host) && !(host === 'www.gov.uk' || host === 'gov.uk')) return YES(WHY.government);
    if (BANK_TLD.test(host)) return YES(WHY.banking);
    if (/(?:^|\.)vercel\.com$/.test(host)) {
      const first = path.split('/')[1] ?? '';
      if (first && !/^(?:docs|blog|pricing|templates|products|solutions|customers|changelog|guides|kb|academy|enterprise|contact|about|legal|security|home|careers|partners|ai|oss|help|support|resources|events|login|signup|new|home)$/.test(first)) return YES(WHY.cloud);
    }
  }
  // 4. the words of the host
  if (!numeric) {
    const own = registrable(labels), subs = labels.slice(0, labels.length - own);
    const words = labels.join('-').split('-').map(x => x.replace(/\d+$/, '')).filter(Boolean);
    if (words.some(w => BANK_WORD.test(w) || (BANK_ENDS.test(w) && !NOT_BANK.test(w) && subs.some(s => ONLINE_SUB.test(s))))) return YES(WHY.banking);
    for (const w of host.split(/[.-]/)) if (HOST_WORD.has(w)) return YES(WHY[SUB_LABEL[w] ?? w] ?? WHY.payment);
    for (const s of subs) if (SUB_LABEL[s] && !(s === 'mail' && ARCHIVE.test(path))) return YES(WHY[SUB_LABEL[s]]);
  }
  // 5. the page: its path
  if (CODE_HOST.test(host)) return NO;
  const parts = path.split('/').filter(Boolean);
  if (!parts.length || ABOUT_PATH.has(parts[0])) return NO;
  const at = /^[a-z]{2}(?:[-_][a-z]{2,4})?$/.test(parts[0]) ? 1 : 0;          // a language: /en/checkout
  const first = parts[at];
  if (first && Object.hasOwn(FIRST_SEGMENT, first)) return YES(WHY[FIRST_SEGMENT[first]]);
  if (parts.some(p => p === 'checkout' || p === 'checkouts')) return YES(WHY.checkout);
  if (parts.some(p => TWO_FACTOR.test(p))) return YES(WHY.security);
  for (let i = 0; i + 1 < parts.length; i++) if (ACCOUNTISH.has(parts[i]) && SECRETISH.test(parts[i + 1])) return YES(WHY[/billing|payment/.test(parts[i + 1]) ? 'billing' : 'security']);
  if (parts.some(p => p === 'authorize' || p === 'authorise') && (parts.some(p => OAUTH.test(p)) || u.searchParams.has('client_id') || u.searchParams.has('response_type'))) return YES(WHY.consent);
  return NO;
}
