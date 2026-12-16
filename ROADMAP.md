# Roadmap

What is planned for Superficial, roughly in order. Shipped items move to the release notes in `store/listing.md`.

## In progress

- **A separate browser profile for agents.** Agents work in a Chrome profile of their own, apart from the user's main sign-ins (branch `agent-browser`).
- **Ask only for sensitive sites.** A third Site access mode: no prompt for viewing ordinary sites; a prompt on banking, payments, email, admin and account pages, and before typing into password, card or one-time-code fields. Measured with an eval set: sensitive sites missed (target 0) and prompts that were not needed.
- **Confirm before risky actions.** The user approves, in the browser, before an agent buys, pays or deletes (and, in a stricter setting, sends, posts, publishes or changes settings). Today the model decides when to hand over.
- **Harder real-site benchmark.** Tasks where browser tools differ (every server passes the current 10), to find what to fix next.

## Next

- **Action log.** Every action an agent took, with the address and the element, viewable in the side panel.
- **Careful pace on bot checks.** Slower, human-like input when a site starts blocking, proven by a measurement before it is kept. It never solves CAPTCHAs or "verify you are human" checks: those still go to the user.
- **Wake a stopped agent (Claude Code).** Claude Code's channels could tell a session that stopped waiting that the user pressed Done. The long wait inside one call covers most of this already.

## Smaller fixes

- Name radio buttons whose label is a sibling element, not a wrapper.
- Recognise bot-check pages in languages other than English.
- Make the Disconnect test in `test/providers.test.js` hold up when the full suite runs under load.
- Decide the final shape of the `expect` argument.
- Run the benchmarks on more models than DeepSeek V4.1 Flash.
