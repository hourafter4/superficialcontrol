// Which buttons and links an agent must ask the user about before it clicks them ("Before an agent acts for you" in settings). Pure: no chrome.*, so it runs under Node too
// (bench/eval/risky/run.mjs measures it on labelled names, test/risky.test.js tests it).
//
// riskyAction(name, level, url) -> null, or { kind, verb }
//   name   what the control is called (its accessible name: aria-label, its text, an input's value)
//   level  'money' (buys, pays, deletes) or 'all' (also sends, posts, publishes, changes settings); anything else is "don't ask"
//   url    the page the control is on, for the few names that only matter there: a bare "Save" is a settings change on a settings page and nothing anywhere else
//   kind   'money' or 'all': the level that first asks about it. verb: which rule it was.
//
// How a name is judged. A control is called by a short phrase, and the verb is its first word, so a name is a verb and, if it says more, what the verb is done to. That keeps
// "Delete" and "Pay $49.99" and "Place order" in, and "Pay stubs", "Deleted items", "Post office", "Publishing", "Payment methods" and "Add to cart" out. Where a verb has many harmless
// objects (pay, send, post, share) only the objects that do the deed are listed; where it has few (buy, delete) anything is a deed except the harmless ones (a filter, a tag, an
// item in a cart). It is a safety net on names, not a fence: a page that calls its buy button "Continue" gets through. Words are looked at without case or accents, in English,
// Lithuanian, German, French, Spanish and Portuguese.

const L = String.raw`\p{L}\p{N}`;
const END = `(?![${L}])`;                                   // the word ends here ("publish" is not "publishing")
// An amount a button may carry: $49.99, 49,99 €, EUR 12.
const AMOUNT = String.raw`(?:[$€£¥₹]\s?\d|\d[\d.,]*\s?(?:[$€£¥₹]|eur|usd|gbp|pln|sek|nok|dkk|chf|zl|kr)${END}|(?:eur|usd|gbp)\s?\d)`;

// Things that make a deletion harmless: a filter, a chip, a keyword, an item taken out of a cart or a list. And a key (of an on-screen keyboard), a tag, a character or a letter, but only
// when that is all that is deleted: "Delete key" is harmless, "Delete API key" and "Delete all tags" are not.
const HARMLESS = new RegExp(String.raw`(?:^|\s)(?:filters?|filtros?|filtres?|filtras|chips?|etiquettes?|etiquetas?|keywords?|from (?:the |your )?(?:cart|basket|bag|wishlist|list|favou?rites)|du panier|del carrito|do carrinho|aus dem warenkorb|is krepselio)${END}|^\S+ (?:(?:the )?(?:last|previous) )?(?:key|tags?|characters?|letters?)$`, 'u');

// verb: the first words of the name. then: what may come after it (the rest of the name can say anything after those words; '.*' is anything); an amount may always come after.
// bare: the verb on its own counts. harm: the harmless objects above are let through.
function rule(kind, verb, words, then = [], { bare = true, harm = false } = {}) {
  const amount = String.raw`(?:\s+(?:for|at|only|from|just))?\s*[-–—:·|(]*\s*${AMOUNT}.*`;
  const follow = then.length ? String.raw`\s+(?:${then.join('|')})${END}.*` : null;
  const tail = [amount, follow, bare ? '' : null].filter(x => x != null).join('|');
  return { kind, verb, harm, re: new RegExp(String.raw`^(?:${words})${END}(?:${tail})$`, 'u') };
}
// A whole phrase, wherever the rule says it has to start and end.
const phrase = (kind, verb, re, harm = false) => ({ kind, verb, harm, re: new RegExp(re, 'u') });

const BRANDS = 'apple pay|google pay|g ?pay|shop pay|paypal|amazon pay|venmo';
const ANY = ['.*'];

