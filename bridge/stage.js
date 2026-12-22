// Copies the bridge to a folder that stays, for `npx superficial-control setup` (setup.js --copy).
// npx runs the package from a cache that npm may empty or replace, but Chrome's native-messaging manifest and every agent's MCP
// config need a path that lasts. So the host, the MCP shim and the CLI are copied with what they import at run time: the packages
// in "dependencies", the ones those need, and so on. Running it again replaces the copy.
import fs from 'node:fs';
import path from 'node:path';

const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));

// The folder of package `name` as Node finds it from `from`: in the node_modules of each folder up the tree. (npx puts a
// package's dependencies beside it; a plain `npm install` in a clone puts them inside it.)
function find(name, from) {
  for (let dir = from; ; dir = path.dirname(dir)) {
    const found = path.join(dir, 'node_modules', name);
    if (fs.existsSync(path.join(found, 'package.json'))) return found;
    if (dir === path.dirname(dir)) return null;
  }
}

// name -> folder, for every package that goes at the top of the copy's node_modules. One found inside another that is copied
// comes with it (a nested version of a package), so it is followed but not listed.
function runtimePackages(root) {
  const top = new Map(), seen = new Set();
  const visit = dir => {
    const { dependencies = {}, peerDependencies = {} } = readJson(path.join(dir, 'package.json'));
    for (const name of new Set([...Object.keys(dependencies), ...Object.keys(peerDependencies)])) {
      const found = find(name, dir);
      if (!found && name in dependencies) throw new Error(`${name} is needed by ${dir} but is not installed`);
      if (!found || seen.has(found)) continue;                 // (an optional peer that is not installed)
      seen.add(found);
      if (![...top.values()].some(t => found.startsWith(t + path.sep))) top.set(name, found);
      visit(found);
    }
  };
  visit(root);
  return top;
}

// `from` is the package's bridge/ folder (its package.json and node_modules are in or above its parent); `to` is the copy.
// The copy is built beside the old one and swapped in, so a failure half way leaves the old one working. Returns the version.
export function stage(from, to) {
  const root = path.dirname(from);
  const { version } = readJson(path.join(root, 'package.json'));
  const fresh = `${to}.new`;
  fs.mkdirSync(path.dirname(to), { recursive: true, mode: 0o700 });
  fs.rmSync(fresh, { recursive: true, force: true });
  fs.mkdirSync(fresh);
  for (const f of fs.readdirSync(from)) if (f.endsWith('.js')) fs.copyFileSync(path.join(from, f), path.join(fresh, f));
  fs.writeFileSync(path.join(fresh, 'package.json'), JSON.stringify({ name: 'superficial-control-bridge', version, private: true, type: 'module' }, null, 2) + '\n');
  for (const [name, dir] of runtimePackages(root)) fs.cpSync(dir, path.join(fresh, 'node_modules', name), { recursive: true, dereference: true });
  fs.rmSync(to, { recursive: true, force: true });
  fs.renameSync(fresh, to);
  return version;
}
