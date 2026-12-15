// One client making one call, the way an agent's shim does (agent-launch.test.js starts several at once). Prints the reply
// text, or the error on stderr. A client with no SC_BROWSER may start the agent browser, so this refuses to run without a
// throwaway SC_HOME and an SC_OPEN stub in its environment.
import { BrowserClient } from '../../bridge/client.js';

if (!process.env.SC_HOME || !process.env.SC_OPEN) {
  console.error('needs SC_HOME (a throwaway one) and SC_OPEN (a stub): without them this would start the real agent browser');
  process.exit(2);
}

const client = new BrowserClient('t');
try {
  console.log((await client.call('tabs_context')).map(c => c.text).join('\n'));
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  client.close();
}
