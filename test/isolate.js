// Loaded before every test file by `npm test` (node --import ./test/isolate.js --test ...). A test file is a process, and this gives it a scratch
// folder of its own: the process's temp dir (the files build their SC_HOME from os.tmpdir()), where launch.js also puts the browser profiles. Files
// then share no path, so they can run side by side, and so can two runs of one file. The folder is short because SC_HOME holds unix sockets, whose
// paths may be 104 bytes on a Mac (its own temp dir is 48 of them already). It goes with the process; one that a killed process left goes with the
// next run.
import fs from 'node:fs';
import path from 'node:path';

const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
for (const d of fs.readdirSync('/tmp')) {
  const pid = /^sct-(\d+)$/.exec(d)?.[1];
  try { if (pid && !alive(Number(pid))) fs.rmSync(path.join('/tmp', d), { recursive: true, force: true }); } catch { /* not ours to remove */ }
}

const dir = `/tmp/sct-${process.pid}`;
fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir);
process.env.TMPDIR = process.env.SC_TEST_DIR = dir;
// The browsers of the tests are "main" ones: no client may go looking for, or start, the agent browser, read the choice the user made for their own
// agents, or be asked for one (the tests of those unset this, with stubs in place).
process.env.SC_BROWSER = 'main';
process.on('exit', () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* a browser still closing: the next run's sweep gets it */ } });
