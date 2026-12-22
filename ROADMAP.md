# Roadmap

What is planned for Superficial, roughly in order. Shipped items move to the release notes in `store/listing.md`.

## Next

- **Wake a stopped agent (Claude Code).** Claude Code's channels could tell a session that stopped waiting that the user pressed Done. The long wait inside one call covers most of this already.

## Smaller fixes

- The page listing leaves out links and buttons whose own box is empty (`display: contents`, a link around a floated image) and the pages of a `<frameset>`.
- Decide the final shape of the `expect` argument.
- Run the benchmarks on more models than DeepSeek V4.1 Flash.
