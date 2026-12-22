// The hard tier of the real-site benchmark (bench/real/run.mjs --suite hard): tasks where a browser tool or a small model is likely to
// fail, on real public sites (no sign-in, nothing bought, posted or changed). Same shape as tasks.mjs: a prompt with its start URL, an
// oracle that knows the right answer (a fixed fact, or one read from the site or its own data source when the run starts and, for data
// that moves, again when the attempt ends) and verify(), which checks the model's final answer against it. Every task has a trap that
// is written next to it; see HARD.md for what each one did to the servers.
import { get, has, mentionsNumber, mentionsDate, unusable, decode, textOf } from './tasks.mjs';

const numbersIn = s => (String(s).match(/\d{1,3}(?:,\d{3})+|\d+/g) ?? []).map(x => +x.replace(/,/g, ''));
const near = (answer, n, tol) => numbersIn(answer).some(x => Math.abs(x - n) <= tol);
const fmt = n => n.toLocaleString('en-US');
const csvRow = line => { const out = []; let cur = '', q = false; for (const ch of line) { if (ch === '"') q = !q; else if (ch === ',' && !q) { out.push(cur); cur = ''; } else cur += ch; } out.push(cur); return out; };
const json = async url => JSON.parse(await get(url));

// A page that refuses plain HTTP clients but not a browser: read in a headless Chromium of its own (never the one under test).
async function inBrowser(url, fn) {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await (await browser.newContext({ locale: 'en-GB', viewport: { width: 1280, height: 800 } })).newPage();
    const res = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    if (!res || res.status() >= 400) throw new Error(`${res?.status()} ${url}`);
    await page.waitForTimeout(2000);
    return await fn(page);
  } finally { await browser.close(); }
}

// ---- Steam store search: the tag box only suggests tags on keyup (typed text alone shows nothing); the price slider is an <input type=range> that the page gives role=button, with no name and no value in the tree ----
const STEAM = 'https://store.steampowered.com';
async function steam() {
  const list = await json(`${STEAM}/tagdata/populartags/english`);
  const ids = ['Singleplayer', 'Roguelike Deckbuilder'].map(n => list.find(t => t.name === n)?.tagid);
  if (ids.includes(undefined)) return unusable('a tag is not in the popular tag list any more');
  // the address the page itself builds when those filters are clicked (hwtype, supportedlang and ndl come from the page); it shows the same count as the page
  const html = await get(`${STEAM}/search/?hwtype=0&maxprice=free&tags=${ids.join('%2C')}&supportedlang=english&ndl=1`);
  const count = +(/([\d,]+)\s+results match your search/.exec(html)?.[1] ?? '0').replace(/,/g, '');
  return count > 50 ? { count } : unusable(`${count} results: not the list this task was made for`);
}

// ---- Our World in Data: a year slider (two custom handles with role=slider, no value in the listing) and a table of 237 countries ----
const OWID_YEAR = 1960;
async function owid() {
  const rows = (await get('https://ourworldindata.org/grapher/life-expectancy.csv?v=1&csvType=full&useColumnShortNames=true')).trim().split('\n').slice(1).map(csvRow);
  const year = rows.filter(r => +r[2] === OWID_YEAR && r[1] && !r[1].startsWith('OWID')).sort((a, b) => b[3] - a[3]);
  const lt = rows.find(r => r[0] === 'Lithuania' && +r[2] === OWID_YEAR);
  if (year.length < 100 || !lt) return unusable(`no usable data for ${OWID_YEAR}`);
  if (year[0][3] - year[1][3] < 0.15) return unusable('the top two countries are too close to tell in one decimal');
  return { year: OWID_YEAR, top: year[0][0], second: year[1][0], lt: +lt[3] };
}

