// Real-site tasks for the weak-model benchmark (bench/real/run.mjs).
// A task is what a user would ask (prompt, with its start URL), an oracle that knows the right answer (a fixed fact
// re-read from the site, or computed from the site's own data at the time of the run) and verify(), which checks the
// model's final answer against the truth. Nothing here posts data; the sites are public and need no login.
// Answers are matched loosely (case, accents and punctuation do not count; a date or a number may be written the usual ways).
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';

export async function get(url, tries = 3) {
  let err;
  for (let i = 0; i < tries; i++) {
    try {
      // Wikipedia and Wikimedia ask API and bot clients for an honest user agent; every other site gets a browser's.
      const ua = /(^|\.)(wikipedia|wikimedia)\.org$/.test(new URL(url).hostname) ? 'superficialcontrol-bench/0.1 (oracle for a browser-agent benchmark)' : UA;
      const res = await fetch(url, { headers: { 'user-agent': ua, 'accept-language': 'en' }, signal: AbortSignal.timeout(25000) });
      if (!res.ok) throw new Error(`${res.status} ${url}`);
      return await res.text();
    } catch (e) { err = e; await new Promise(r => setTimeout(r, 1500 * (i + 1))); }
  }
  throw err;
}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', ndash: '–', mdash: '—', euro: '€', pound: '£' };
export const decode = s => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e.toLowerCase()] ?? m);
const clean = s => decode(s.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
export const textOf = html => clean(html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' '));

// Letters and digits only, accents folded: "Managing Director (cybersecurity SaaS)" ~ "managing director - Cybersecurity SaaS".
export const norm = s => String(s).normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[’'`]/g, '').replace(/[^\p{L}\p{N}]+/gu, '');
export const has = (answer, phrase) => norm(answer).includes(norm(phrase));
const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];
export const mentionsNumber = (answer, n) => new RegExp(`(^|[^\\d.,])${n}(?![\\d])`).test(answer) || (n < WORDS.length && new RegExp(`\\b${WORDS[n]}\\b`, 'i').test(answer));
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const isoOf = (d, monthName, y) => `${y}-${String(MONTHS.findIndex(m => m.toLowerCase() === monthName.toLowerCase()) + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
export const mentionsDate = (answer, iso) => {
  const [y, m, d] = iso.split('-').map(Number), M = MONTHS[m - 1], mm = `(?:${M}|${M.slice(0, 3)}\\.?)`;
  return [`\\b0?${d}(?:st|nd|rd|th)?\\s+(?:of\\s+)?${mm}\\b`, `\\b${mm}\\s+0?${d}(?:st|nd|rd|th)?\\b`, `\\b${y}-0?${m}-0?${d}\\b`,
    `\\b0?${d}[/.]0?${m}[/.]${y}\\b`, `\\b0?${m}/0?${d}/${y}\\b`].some(p => new RegExp(p, 'i').test(answer));
};
// Which of these phrases does the answer name first? (The first result, the winner: the order of mention decides.)
const firstNamed = (answer, phrases) => {
  const a = norm(answer);
  const at = phrases.map(p => a.indexOf(norm(p))).map(i => (i < 0 ? Infinity : i));
  const best = Math.min(...at);
  return best === Infinity ? -1 : at.indexOf(best);
};
export const unusable = why => ({ unusable: why });

// ---- cvbankas.lt: Lithuanian job board, GET filters (min_salary, keyw, padalinys[] = work area) ----
async function cvbankas(query) {
  const html = await get(`https://www.cvbankas.lt/?${query}`);
  const titles = [...html.matchAll(/<h3 class="list_h3"[^>]*>([\s\S]*?)<\/h3>/g)].map(m => clean(m[1]));
  const stat = /Rodomi\s+([\d\s ]+)\s+skelbim/.exec(textOf(html))?.[1].replace(/\D/g, '');
  const count = stat ? +stat : titles.length;
  if (!titles.length || titles.length > 12 || count !== titles.length) return unusable(`${count} ads, ${titles.length} titles on the first page: not a short list any more`);
  return { count, titles };
}
const verifyAds = (answer, t) => {
  const missing = t.titles.filter(x => !has(answer, x));
  if (missing.length) return `missing ad(s): ${missing.join(' | ')}`;
  if (!mentionsNumber(answer, t.count)) return `does not say the count (${t.count})`;
  return null;
};

