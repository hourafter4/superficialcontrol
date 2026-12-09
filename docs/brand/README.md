# Superficial Control brand sheet

Superficial Control is a LYSIU project. It follows the LYSIU design language (dark first, monochrome plus one accent, warm whites, premium easing, hierarchy from type) and has its own mark. Sign it as **Superficial Control · by LYSIU**.

Sources cited below:

- **DL**: `lysiu-prod/design-language.md` (Color System, Typography, Border & Radius, Animations, Dark Mode, Quick Reference)
- **Site**: the live lysiu.com source, `lysiu/src/styles/variables.css` and `fonts.css`
- **Logo DL**: `lysiu/public/logo-design-language.md`
- **Mark**: `lysiu/public/favicon.svg` and `lysiu-logo.svg` (Folded silver)

## Mark

A cursor inside a focus ring: the same arrow the overlay draws on the page, inside the glowing border the user sees while an agent works. One idea, one accent (Logo DL).

| File | Use |
| --- | --- |
| `icon.svg` | Master, 128 artboard. Rendered to `extension/icon48.png` and `icon128.png` (Chrome Web Store, extensions page, notifications). Near-black tile, purple ring with a soft glow, cursor in the LYSIU Folded silver gradient. |
| `icon-small.svg` | 16 and 32 px composition: the tile edge becomes the ring and the cursor is flat warm white. Rendered to `extension/icon16.png` and `icon32.png` (toolbar, favicon). |
| `banner.html` | README banner, rendered to `banner.png` (1280×400 @2x). |

Render everything with `node docs/brand/render.mjs`. It also writes `screens/icons.png`, a sheet of every size on light and dark toolbars. `node docs/brand/screens.mjs` writes the side panel (dark and light) and overlay screenshots in `screens/`, using the test browser only.

## Palette

| Token | Dark (default) | Light | Source |
| --- | --- | --- | --- |
| Background | `#000000` | `#fafafa` | Site `--bg`; light from DL Dark Mode (toggle pattern) |
| Card / surface | `#0a0a0a` | `#ffffff` | Site `--bg-card` |
| Raised / hover | `#141418` | `#f4f4f6` | DL Quick Reference `--bg-elevated` family |
| Border | `#222222`, hover `#333333` | `#e5e5e8`, hover `#d0d0d8` | Site `--border`, `--border-hover` |
| Text | `#f4f4f6` | `#121218` | DL lysiu `--text` (warm white, never `#fff`); light text is the lysiu `--bg` ink |
| Secondary text | `#b8b8c6` | `#55556a` | DL lysiu `--text-secondary` |
| Muted text | `#787890` | `#6e6e82` | DL lysiu `--text-muted` |
| **Accent** | **`#8958FE`** | **`#8958FE`** | DL and Site `--accent` (LYSIU purple); the same in both themes |
| Accent ink | `#7B4BF5` | `#7B4BF5` | Accent darkened so white text on filled buttons and bubbles passes 4.5:1 (5.0:1) |
| Success | `#22c55e` | `#16a34a` | DL semantic green, darker in light mode for contrast |
| Danger | `#ef4444` | `#dc2626` | DL semantic red, darker in light mode |

### Session colours (on-page overlay)

Each harness session gets the next colour in `extension/sw.js` `COLORS`. The first one is the default. Each pairs with a different Chrome tab-group colour and is at least 3:1 against a white page. The cursor tag and the handoff button use the colour mixed 82% with black, so white text on them is at least 4.6:1.

| # | Hex | Tab group | Source |
| --- | --- | --- | --- |
| 1 | `#8958FE` | purple | LYSIU accent |
| 2 | `#0E9AC8` | cyan | LYSIU brand cyan `#46D9FF` (DL), deepened for contrast on light pages |
| 3 | `#E11D48` | red | Rose from tokara.dev, a sibling LYSIU project (DL) |
| 4 | `#16A34A` | green | LYSIU semantic green `#22c55e` (DL), one step darker |
| 5 | `#F25C2A` | orange | ProUser orange `#FF6A33` (Logo DL), deepened |

## Type

- **Poppins** 400/500/600 for the UI and the banner (DL Typography: lysiu primary; Site `--font-sans`).
- **JetBrains Mono** 400 for actions, labels, metadata and tags. Labels are uppercase with 0.12 to 0.18em tracking (DL "Monospace for labels, tags, metadata").
- Both are the latin subsets lysiu.com self-hosts, vendored in `extension/fonts/` under the SIL OFL 1.1 (`extension/fonts/OFL.txt`). The extension never loads fonts from the network.
- The on-page overlay runs inside other people's pages, so it uses the system stack `system-ui, -apple-system, "Segoe UI", sans-serif` (Site `--font-reading`) and `ui-monospace` for the handoff label.

## Shape and motion

- Radius: 8px for buttons and inputs, 12px for cards and the prompt box, 16px for the handoff card, 999px for the status pill (DL Radius Scale).
- 1px borders only. Focus turns the border to the accent and adds a 3px ring at 12% accent (DL Inputs).
- Easing: `cubic-bezier(.16, 1, .3, 1)` for entrances (log steps, settings, handoff card). Hovers take 0.15 to 0.2s ease. Primary buttons lift 1px and get the accent glow `0 4px 20px rgba(137,88,254,.3)` (DL Animations, Buttons).

## Do and don't

| Do | Don't |
| --- | --- |
| Keep the purple for things the agent is doing (glow, cursor, highlight, the running dot) and for the primary action | Use the accent for decoration, or add a second accent |
| Use warm whites (`#f4f4f6`) for text on dark | Use pure `#ffffff` text in the panel |
| Use `#7B4BF5` behind white text | Put 13px white text on `#8958FE` (4.3:1) |
| Use `icon-small.svg` at 16 and 32 px | Scale the 128 master down to toolbar size; its ring and glow turn to mush |
| Write "Superficial Control · by LYSIU" | Merge the LYSIU folded mark into the product icon |
| Show the real overlay in marketing (glow, cursor tag, pill) | Mock up UI the product doesn't have |
