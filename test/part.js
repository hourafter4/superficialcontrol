// A file whose tests take longer than the rest of the run needs is run as parts, each in a browser of its own, when `npm test` runs it (SC_PARTS is set then; run by
// hand, a file runs whole). The file is part 1 and runs its share of its own tests; test/NAME.2.test.js says `process.env.SC_PART = '2'` and imports it, and so runs
// the others. In the file:
//   import { parts, suffix } from './part.js';  const test = parts(2);
// and `suffix` ('' for part 1, '-2' for part 2) goes on the names that two parts must not share: SC_HOME and the profile.
import { test } from 'node:test';

const part = Number(process.env.SC_PART || 1);
export const suffix = part > 1 ? `-${part}` : '';
export function parts(total) {
  if (!process.env.SC_PARTS) return test;
  let n = 0;
  return (...args) => {
    const round = Math.floor(n / total), turn = n++ % total;        // the tests go round the parts and back (1 2 2 1 1 2 2 1), so that the parts come out alike
    return (round % 2 ? total - 1 - turn : turn) === part - 1 ? test(...args) : undefined;
  };
}