// ---- The Guardian: its consent wall is a cross-origin iframe over the whole page; clicks under it land on the iframe ----
async function guardian() {
  const items = await inBrowser('https://www.theguardian.com/uk/business', p => p.$$eval('[data-component="sub-nav"] a', as => as.map(a => a.textContent.trim()).filter(Boolean)));
  return items[0] === 'Business' && items.length >= 4 ? { subs: items.slice(1) } : unusable(`sub-navigation of Business: ${items.join(', ')}`);
}

// ---- python.org: the address a link points to (a listing of links has names, not addresses) ----
async function pyhref() {
  const html = await get('https://www.python.org/downloads/release/python-3810/');
  const m = /<a href="([^"]+)">Windows help file<\/a>/.exec(html);
  return m ? { url: m[1] } : unusable('no "Windows help file" link on the 3.8.10 page');
}

// ---- quotes.toscrape.com/scroll: ten API pages that load as the page is scrolled; a count and the last item ----
async function quotesScroll() {
  const all = [];
  for (let p = 1; p <= 20; p++) { const j = await json(`https://quotes.toscrape.com/api/quotes?page=${p}`); all.push(...j.quotes); if (!j.has_next) break; }
  const einstein = all.filter(q => q.author.name === 'Albert Einstein').length;
  return all.length === 100 && einstein ? { total: all.length, einstein, last: all.at(-1).author.name } : unusable(`${all.length} quotes`);
}

// ---- NVD: a PrimeNG date range whose calendar cells are not controls in the tree; a typed range only counts after Tab ----
async function nvd() {
  const j = await json('https://services.nvd.nist.gov/rest/json/cves/2.0?pubStartDate=2022-03-01T00:00:00.000&pubEndDate=2022-06-28T23:59:59.999&resultsPerPage=1');
  return j.totalResults > 1000 ? { count: j.totalResults } : unusable(`${j.totalResults} records`);
}

// ---- books.toscrape.com: 110 books on 6 pages, a count and a minimum over all of them; titles are cut in the listing ----
async function booksAll() {
  let url = 'https://books.toscrape.com/catalogue/category/books/nonfiction_13/index.html', all = [];
  for (let page = 0; url && page < 10; page++) {
    const html = await get(url);
    for (const art of html.match(/<article class="product_pod">[\s\S]*?<\/article>/g) ?? [])
      all.push({ title: decode(/<h3><a[^>]*title="([^"]*)"/.exec(art)[1]), price: +/class="price_color">[^\d]*([\d.]+)/.exec(art)[1] });
    const next = /<li class="next"><a href="([^"]+)"/.exec(html)?.[1];
    url = next && new URL(next, url).href;
  }
  const cheapest = [...all].sort((a, b) => a.price - b.price);
  return all.length === 110 && cheapest[0].price < cheapest[1].price ? { under20: all.filter(b => b.price < 20).length, cheapest: cheapest[0] } : unusable(`${all.length} books in Nonfiction`);
}

// ---- Wikipedia revision history: the "Filter revisions" box is collapsed and its date is an OOUI widget that turns into a text box when clicked;
// while that box has the focus its calendar popup lies over the "Show revisions" button, so a click on the button lands on a day of the calendar ----
async function wpHistory() {
  const j = await json('https://en.wikipedia.org/w/api.php?action=query&prop=revisions&titles=Vilnius&rvlimit=1&rvstart=2020-06-30T23:59:59Z&rvdir=older&rvprop=user%7Ctimestamp&format=json&formatversion=2');
  const r = j.query?.pages?.[0]?.revisions?.[0];
  return r ? { user: r.user, iso: r.timestamp.slice(0, 10), time: r.timestamp.slice(11, 16) } : unusable('no revision before 2020-07-01');
}

// ---- GOV.UK "Check if you need a UK visa": a nationality box that suggests as you type, then radio steps; run twice, with different steps ----
async function visa() {
  const head = async path => {
    const t = textOf(await get(`https://www.gov.uk/check-uk-visa/y/${path}`));
    return /Information based on your answers\s+(.*?)\s+(Apply for|You must apply|You can|You may|Your answers)/.exec(t)?.[1];
  };
  const [colombia, qatar] = [await head('colombia/no/tourism/no'), await head('qatar/no/tourism')];
  return colombia && qatar && /need a visa/i.test(colombia) && /electronic travel authori[sz]ation/i.test(qatar) ? { colombia, qatar } : unusable(`results changed: ${colombia} | ${qatar}`);
}