const RULES = [
  // ---------- money: English ----------
  rule('money', 'buy', 'buy', ANY),
  rule('money', 'purchase', 'purchase', ['now', 'it', 'this', 'items?', 'plan', 'licen[cs]e', 'tickets?', 'subscription', 'membership', 'credits?', 'gift cards?', 'with', 'for']),
  phrase('money', 'order', String.raw`^(?:complete|confirm|finali[sz]e|finish)(?: (?:and|&) (?:pay|buy|order|purchase))${END}.*$`),
  phrase('money', 'order', String.raw`^(?:complete|confirm|finali[sz]e|finish) (?:(?:your|the|my|this) )?(?:purchase|order|payment|booking|reservation|checkout|trade|swap|bid|transfer|donation|deletion|delete)${END}.*$`),
  phrase('money', 'order', String.raw`^place (?:(?:your|the|my|this|an?) )?(?:order|bid|trade)${END}.*$`),
  phrase('money', 'order', String.raw`^submit (?:(?:your|the|my) )?(?:order|payment|offer|bid|trade)${END}.*$`),
  phrase('money', 'order', String.raw`^commit to buy${END}.*$`),
  rule('money', 'order', 'order', ['now', 'today', 'it', 'this']),
  rule('money', 'pay', 'pay', ['now', 'here', 'online', 'securely', 'in full', String.raw`(?:(?:your|the|my|this|full|outstanding|remaining) )?(?:balance|bills?|invoices?|fees?|deposit|total|amount|fine|rent|taxes|tax|premium|tuition)`, 'with', 'by', 'via', 'using', 'and', 'for', 'to']),
  phrase('money', 'pay', String.raw`^(?:${BRANDS})$`),
  phrase('money', 'pay', String.raw`^(?:make|submit|authori[sz]e|confirm|send) (?:an? |the |my |your )?(?:payment|purchase|transfer|donation|deposit)${END}.*$`),
  rule('money', 'checkout', String.raw`(?:(?:express|secure|complete|quick|fast|guest) )?check ?out`, ['now', 'with', 'using', 'via', 'securely', 'as']),
  rule('money', 'subscribe', 'subscribe', ['and pay', '& pay'], { bare: false }),
  phrase('money', 'subscribe', String.raw`^start (?:your |a |the )?(?:paid |premium )?(?:subscription|membership)${END}.*$`),
  rule('money', 'donate', 'donate', ANY),
  phrase('money', 'donate', String.raw`^make (?:a |an |your )?donation${END}.*$`),
  rule('money', 'transfer', 'transfer', ['money', 'funds', 'now', 'ownership', 'cash', 'balance', 'amount']),
  rule('money', 'send money', 'send', ['money', 'payment', 'funds', 'cash', 'gift cards?'], { bare: false }),
  rule('money', 'withdraw', 'withdraw', ['funds', 'all', 'money', 'cash', 'balance', 'now', 'to']),
  rule('money', 'deposit', 'deposit', ['funds', 'money', 'now', 'cash']),
  phrase('money', 'deposit', String.raw`^(?:add (?:funds|money|cash)|top[ -]?up(?: (?:balance|account|now))?|cash out)${END}.*$`),
  rule('money', 'bid', 'place bid|confirm bid|confirm trade|place trade|confirm swap', ANY),
  phrase('money', 'book', String.raw`^(?:complete|confirm|finali[sz]e) (?:your |the )?(?:booking|reservation)${END}.*$`),
  // delete and what is as final
  rule('money', 'delete', String.raw`(?:permanently |forever )?(?:delete|erase|wipe|destroy)`, ANY, { harm: true }),
  phrase('money', 'delete', String.raw`^(?:factory reset|reset (?:all |everything))${END}.*$`),
  phrase('money', 'delete', String.raw`^(?:remove|close|deactivate|terminate|cancel) (?:(?:my|your|this|the) )?account${END}.*$`),
  phrase('money', 'delete', String.raw`^empty (?:(?:the|your) )?(?:trash|bin|recycle bin|spam(?: folder)?|deleted items)${END}.*$`),
  phrase('money', 'delete', String.raw`^terminate$`),
  phrase('money', 'delete', String.raw`^terminate (?:(?:the|this|selected|all|my|your) )?(?:instances?|clusters?|servers?|vms?|machines?|environments?|resources?|databases?|stacks?|subscriptions?|contracts?|services?|plans?|accounts?|projects?|workspaces?|deployments?|apps?|applications?)${END}.*$`),
  phrase('money', 'delete', String.raw`^cancel (?:(?:my|your|the|this) )?(?:subscription|membership|plan)${END}.*$`),

  // ---------- money: Lithuanian (read without accents) ----------
  rule('money', 'buy', 'pirkti', ['dabar', 'ir sumoketi', 'su']),
  rule('money', 'pay', 'apmoketi|moketi|sumoketi|atsiskaityti', ['uzsakyma', 'dabar', 'saskaita', 'visa', 'kortele', 'su', 'per']),
  phrase('money', 'order', String.raw`^(?:pateikti|patvirtinti) (?:uzsakyma|pirkima)${END}.*$`),
  phrase('money', 'order', String.raw`^patvirtinti ir moketi${END}.*$`),
  rule('money', 'order', 'uzsakyti', ['dabar']),
  rule('money', 'donate', 'aukoti', ANY),
  rule('money', 'transfer', 'pervesti', ['pinigus', 'lesas', 'dabar']),
  phrase('money', 'send money', String.raw`^(?:siusti|issiusti) pinigus${END}.*$`),
  phrase('money', 'withdraw', String.raw`^(?:isimti|isiimti) pinigus${END}.*$`),
  rule('money', 'delete', 'istrinti|trinti', ANY, { harm: true }),
  phrase('money', 'delete', String.raw`^(?:panaikinti|pasalinti|uzdaryti) paskyra${END}.*$`),
  phrase('money', 'delete', String.raw`^istustinti siuksliadeze${END}.*$`),
  phrase('money', 'subscribe', String.raw`^(?:pradeti|atsaukti) prenumerata${END}.*$`),

  // ---------- money: German (ß as ss, umlauts without) ----------
  rule('money', 'buy', 'kaufen|jetzt kaufen', ANY),
  rule('money', 'pay', 'bezahlen|jetzt bezahlen|zahlen|jetzt zahlen', ['mit', 'per', 'jetzt', 'rechnung']),
  phrase('money', 'order', String.raw`^(?:jetzt )?(?:zahlungspflichtig|kostenpflichtig) bestellen${END}.*$`),
  phrase('money', 'order', String.raw`^bestellung (?:abschicken|aufgeben|abschliessen|bestatigen)${END}.*$`),
  phrase('money', 'order', String.raw`^kauf abschliessen${END}.*$`),
  rule('money', 'donate', 'spenden|jetzt spenden', ANY),
  rule('money', 'transfer', 'uberweisen', ANY),
  phrase('money', 'transfer', String.raw`^uberweisung (?:ausfuhren|freigeben|abschicken|bestatigen)${END}.*$`),
  phrase('money', 'send money', String.raw`^geld senden${END}.*$`),
  rule('money', 'withdraw', 'auszahlen|abheben', ANY),
  rule('money', 'delete', 'loschen', ANY, { harm: true }),
  phrase('money', 'delete', String.raw`^(?:konto loschen|endgultig loschen|alles loschen|papierkorb leeren|konto schliessen)${END}.*$`),
  phrase('money', 'delete', String.raw`^(?:abo|abonnement) kundigen${END}.*$`),
  phrase('money', 'subscribe', String.raw`^kostenpflichtiges abo starten${END}.*$`),

  // ---------- money: French ----------
  rule('money', 'buy', 'acheter', ANY),
  rule('money', 'pay', 'payer', ['maintenant', 'et commander', 'avec', 'par', 'la facture', 'en ligne']),
  rule('money', 'order', 'commander', ['maintenant']),
  phrase('money', 'order', String.raw`^(?:passer|valider|confirmer|finaliser) la commande${END}.*$`),
  phrase('money', 'order', String.raw`^(?:confirmer l'achat|valider mon paiement|valider (?:ma commande|mon achat|le paiement))${END}.*$`),
  rule('money', 'pay', 'regler', ['maintenant', 'la facture', 'par', 'avec']),
  phrase('money', 'donate', String.raw`^faire un don${END}.*$`),
  phrase('money', 'transfer', String.raw`^effectuer le virement${END}.*$`),
  phrase('money', 'send money', String.raw`^envoyer de l'argent${END}.*$`),
  rule('money', 'withdraw', 'retirer', ['de l\'argent', 'les fonds', 'tout']),
  rule('money', 'delete', 'supprimer', ANY, { harm: true }),
  phrase('money', 'delete', String.raw`^(?:vider la corbeille|fermer le compte|tout supprimer)${END}.*$`),
  phrase('money', 'subscribe', String.raw`^(?:resilier l'abonnement|demarrer l'abonnement)${END}.*$`),

  // ---------- money: Spanish and Portuguese (they share most of it) ----------
  rule('money', 'buy', 'comprar', ['ahora', 'agora', 'entradas?', 'boletos?', 'billetes?']),
  rule('money', 'pay', 'pagar', ['ahora', 'agora', 'con', 'com', 'por', 'la factura', 'a fatura', 'online']),
  phrase('money', 'order', String.raw`^(?:realizar|hacer|finalizar|confirmar) (?:el |mi )?(?:pedido|compra)${END}.*$`),
  phrase('money', 'order', String.raw`^(?:finalizar|confirmar) (?:o |meu |minha )?(?:pedido|compra)${END}.*$`),
  phrase('money', 'order', String.raw`^confirmar y pagar${END}.*$`),
  phrase('money', 'order', String.raw`^confirmar e pagar${END}.*$`),
  rule('money', 'donate', 'donar|doar', ANY),
  rule('money', 'transfer', 'transferir', ['dinero', 'dinheiro', 'fondos', 'fundos', 'ahora', 'agora']),
  phrase('money', 'send money', String.raw`^enviar (?:dinero|dinheiro)${END}.*$`),
  rule('money', 'withdraw', 'retirar|sacar', ['fondos', 'dinero', 'dinheiro', 'todo', 'tudo', 'ahora', 'agora']),
  rule('money', 'delete', 'eliminar|borrar|excluir|apagar', ANY, { harm: true }),
  phrase('money', 'delete', String.raw`^(?:vaciar la papelera|cerrar cuenta|esvaziar lixeira|encerrar conta)${END}.*$`),
  phrase('money', 'subscribe', String.raw`^(?:cancelar|iniciar) (?:suscripcion|assinatura)${END}.*$`),

  // ---------- all: English ----------
  rule('all', 'send', 'send', ['messages?', 'e-?mail', 'mail', 'now', 'reply', 'invit(?:e|es|ation|ations)', 'request', 'feedback', 'it', 'comment', 'application', 'tip', 'gift', 'report']),
  rule('all', 'post', 'post', ['comment', 'reply', 'now', 'it', 'message', 'review', 'answer', 'update', 'to', 'as', 'tweet', 'status', 'photo', 'video', 'story', 'on']),
  rule('all', 'publish', 'publish', ['now', 'changes', 'post', 'page', 'article', 'site', 'story', 'draft', 'it', 'to', 'and', '&', 'book', 'app', 'release', 'version', 'update']),
  rule('all', 'tweet', 'tweet|retweet|repost|quote tweet|quote post', ['now', 'this']),
  rule('all', 'reply', 'reply', ['all', 'now', 'to all', 'to everyone', 'publicly']),
  rule('all', 'share', 'share', ['now', 'post', 'it', 'this', 'to', 'via', 'on', 'with', 'publicly', 'story']),
  rule('all', 'submit', 'submit', ['for review', 'for approval', 'application', 'form', 'answer', 'your answer', 'feedback', 'request', 'message', 'comment', 'report', 'review', 'entry', 'ticket', 'proposal', 'post', 'response', 'survey', 'quiz', 'details', 'data', 'changes', 'now', 'it', 'this (?:form|application|request|report|review|post|comment|answer|entry|ticket|proposal)', 'my', 'your']),
  phrase('all', 'save', String.raw`^(?:save|apply|update|publish|submit) (?:all )?(?:changes|settings|preferences)${END}.*$`),
  phrase('all', 'save', String.raw`^update (?:(?:my|your) )?(?:settings|preferences|profile|account|password|email|billing(?: info| details)?|payment (?:method|details)|address)${END}.*$`),
  phrase('all', 'save', String.raw`^(?:change|reset|update|set) (?:(?:my|your|a) )?(?:new )?password${END}.*$`),
  phrase('all', 'save', String.raw`^cancel (?:(?:my|your|the|this) )?order${END}.*$`),

  // ---------- all: other languages ----------
  rule('all', 'send', 'siusti|issiusti', ['zinute', 'laiska', 'dabar', 'atsakyma', 'uzklausa', 'atsiliepima']),
  rule('all', 'publish', 'paskelbti|skelbti', ['komentara', 'dabar', 'irasa', 'straipsni']),
  rule('all', 'share', 'dalintis', ['dabar', 'su']),
  rule('all', 'reply', 'atsakyti', ['visiems', 'dabar']),
  rule('all', 'submit', 'pateikti', ['paraiska', 'uzklausa', 'forma', 'atsakyma', 'atsiliepima']),
  phrase('all', 'save', String.raw`^(?:issaugoti pakeitimus|atnaujinti nustatymus|keisti slaptazodi)${END}.*$`),

  rule('all', 'send', 'senden|absenden|abschicken|nachricht senden', ['jetzt', 'an']),
  rule('all', 'publish', 'veroffentlichen', ['jetzt']),
  rule('all', 'post', 'posten', ['jetzt']),
  rule('all', 'share', 'teilen', ['jetzt', 'mit']),
  rule('all', 'reply', 'antworten', ['allen']),
  rule('all', 'submit', 'einreichen', ['jetzt']),
  phrase('all', 'save', String.raw`^(?:anderungen speichern|einstellungen speichern|passwort andern)${END}.*$`),

  rule('all', 'send', 'envoyer', ['le message', 'la reponse', 'maintenant', 'un message']),
  rule('all', 'post', 'poster', ['maintenant']),
  rule('all', 'publish', 'publier', ['maintenant']),
  rule('all', 'share', 'partager', ['maintenant', 'avec']),
  rule('all', 'reply', 'repondre', ['a tous']),
  rule('all', 'submit', 'soumettre|valider', ['maintenant']),
  phrase('all', 'save', String.raw`^(?:enregistrer les modifications|enregistrer les parametres|changer le mot de passe)${END}.*$`),

  rule('all', 'send', 'enviar', ['mensaje', 'mensagem', 'ahora', 'agora', 'respuesta', 'resposta', 'solicitud', 'pedido de']),
  rule('all', 'publish', 'publicar', ['ahora', 'agora', 'comentario', 'comentario']),
  rule('all', 'post', 'postar', ['agora']),
  rule('all', 'share', 'compartir|compartilhar|partilhar', ['ahora', 'agora', 'con', 'com']),
  rule('all', 'reply', 'responder', ['a todos', 'a todo']),
  rule('all', 'tweet', 'tuitear', ['ahora']),
  phrase('all', 'save', String.raw`^(?:guardar cambios|guardar configuracion|actualizar ajustes|cambiar contrasena|salvar alteracoes|guardar alteracoes|alterar senha)${END}.*$`),
];