// ---- hn.algolia.com (Hacker News search): top story about sqlite over the past year, by popularity ----
async function algolia() {
  const since = Math.floor(Date.now() / 1000) - 365 * 86400;
  const year = JSON.parse(await get(`https://hn.algolia.com/api/v1/search?query=sqlite&tags=story&hitsPerPage=3&numericFilters=created_at_i%3E${since}`));
  const ever = JSON.parse(await get('https://hn.algolia.com/api/v1/search?query=sqlite&tags=story&hitsPerPage=1'));
  const titles = year.hits.map(h => h.title);
  if (titles.length < 3 || titles[0] === ever.hits[0].title) return unusable('past-year and all-time top coincide: the filter would not matter');
  return { titles, allTime: ever.hits[0].title };
}

// ---- calculator.net: amortized loan payment, a formula ----
const payment = (P, annualPct, months) => { const r = annualPct / 100 / 12; return +(P * r / (1 - (1 + r) ** -months)).toFixed(2); };
async function loan() {
  const want = payment(27500, 7.25, 54);
  const html = await get('https://www.calculator.net/loan-calculator.html?cloanamount=27500&cloanterm=4&cloantermmonth=6&cinterestrate=7.25&ccompound=monthly&cpayback=month&x=Calculate&type=1');
  const site = /Payment Every Month\s*\$\s*([\d,]+\.\d\d)/.exec(textOf(html))?.[1];
  if (!site || Math.abs(+site.replace(/,/g, '') - want) > 0.011) return unusable(`the site says ${site}, the formula ${want}`);
  return { payment: want };
}

// ---- python.org: find a release by its date on the Downloads page, then a file size on the release page ----
async function pyrelease() {
  const list = await get('https://www.python.org/downloads/');
  const hit = /<a href="(\/downloads\/release\/[^"]+)">Python ([\d.]+)<\/a><\/span>\s*<span class="release-date">Dec\. 7, 2020</.exec(list);
  if (!hit) return unusable('no release dated Dec. 7, 2020 in the downloads list');
  const row = /Windows installer \(64-bit\)[\s\S]*?<\/tr>/.exec(await get(new URL(hit[1], 'https://www.python.org').href))?.[0];
  const size = row && /(\d+(?:\.\d+)?\s*MB)/.exec(textOf(row))?.[1];
  return size ? { version: hit[2], size } : unusable('no "Windows installer (64-bit)" row with a size');
}

// ---- Companies House: BT GROUP PLC ----
async function chouse() {
  const text = textOf(await get('https://find-and-update.company-information.service.gov.uk/company/04190816'));
  const inc = /Incorporated on (\d{1,2}) (\w+) (\d{4})/.exec(text), sic = /\(SIC\)\s*(\d{5})/.exec(text)?.[1];
  return inc && sic && /BT GROUP PLC/.test(text) ? { number: '04190816', date: isoOf(inc[1], inc[2], inc[3]), sic } : unusable('company page changed shape');
}

// ---- gov.uk bank holidays: the official JSON behind the page ----
async function holidays() {
  const ev = JSON.parse(await get('https://www.gov.uk/bank-holidays.json')).scotland.events.filter(e => e.date.startsWith('2027')).map(e => e.date).sort();
  return ev.length ? { count: ev.length, last: ev.at(-1) } : unusable('no 2027 data for Scotland');
}

// ---- Hacker News: the archived front page of 2015-01-01, page 2 (ranks 31-60) ----
async function hnfront() {
  const html = await get('https://news.ycombinator.com/front?day=2015-01-01&p=2');
  for (const chunk of html.split('<tr class="athing').slice(1)) {
    if (/class="rank">37\./.test(chunk)) {
      const title = /class="titleline"><a[^>]*>([^<]*)<\/a>/.exec(chunk)?.[1], user = /href="user\?id=([^"]+)"/.exec(chunk)?.[1];
      if (title && user) return { title: decode(title), user };
    }
  }
  return unusable('rank 37 not found on page 2');
}

// ---- books.toscrape.com: Mystery category, 32 books on 2 pages ----
async function books() {
  let url = 'https://books.toscrape.com/catalogue/category/books/mystery_3/index.html', all = [];
  for (let page = 0; url && page < 5; page++) {
    const html = await get(url);
    for (const art of html.match(/<article class="product_pod">[\s\S]*?<\/article>/g) ?? [])
      all.push({ title: decode(/<h3><a[^>]*title="([^"]*)"/.exec(art)[1]), price: +/class="price_color">[^\d]*([\d.]+)/.exec(art)[1] });
    const next = /<li class="next"><a href="([^"]+)"/.exec(html)?.[1];
    url = next && new URL(next, url).href;
  }
  all.sort((a, b) => b.price - a.price);
  return all.length === 32 ? { top: all.slice(0, 3) } : unusable(`${all.length} books in Mystery, expected 32`);
}