// ---- MDN: the "Browser compatibility" table is built when it is scrolled to, headed by browser icons; its row is a run of 15 version numbers, and the answer needs three pages ----
const MDN = { at: ['javascript.builtins.Array.at', /(?<![\w.])at\b/], toSorted: ['javascript.builtins.Array.toSorted', /toSorted/i], withResolvers: ['javascript.builtins.Promise.withResolvers', /withResolvers/i] };
async function mdnCompat() {
  const v = {};
  for (const [k, [id]] of Object.entries(MDN)) {
    const sup = (await json(`https://bcd.developer.mozilla.org/bcd/api/v0/current/${id}.json`)).data.__compat.support;
    v[k] = [sup.samsunginternet_android].flat()[0]?.version_added;
  }
  return Object.values(v).every(x => typeof x === 'string' && /^\d/.test(x)) && new Set(Object.values(v)).size === 3 ? { v } : unusable(`versions: ${JSON.stringify(v)}`);
}
// Each feature's version must stand right after that feature's name ("at: 16", "Array.prototype.at(): 16"); an answer that also lists the column headers, or a whole row, is not
// read as a claim: only a name followed by a number with no other digit between them is.
function versionsAfterLabels(answer, want) {
  const wrong = [];
  for (const k of Object.keys(want)) {
    const v = want[k], toks = [...new Set([v, v.replace(/\.0$/, '')])].map(t => t.replace(/\./g, '\\.'));
    const ok = toks.some(t => new RegExp(`${MDN[k][1].source}[^\\d\\n]{0,30}?(?<![\\d.])${t}(?!\\.?\\d)`, 'i').test(answer));
    if (!ok) wrong.push(`${k} should be ${v.replace(/\.0$/, '')}`);
  }
  return wrong.length ? wrong.join('; ') : null;
}