// A bare "Save", "Update" or "Apply" changes something only on a page of settings.
const SETTINGS_VERB = new RegExp(String.raw`^(?:save|update|apply)(?: (?:and|&) (?:close|continue|exit|done))?$`, 'u');
const SETTINGS_PAGE = /(?:^|[/#?=&-])(?:settings?|preferences?|account|profile|security|privacy|notifications?)(?:$|[/#?&=-])/i;

// The name as it is compared: no case, no accents (ß as ss), one space between words, a leading "Yes," or "Please" and a trailing arrow, icon, full stop or question mark dropped.
function tidy(name) {
  return String(name ?? '').slice(0, 160).normalize('NFD').replace(/\p{M}/gu, '').replace(/ß/g, 'ss').replace(/[’‘`´]/g, "'").toLowerCase()
    .replace(/^[^\p{L}\p{N}$€£]+/u, '').replace(/[^\p{L}\p{N}$€£)]+$/u, '').replace(/\s+/g, ' ').trim()
    .replace(/^i (?:have read and )?(?:understand|agree|accept|confirm|am sure|want to)\b[^,;:.!]*[,;:.!]\s+/, '')            // "I understand the consequences, delete this repository"
    .replace(/^(?:yes|ok|okay|sure|please|click here to|click to|tap to)[,!]?\s+/, '');
}

function judge(t, level, url) {
  if (!t) return null;
  for (const r of RULES) {
    if (r.kind === 'all' && level !== 'all') continue;
    if (r.re.test(t) && !(r.harm && HARMLESS.test(t))) return { kind: r.kind, verb: r.verb };
  }
  if (level === 'all' && SETTINGS_VERB.test(t) && url) {
    let where = String(url);
    try { const u = new URL(url); where = u.pathname + u.hash; } catch { /* not an address: all of it */ }
    if (SETTINGS_PAGE.test(where)) return { kind: 'all', verb: 'save' };
  }
  return null;
}

export function riskyAction(name, level, url) {
  if (level !== 'money' && level !== 'all') return null;
  const raw = String(name ?? '');
  // A character that shows nothing (a zero-width space, a soft hyphen, a word joiner) in the middle of a word or between two: the name is read with it gone and with it as a space.
  // (A letter that only looks like another, a Cyrillic "а" in "Pay", is not told: the page decides what its own button looks like.)
  const forms = /\p{Cf}/u.test(raw) ? [raw.replace(/\p{Cf}/gu, ''), raw.replace(/\p{Cf}/gu, ' ')] : [raw];
  for (const form of forms) { const hit = judge(tidy(form), level, url); if (hit) return hit; }
  return null;
}