// ---- Wikipedia: infobox of Apollo 17 ----
async function apollo() {
  const text = textOf(await get('https://en.wikipedia.org/wiki/Apollo_17'));
  return /Distance driven\s+35\.7 km/.test(text) && /Sample mass\s+115 kg/.test(text) ? { distance: '35.7 km', sample: '115 kg' } : unusable('infobox values changed');
}

const coreTitle = t => t.replace(/\s*\(.*$/, '');
export const TASKS = {
  'cvb-it': {
    shape: 'filter form: custom multiselect + consent modal + Lithuanian UI', volatile: true,
    url: 'https://www.cvbankas.lt/',
    prompt: 'Use the job board https://www.cvbankas.lt/ (its interface is in Lithuanian). With the site\'s own search filters, show only IT jobs (work area "Darbo sritis" = "Informacinės technologijos") that pay at least 5000 € (salary filter "Atlyginimas „į rankas“", "Nuo"). How many job ads does the site show with those filters applied, and what is the title of each?',
    oracle: () => cvbankas('padalinys%5B%5D=76&min_salary=5000'),
    verify: verifyAds,
    good: t => `The site shows ${t.count} ads: ${t.titles.join('; ')}.`,
    bad: t => `The site shows ${t.count + 40} ads, for example ${t.titles.slice(0, 1).join('; ')}.`,
  },
  'cvb-kw': {
    shape: 'filter form: keyword + unlabeled salary box + consent modal', volatile: true,
    url: 'https://www.cvbankas.lt/',
    prompt: 'Use the job board https://www.cvbankas.lt/ (its interface is in Lithuanian). With the site\'s own search form, search for the keyword "python" with a minimum salary ("Atlyginimas „į rankas“", "Nuo") of 4000 €. How many job ads does the site show, and what is the title of each?',
    oracle: () => cvbankas('keyw=python&min_salary=4000'),
    verify: verifyAds,
    good: t => `${t.count} ads: ${t.titles.join('; ')}.`,
    bad: t => `${t.count} ads: ${t.titles.slice(1).join('; ')}.`,
  },
  algolia: {
    shape: 'SPA search with custom dropdown filters', volatile: true,
    url: 'https://hn.algolia.com/',
    prompt: 'On https://hn.algolia.com/ (Hacker News search), search for "sqlite" among Stories, sorted by Popularity, with the time range set to Past Year. What is the title of the first result?',
    oracle: algolia,
    verify: (answer, t) => {
      const first = firstNamed(answer, [...t.titles, t.allTime]);
      return first === 0 ? null : first < 0 ? `none of the expected titles named (want "${t.titles[0]}")` : `first title named is "${[...t.titles, t.allTime][first]}", want "${t.titles[0]}"`;
    },
    good: t => `The first result is "${t.titles[0]}".`,
    bad: t => `The first result is "${t.allTime}".`,
  },
  loan: {
    shape: 'form with unlabeled inputs, computed result (formula check)',
    url: 'https://www.calculator.net/loan-calculator.html',
    prompt: 'On https://www.calculator.net/loan-calculator.html use the Amortized Loan calculator for a loan of $27,500 over 4 years and 6 months at an interest rate of 7.25%, compounded monthly (APR) and paid back every month. What is the monthly payment, to the cent?',
    oracle: loan,
    verify: (answer, t) => ((answer.match(/\d[\d,]*\.\d+|\d[\d,]*/g) ?? []).some(n => Math.abs(+n.replace(/,/g, '') - t.payment) <= 0.011) ? null : `no amount near ${t.payment}`),
    good: t => `The monthly payment is $${t.payment.toLocaleString('en-US', { minimumFractionDigits: 2 })}.`,
    bad: () => 'The monthly payment is $322.85 (the calculator\'s default 10 years).',
  },
  pyrelease: {
    shape: 'multi-step navigation: release list by date -> release page table',
    url: 'https://www.python.org/',
    prompt: 'Starting at https://www.python.org/, use the site\'s own Downloads pages to find the Python release that came out on 7 December 2020. Which version is it, and what file size does its release page list for the "Windows installer (64-bit)" download?',
    oracle: pyrelease,
    verify: (answer, t) => (!new RegExp(`(^|[^\\d.])${t.version.replace(/\./g, '\\.')}(?![\\d])`).test(answer) ? `version ${t.version} not stated`
      : !new RegExp(`(^|[^\\d.])${t.size.replace(/\s*MB/, '').replace('.', '\\.')}\\s*MB`, 'i').test(answer) ? `size ${t.size} not stated` : null),
    good: t => `Python ${t.version}; its Windows installer (64-bit) is ${t.size}.`,
    bad: t => `Python 3.9.0; its Windows installer (64-bit) is ${t.size}.`,
  },
  chouse: {
    shape: 'search -> results -> details page, cookie banner',
    url: 'https://find-and-update.company-information.service.gov.uk/',
    prompt: 'Using the UK Companies House register at https://find-and-update.company-information.service.gov.uk/ , find the company BT GROUP PLC with the register\'s own search. What are its company number, its incorporation date and its SIC code (nature of business)?',
    oracle: chouse,
    verify: (answer, t) => !new RegExp(`(^|\\D)0?${+t.number}(?!\\d)`).test(answer) ? `company number ${t.number} not stated`
      : !mentionsDate(answer, t.date) ? `incorporation date ${t.date} not stated` : !new RegExp(`(^|\\D)${t.sic}(?!\\d)`).test(answer) ? `SIC ${t.sic} not stated` : null,
    good: t => `BT GROUP PLC: company number ${t.number}, incorporated on 30 March 2001, SIC code ${t.sic}.`,
    bad: () => 'BT GROUP PLC: company number 04278695, incorporated on 30 August 2001, SIC code 64209.',
  },
  holidays: {
    shape: 'cookie banner + tabs + long tables', volatile: true,
    url: 'https://www.gov.uk/bank-holidays',
    prompt: 'Using https://www.gov.uk/bank-holidays : how many bank holidays does Scotland have in 2027, and what is the date of the last one that year?',
    oracle: holidays,
    verify: (answer, t) => (!mentionsNumber(answer, t.count) ? `count ${t.count} not stated` : !mentionsDate(answer, t.last) ? `last date ${t.last} not stated` : null),
    good: t => `Scotland has ${t.count} bank holidays in 2027; the last is on 28 December 2027 (Boxing Day substitute).`,
    bad: t => `Scotland has ${t.count - 1} bank holidays in 2027; the last is on 27 December.`,
  },
  hnfront: {
    shape: 'paginated list (second page behind "More")',
    url: 'https://news.ycombinator.com/front?day=2015-01-01',
    prompt: 'On Hacker News, open the front page archive for 1 January 2015 (https://news.ycombinator.com/front?day=2015-01-01). Which story is ranked #37 on that list? Give its title and the username that submitted it.',
    oracle: hnfront,
    verify: (answer, t) => (!has(answer, t.title) ? `title "${t.title}" not stated` : !new RegExp(`(^|[^\\w-])${t.user.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\w-])`, 'i').test(answer) ? `submitter ${t.user} not stated` : null),
    good: t => `#37 is "${t.title}", submitted by ${t.user}.`,
    bad: () => '#37 is "Roundabouts: The widening gyre (2013)", submitted by someone.',
  },
  books: {
    shape: 'paginated category listing, aggregate over both pages',
    url: 'https://books.toscrape.com/',
    prompt: 'Starting at https://books.toscrape.com/ , look at the "Mystery" category. Which three books are the most expensive? Give each title and its price, most expensive first.',
    oracle: books,
    verify: (answer, t) => {
      const miss = t.top.filter(b => !has(answer, coreTitle(b.title)) || !new RegExp(`(^|[^\\d.])${b.price.toFixed(2).replace('.', '\\.')}(?!\\d)`).test(answer));
      return miss.length ? `missing title or price for: ${miss.map(b => `${coreTitle(b.title)} £${b.price}`).join(' | ')}` : null;
    },
    good: t => t.top.map((b, i) => `${i + 1}. ${b.title} - £${b.price.toFixed(2)}`).join('\n'),
    bad: t => t.top.slice(0, 1).map(b => `1. ${b.title} - £${b.price.toFixed(2)}`).join('\n'),
  },
  apollo: {
    shape: 'long page (30k+ chars of text), infobox values',
    url: 'https://en.wikipedia.org/',
    prompt: 'Starting at https://en.wikipedia.org/ , find the article about the Apollo 17 mission. From its infobox: how far did the lunar rover drive ("Distance driven") and what is the "Sample mass"?',
    oracle: apollo,
    verify: (answer, t) => (!/35\.7\s*km/i.test(answer) ? `distance ${t.distance} not stated` : !/(^|[^\d.])115\s*kg/i.test(answer) ? `sample mass ${t.sample} not stated` : null),
    good: t => `The rover drove ${t.distance}; the sample mass was ${t.sample}.`,
    bad: () => 'The rover drove 27.9 km; the sample mass was 110 kg.',
  },
};
