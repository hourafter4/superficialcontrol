#!/usr/bin/env node
// What `npx superficial-control setup` runs: the same setup as `npm run setup` in a clone, from a copy of the bridge kept in
// ~/.superficialcontrol/bridge (setup.js --copy says why). It takes the options of setup.js: --dry-run, --only claude,cursor, --remove, --no-memory.
const [command] = process.argv.slice(2);

if (Number(process.versions.node.split('.')[0]) < 22) {
  console.error(`Superficial needs Node.js 22 or newer, and this is ${process.versions.node}.`);
  console.error('Install the current version from https://nodejs.org, open a new terminal window and run the command again.');
  process.exit(1);
}

if (command !== 'setup') {
  console.log(`Superficial lets coding agents (Claude Code, Codex, Cursor and others) use your Chrome.

  npx superficial-control setup              connect Chrome and every agent found on this computer
  npx superficial-control setup --dry-run    show what it would do, change nothing
  npx superficial-control setup --only claude,cursor
  npx superficial-control setup --remove     take Superficial out of the agents again
  npx superficial-control setup --no-memory  don't add the "use the sc tools for the browser" note to CLAUDE.md / AGENTS.md

Run it again with @latest (npx superficial-control@latest setup) to update.`);
  process.exit(command && !['-h', '--help', 'help'].includes(command) ? 2 : 0);
}

process.argv.splice(2, 1, '--copy');
await import('./setup.js');
