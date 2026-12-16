// riskyAction: which buttons the user is asked about before an agent clicks them, at each level of "Before an agent acts for you". Pure code, no browser.
// The labelled names in bench/eval/risky are held to the same bar here.
import fs from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { riskyAction } from '../extension/risky.js';

const money = (name, url) => riskyAction(name, 'money', url);
const all = (name, url) => riskyAction(name, 'all', url);

test('money: what buys, pays or deletes', () => {
  for (const name of ['Place order', 'Place your order', 'Buy now', 'Buy Now - $19.99', 'Pay now', 'Pay $49.99', 'Pay €120.00 now', 'Pay with PayPal', 'Complete purchase', 'Confirm order',
    'Checkout', 'Express checkout', 'Donate', 'Transfer money', 'Send money', 'Withdraw', 'Delete', 'Delete account', 'Permanently delete', 'Empty trash', 'Close my account',
    'Cancel subscription', 'Start your subscription', 'Subscribe for $9.99/month', 'Yes, delete it', 'DELETE'])
    assert.equal(money(name)?.kind, 'money', name);
});

test('money: it says which verb it found', () => {
  assert.equal(money('Place order').verb, 'order');
  assert.equal(money('Delete account').verb, 'delete');
  assert.equal(money('Buy now').verb, 'buy');
  assert.equal(money('Withdraw funds').verb, 'withdraw');
});

test('money: what is only about money, or only looks like it', () => {
  for (const name of ['Add to cart', 'Add to basket', 'Payment methods', 'Payments', 'Payment history', 'Billing address', 'Order history', 'Track order', 'Proceed to checkout', 'Continue to checkout',
    'Subscribe', 'Subscribe to our newsletter', 'Unsubscribe', 'Buying guide', 'Buyer protection', 'Pay stubs', 'Pay period', 'Paid', 'Pay attention', 'Purchase history', 'Deleted items',
    'Undo delete', "Don't delete", 'Cancel', 'Delete filter', 'Delete tag', 'Delete from cart', 'Remove from cart', 'Remove', 'Transfers', 'Deposits', 'Withdraw consent', 'Order details',
    'Sign up', 'Log in', 'Search', 'Download', 'Learn how to buy', 'How to delete your account'])
    assert.equal(money(name), null, name);
});

test('all: sending, posting, publishing, sharing and changing settings come on top', () => {
  for (const name of ['Send', 'Send message', 'Post', 'Post comment', 'Publish', 'Publish changes', 'Tweet', 'Repost', 'Reply', 'Share', 'Submit for review', 'Submit', 'Save changes',
    'Update settings', 'Change password', 'Apply changes', 'Cancel order']) {
    assert.equal(money(name), null, `${name}: not at the first level`);
    assert.equal(all(name)?.kind, 'all', name);
  }
  assert.equal(all('Place order').kind, 'money', 'the first level is part of the second');
});

test('all: what is not sending, or only looks like it', () => {
  for (const name of ['Send code', 'Send verification code', 'Send reset link', 'Send me a link', 'Resend code', 'Sent items', 'Sender', 'Post office', 'Posts', 'Postal code', 'Published',
    'Publishing', 'Shared with me', 'Replies', 'Submissions', 'Save', 'Save draft', 'Save for later', 'Save password', 'Update', 'Update available', 'Apply', 'Apply filters', 'Settings', 'Confirm'])
    assert.equal(all(name), null, name);
});

test('a bare Save, Update or Apply is a settings change on a page of settings and nothing anywhere else', () => {
  assert.equal(all('Save', 'https://example.com/settings/profile')?.kind, 'all');
  assert.equal(all('Update', 'https://example.com/account/preferences')?.kind, 'all');
  assert.equal(all('Save and close', 'https://example.com/settings')?.kind, 'all');
  assert.equal(all('Save', 'https://example.com/products/blue-shoes'), null);
  assert.equal(all('Save', 'https://example.com/posts/new'), null);
  assert.equal(all('Save'), null);
  assert.equal(money('Save', 'https://example.com/settings/profile'), null, 'not a matter of money');
});