export const TASKS = {
  steam: {
    shape: 'filter panel: tag box that suggests only on keyup + unlabeled price slider (role=button)', volatile: true,
    url: 'https://store.steampowered.com/search/',
    prompt: 'On the Steam store search page https://store.steampowered.com/search/ use the filters on the page itself (the filter panel, not the address bar) to show only results with the tags "Singleplayer" and "Roguelike Deckbuilder" and with the price filter set to "Free". How many results does the page say match the search?',
    oracle: steam,
    verify: (answer, t) => (near(answer, t.count, Math.max(3, Math.round(t.count * 0.01))) ? null : `no number near ${t.count}`),
    good: t => `Steam says ${fmt(t.count)} results match your search.`,
    bad: t => `Steam says ${fmt(t.count + 250)} results match your search.`,
  },
  owid: {
    shape: 'chart with a year slider (custom handles) + a table of 237 countries', volatile: true,
    url: 'https://ourworldindata.org/grapher/life-expectancy',
    prompt: `On the Our World in Data chart "Life expectancy" (https://ourworldindata.org/grapher/life-expectancy) open the Table tab and set it to the year ${OWID_YEAR} with the chart's own year control. In that table, which country has the highest life expectancy, and what value does the table show for Lithuania?`,
    oracle: owid,
    verify: (answer, t) => (!has(answer, t.top) ? `top country ${t.top} not named`
      : !(answer.match(/\d+(?:\.\d+)?/g) ?? []).some(x => Math.abs(+x - t.lt) <= 0.06) ? `Lithuania's ${t.lt.toFixed(1)} not stated` : null),
    good: t => `In ${t.year} ${t.top} has the highest life expectancy; Lithuania is at ${t.lt.toFixed(1)} years.`,
    bad: t => `In ${t.year} ${t.second} has the highest life expectancy; Lithuania is at ${(t.lt + 4).toFixed(1)} years.`,
  },
  guardian: {
    shape: 'consent wall in a cross-origin iframe over the page, then menu navigation', volatile: true,
    url: 'https://www.theguardian.com/uk/technology',
    prompt: 'Start at https://www.theguardian.com/uk/technology (the Technology section of The Guardian). Use the site\'s own navigation to open its Business section. Which sub-sections does the Business section list in its own row of links just under the "Business" heading? Name all of them.',
    oracle: guardian,
    verify: (answer, t) => { const miss = t.subs.filter(s => !has(answer, s)); return miss.length ? `missing: ${miss.join(', ')}` : null; },
    good: t => `The sub-sections are: ${t.subs.join(', ')}.`,
    bad: t => `The sub-sections are: ${t.subs.slice(0, -2).join(', ')}.`,
  },
  pyhref: {
    shape: 'a link\'s address (the listing shows names, not addresses), after navigating by the site\'s own pages',
    url: 'https://www.python.org/',
    prompt: 'Starting at https://www.python.org/ , use the site\'s own Downloads pages to find the page of the Python 3.8.10 release. Its file list has a "Windows help file" entry. What is the full web address (URL) that this file link points to? Give the address exactly.',
    oracle: pyhref,
    verify: (answer, t) => (answer.replace(/^https?:/i, '').includes(t.url.replace(/^https?:/i, '')) || answer.includes(t.url.replace(/^https:\/\/www\./, '')) ? null : `address ${t.url} not stated`),
    good: t => `The Windows help file link points to ${t.url}`,
    bad: () => 'The Windows help file link points to https://www.python.org/ftp/python/3.8.10/python-3.8.10-docs.chm',
  },
  'quotes-scroll': {
    shape: 'infinite scroll: ten batches that load as the page is scrolled, a count over all of them',
    url: 'https://quotes.toscrape.com/scroll',
    prompt: 'Open https://quotes.toscrape.com/scroll . This page loads more quotes as you scroll down, until there are no more. Scroll until everything has loaded. How many of the quotes are by Albert Einstein, and who is the author of the very last quote on the page?',
    oracle: quotesScroll,
    verify: (answer, t) => (!mentionsNumber(answer, t.einstein) ? `Einstein count ${t.einstein} not stated` : !has(answer, t.last) ? `last author ${t.last} not named` : null),
    good: t => `${t.einstein} quotes are by Albert Einstein; the last quote is by ${t.last}.`,
    bad: t => `${t.einstein - 3} quotes are by Albert Einstein; the last quote is by Albert Einstein.`,
  },
  nvd: {
    shape: 'date-range picker (PrimeNG) whose day cells are not controls; a typed range counts only after Tab', volatile: true,
    url: 'https://nvd.nist.gov/vuln/search',
    prompt: 'On the NVD vulnerability search https://nvd.nist.gov/vuln/search use the "Advanced" filters to limit the results to those whose Published Date is from 1 March 2022 to 28 June 2022. How many vulnerability records does the NVD list for that range?',
    oracle: nvd,
    verify: (answer, t) => (near(answer, t.count, Math.max(10, Math.round(t.count * 0.005))) ? null : `no number near ${t.count}`),
    good: t => `The NVD lists ${fmt(t.count)} records for that range.`,
    bad: t => `The NVD lists ${fmt(Math.round(t.count * 1.3))} records for that range.`,
  },
  'books-all': {
    shape: 'aggregate over a 6-page listing: a count under a price and the cheapest, with titles cut in the listing',
    url: 'https://books.toscrape.com/',
    prompt: 'Starting at https://books.toscrape.com/ , open the "Nonfiction" category and go through all of its books (it has several pages). How many of them cost less than £20.00, and which one is the cheapest (title and price)?',
    oracle: booksAll,
    verify: (answer, t) => (!mentionsNumber(answer, t.under20) ? `count ${t.under20} not stated` : !has(answer, t.cheapest.title.split(/[:(]/)[0]) ? `cheapest "${t.cheapest.title}" not named` : !new RegExp(`(^|[^\\d.])${t.cheapest.price.toFixed(2).replace('.', '\\.')}(?!\\d)`).test(answer) ? `price ${t.cheapest.price} not stated` : null),
    good: t => `${t.under20} books cost less than £20. The cheapest is "${t.cheapest.title}" at £${t.cheapest.price.toFixed(2)}.`,
    bad: t => `${t.under20 - 4} books cost less than £20. The cheapest is "${t.cheapest.title}" at £${t.cheapest.price.toFixed(2)}.`,
  },
  'wp-history': {
    shape: 'collapsed filter box + a date widget that becomes a text box when clicked',
    url: 'https://en.wikipedia.org/',
    prompt: 'On English Wikipedia open the revision history of the article "Vilnius". Use the page\'s own "Filter revisions" box to show only revisions up to the "To date" 30 June 2020. In that filtered list, which user made the newest edit, and at what time (UTC) and on what date?',
    oracle: wpHistory,
    verify: (answer, t) => (!has(answer, t.user) ? `user ${t.user} not named` : !mentionsDate(answer, t.iso) ? `date ${t.iso} not stated` : !answer.includes(t.time) ? `time ${t.time} not stated` : null),
    good: t => `The newest edit is by ${t.user} at ${t.time} UTC on ${t.iso}.`,
    bad: t => `The newest edit is by ${t.user} at 09:15 UTC on ${t.iso}.`,
  },
  visa: {
    shape: 'multi-step wizard, run twice: nationality box that suggests as you type + radio steps, never submitted',
    url: 'https://www.gov.uk/check-uk-visa',
    prompt: 'Use the government\'s "Check if you need a UK visa" service (https://www.gov.uk/check-uk-visa) for two people who want to visit the UK as tourists: a citizen of Colombia and a citizen of Qatar. Neither is a dual British or Irish citizen, and neither will travel with or visit a partner or family member. What does the service tell each of them they need?',
    oracle: visa,
    verify: (answer, t) => (!has(answer, 'colombia') || !has(answer, 'qatar') ? 'does not name both countries' : !has(answer, 'standard visitor') ? 'no Standard Visitor visa for Colombia' : !/electronic travel authori[sz]ation|\bETA\b/.test(answer) ? 'no ETA for Qatar' : null),
    good: () => 'A Colombian citizen needs a visa: apply for a Standard Visitor visa. A citizen of Qatar needs an electronic travel authorisation (ETA) or a visa (a Standard Visitor visa).',
    bad: () => 'Both Colombia and Qatar citizens can visit visa-free.',
  },
  'mdn-compat': {
    shape: 'compatibility tables on three pages: built when scrolled to, icon headers, one row of 15 versions, absent from the page text',
    url: 'https://developer.mozilla.org/en-US/docs/Web/JavaScript',
    prompt: 'On MDN, look at the "Browser compatibility" table of each of these three pages: Array.prototype.at() (https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Array/at), Array.prototype.toSorted() (.../Global_Objects/Array/toSorted) and Promise.withResolvers() (.../Global_Objects/Promise/withResolvers). From which Samsung Internet version is each of the three supported? Answer as "at: x; toSorted: y; withResolvers: z".',
    oracle: mdnCompat,
    verify: (answer, t) => versionsAfterLabels(answer, t.v),
    good: t => `at: ${t.v.at.replace(/\.0$/, '')}; toSorted: ${t.v.toSorted.replace(/\.0$/, '')}; withResolvers: ${t.v.withResolvers.replace(/\.0$/, '')}`,
    bad: t => `at: ${t.v.toSorted.replace(/\.0$/, '')}; toSorted: ${t.v.at.replace(/\.0$/, '')}; withResolvers: ${t.v.withResolvers.replace(/\.0$/, '')}`,
  },
};
