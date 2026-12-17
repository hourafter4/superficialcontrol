# Roadmap

What is planned for Superficial, roughly in order. Shipped items move to the release notes in `store/listing.md`.

## In progress

- **A separate browser profile for agents.** Agents work in a Chrome profile of their own, apart from the user's main sign-ins (branch `agent-browser`).

## Next

- **Careful pace on bot checks.** Slower, human-like input when a site starts blocking, proven by a measurement before it is kept. It never solves CAPTCHAs or "verify you are human" checks: those still go to the user.
- **Wake a stopped agent (Claude Code).** Claude Code's channels could tell a session that stopped waiting that the user pressed Done. The long wait inside one call covers most of this already.

## Smaller fixes

- Decide the final shape of the `expect` argument.
- Run the benchmarks on more models than DeepSeek V4.1 Flash.