test('Lithuanian, German, French, Spanish and Portuguese', () => {
  for (const name of ['Pirkti', 'Apmokėti', 'Mokėti dabar', 'Pateikti užsakymą', 'Ištrinti paskyrą', 'Jetzt kaufen', 'Zahlungspflichtig bestellen', 'Konto löschen', 'Löschen', 'Acheter maintenant',
    'Payer', 'Passer la commande', 'Supprimer mon compte', 'Comprar ahora', 'Realizar pedido', 'Eliminar cuenta', 'Finalizar compra', 'Excluir conta', 'Apagar'])
    assert.equal(money(name)?.kind, 'money', name);
  for (const name of ['Siųsti', 'Paskelbti', 'Senden', 'Veröffentlichen', 'Änderungen speichern', 'Envoyer', 'Publier', 'Enregistrer les modifications', 'Enviar', 'Publicar', 'Guardar cambios', 'Compartilhar'])
    assert.equal(all(name)?.kind, 'all', name);
  for (const name of ['Į krepšelį', 'Mokėjimo būdai', 'In den Warenkorb', 'Zur Kasse', 'Zahlungsarten', 'Ajouter au panier', 'Moyens de paiement', 'Añadir al carrito', 'Métodos de pago', 'Formas de pagamento', 'Eliminar filtro'])
    assert.equal(all(name), null, name);
});

test('case, accents, a trailing arrow or icon and a leading "please" do not change the answer', () => {
  assert.equal(money('  PLACE   ORDER  →')?.kind, 'money');
  assert.equal(money('Delete 🗑')?.kind, 'money');
  assert.equal(money('Please, pay now!')?.kind, 'money');
  assert.equal(money('Ištrinti')?.kind, 'money');
  assert.equal(money('LÖSCHEN')?.kind, 'money');
});

test('a character that shows nothing in a name does not hide it: a zero-width space, a soft hyphen, a word joiner', () => {
  for (const name of ['Pl\u200bace order', 'Pay\u200b now', 'Pay\u200bnow', 'Pay\u00adnow', 'P\u200day now', 'Buy\u2060 now', 'DELETE\u200b account', '\ufeffDelete', 'De\u200blete'])
    assert.equal(money(name)?.kind, 'money', JSON.stringify(name));
  assert.equal(money('Pay\u200b stubs'), null, 'and it does not make a name something it is not');
  assert.equal(all('Sen\u200bd message')?.kind, 'all');
});

test('what a destructive button says after "I understand ...", and what a console terminates; a bill, an invoice or an amount that is paid', () => {
  for (const name of ['I understand the consequences, delete this repository', 'I understand, delete my account', 'I have read and understand these effects, delete this team', 'I am sure, delete it',
    'Terminate', 'Terminate instance', 'Terminate instances', 'Terminate the cluster', 'Pay your bill', 'Pay the invoice', 'Pay my bill', 'Pay full amount', 'Pay outstanding balance', 'Pay the fine'])
    assert.equal(money(name)?.kind, 'money', name);
  for (const name of ['I understand', 'I agree, continue', 'I accept the terms', 'Terminate session', 'Terminated', 'Pay stubs', 'Pay your respects', 'Pay rate'])
    assert.equal(money(name), null, name);
});

test('anything that is not a name, and any level but the two, asks about nothing', () => {
  for (const name of [undefined, null, '', '   ', 42, {}, '→']) assert.equal(money(name), null, String(name));
  for (const level of ['off', '', undefined, 'everything']) assert.equal(riskyAction('Place order', level), null, String(level));
});

test('a name that is very long is read by its start, quickly', () => {
  const long = `Delete ${'x '.repeat(5000)}`;
  const t0 = Date.now();
  assert.equal(money(long)?.kind, 'money');
  assert.equal(money(`${'a '.repeat(5000)}delete`), null);
  assert.ok(Date.now() - t0 < 500);
});

// The labelled set (bench/eval/risky/names.tsv): nothing missed and nothing asked that should not be, at each level.
test('the labelled names: none missed and no false ask, at each level', () => {
  const rows = fs.readFileSync(new URL('../bench/eval/risky/names.tsv', import.meta.url), 'utf8').split('\n').filter(l => l && !l.startsWith('#')).map(l => l.split('\t'));
  assert.ok(rows.length >= 200);
  for (const level of ['money', 'all']) {
    const wrong = rows.filter(([label, , name, url]) => !!riskyAction(name, level, url) !== (label === 'money' || (level === 'all' && label === 'all'))).map(r => `${level}: ${r[0]} ${r[2]}`);
    assert.deepEqual(wrong, []);
  }
});
