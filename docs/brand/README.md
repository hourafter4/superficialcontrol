# Superficial Control brand sheet

Superficial Control is a LYSIU project. Its direction is **neutral product, coloured agents**: the chrome is ink on paper (black or white primary buttons, one cool-neutral grey family, the system font, no glow, no gradient) and colour is spent on one thing only, which agent is acting. LYSIU purple stays as the mark's colour and as the first agent's colour. Its formal name is Superficial Control (store listing, manifest `name`, README title, legal text); everywhere else it is just **Superficial**. Sign it as **Superficial · by LYSIU** in the product, and **Superficial Control · by LYSIU** where the formal name is used (banner, store images).

The reasoning is in [`review-2026-12-13.md`](review-2026-12-13.md) (why the old look read as generated) and its "Spec for the redesign", which this sheet restates with the exact values and the numbers that were computed from them.

## Mark

A flat white cursor on a flat ink tile, inside a LYSIU purple ring. The cursor is the arrow the overlay draws on the page and the ring is the outline an agent draws round its tab. No glow, no gradient, no metallic fill.

| File | Use |
| --- | --- |
| `icon.svg` | Master, 128 artboard. Ink tile `#18181b` (corner radius 25 of 112, about 22%), white cursor, purple ring inset (4 units, so it still reads at 48 px). Rendered to `extension/icon48.png` and `icon128.png` (Chrome Web Store, extensions page, notifications). |
| `icon-small.svg` | 16 and 32 px composition: the tile edge is the 2 px ring. Rendered to `extension/icon16.png` and `icon32.png` (toolbar, favicon). |
| `banner.html` | README banner, rendered to `banner.png` (1280×400 @2x). |
| `screens/icon-options.png` | The three candidates for the owner: **A** ink tile, white cursor, purple ring (shipped); **B** purple tile, white cursor; **C** ink tile, purple cursor. B and C are drawn in `render.mjs`. |

Render everything with `node docs/brand/render.mjs`. It also writes `screens/icons.png`, a sheet of every size on light and dark toolbars. Store images: `node store/images/render.mjs`.

## Tokens

One cool-neutral grey family (zinc), light and dark. The panel, the permission window, the welcome page and the overlay's ask card all read these.

| Token | Light | Dark |
| --- | --- | --- |
| `--bg` | `#ffffff` | `#161618` |
| `--surface` | `#f6f6f7` | `#1e1e21` |
| `--raised` (hover, current row) | `#efeff1` | `#27272a` |
| `--border` | `#e4e4e7` | `#2e2e32` |
| `--border-strong` | `#d4d4d8` | `#3f3f46` |
| `--text` | `#18181b` | `#f4f4f5` |
| `--text-secondary` | `#52525b` | `#a1a1aa` |
| `--text-muted` | `#6c6c75` | `#8d8d96` |
| Primary button | `#18181b` on text `#ffffff` | `#f4f4f5` on text `#18181b` |
| `--ok` (success) | `#15803d` | `#22c55e` |
| `--bad` (danger) | `#dc2626` | `#f87171` |
| Focus ring | 2 px, `--text` at 35% | same |

`--text-muted` is adjusted from the spec (`#71717a` / `#8b8b94`) so that it passes 4.5:1 on all three surfaces, `--bg`, `--surface` and `--raised`: the spec value is 4.47:1 on the light surface and 4.41:1 on the dark raised row.

### Contrast, computed

WCAG ratios of the tokens (on `--bg` / `--surface` / `--raised`):

| Text | Light | Dark |
| --- | --- | --- |
| `--text` | 17.72 / 16.40 / 15.43 | 16.44 / 15.13 / 13.55 |
| `--text-secondary` | 7.73 / 7.16 / 6.73 | 7.05 / 6.49 / 5.81 |
| `--text-muted` | 5.20 / 4.81 / 4.53 | 5.49 / 5.05 / 4.53 |
| `--ok` | 5.02 / 4.64 / 4.37 | 7.93 / 7.30 / 6.54 |
| `--bad` | 4.83 / 4.47 / 4.21 | 6.53 / 6.01 / 5.38 |

Primary button text is 17.72:1 (light) and 16.12:1 (dark); status pill text `#f4f4f5` on `#18181b` is 16.12:1.

The light `--bad` is 4.47:1 on `--surface`, which is below 4.5, and `--ok` is 4.37:1 on `--raised`. So danger text is set only on `--bg` (the Base URL message, the log's error line, "Remove" on hover) and, inside a card, an error is the card's text colour with a danger-coloured dot. Success text appears only on `--bg` and `--surface`.

`node docs/brand/screens.mjs --contrast=<file>` measures every piece of text in every screenshot against the background it is drawn on (564 pieces of text in 29 shots, 36 distinct pairs in the last run): the lowest is 4.53:1, nothing is below its minimum (4.5:1, or 3:1 for text of 18 px and up).

## Agent colours

Each harness session gets the next colour in `extension/sw.js` `COLORS`; the first is the default. They are used only for agent identity: the page ring, the cursor, the name pill, the element highlight and click ripple, the dot in the status pill, the dot on the ask card, the tab group, the permission window's dot and the Agents card's dot. No red: red is the danger colour.

| # | Colour | Tab group | Ink | White on ink | Ring on a white page |
| --- | --- | --- | --- | --- | --- |
| 1 | Purple `#8958FE` (LYSIU) | purple | `#8454f4` | 4.61:1 | 4.29:1 |
| 2 | Blue `#2F6FEB` | blue | `#2f6eea` | 4.63:1 | 4.57:1 |
| 3 | Teal `#0D9488` | cyan | `#0c8378` | 4.63:1 | 3.74:1 |
| 4 | Amber `#D97706` | yellow | `#b06005` | 4.64:1 | 3.19:1 |
| 5 | Pink `#DB2777` | pink | `#da2776` | 4.63:1 | 4.60:1 |

Text on an agent colour (the name pill) uses its **ink**: the colour darkened toward black until white text on it reaches 4.6:1. The overlay computes it in the page from whatever colour it is given (`inkOf` in `extension/content.js`), so an older service worker's colours work too; the table is that function's output. The ring is at least 3:1 against a white page. `screens/overlay-colours.png` shows the cursor and name pill of each colour.

## Type

- Sans: `system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`. Mono, only for code, refs, URLs and model ids: `ui-monospace, "SF Mono", Menlo, Consolas, monospace`. Nothing is loaded: no web fonts ship (the Poppins and JetBrains Mono files and their OFL notice are gone).
- Sizes: 15 semibold for titles, 13 for body, 12 for secondary, 11 for captions. The one exception is the welcome page's headline, 24 semibold, because it is a page and not a panel.
- Sentence case everywhere. No tracked capitals, no mono eyebrows. "by LYSIU" is regular weight.

## Shape, space and motion

- Radius: 8 for buttons, inputs and selects; 12 for cards, panels, the ask card and the captures in store images; 999 for pills and badges; 50% for dots. 0 where an edge is flush. Nothing else.
- Spacing: a 4 px base (gaps and padding in multiples of 4; `gap`, not stacked margins).
- Elevation: one shadow, only for things that float (the ask card, the status pill, and the frames of store images): `0 1px 2px rgba(0,0,0,.12), 0 8px 24px rgba(0,0,0,.16)`. No coloured shadows, no glow.
- Motion: transitions are 150 to 200 ms with `cubic-bezier(.23, 1, .32, 1)`; a pressed button scales to .98 (some, such as the model picker's and the overlay's, to .97) in 120 ms. Nothing in the overlay loops: the ring does not breathe. Under `prefers-reduced-motion` the cursor jumps, the ripple is dropped and the panel's entrances, pulses and spinner stop.

### On-page overlay

- Ring: a solid 2 px line in the agent's colour round the page. While the agent waits for the user it is 3 px with a soft inner edge (a 3 px band of the colour at 28%).
- Cursor: a flat arrow in the agent's colour with a 1.5 px white outline. Name pill: the ink, white text, radius 999. Status pill: neutral dark `#18181b`, `#f4f4f5` text, the agent's dot.
- Ask card: a neutral surface that follows `prefers-color-scheme`, radius 12, the one shadow, an 8 px dot in the agent's colour before the title (no edge stripe). Title in sentence case ("Claude Code needs you"). The primary button ("Done, continue") is ink, the secondary ("I won't") neutral.

### Side panel

- The run log reads as sentences (`Typed “Ada Lovelace” into Name`); the raw commands with their refs, the replies, the timings and the tokens sit behind a "Details" disclosure on each step.
- Settings: sentence-case labels, and a sheet that covers the content row and scrolls on its own, so the empty state is never cut off under it.
- The model picker (the sheet's Model section) is three states in one place: a grid of provider buttons (two columns, radius 8, at least 44 px tall, a name and one short hint), one provider's card (radius 12) of numbered steps ending in a primary Connect, and a row for what is connected with a Change button and, under it, a quiet Disconnect. What is pressed there is at least 44 px tall and gives `scale(.97)` (`--press`); states swap with the panel's 200 ms rise. Connect asks the model one small question before it saves, and a failure is one line under the button: a danger-coloured dot, the card's own text colour, the server's words after ours.

## Do and don't

| Do | Don't |
| --- | --- |
| Spend colour on which agent is acting, and nowhere else | Use an agent's colour, or the purple, as the product's accent: links, buttons, focus rings and selections are ink |
| Use `--ok` and `--bad` for status, and only on surfaces where they reach 4.5:1 | Put danger-coloured text on `--surface` or `--raised` in light |
| Put text on an agent colour only in its ink | Put white text on the base colour (amber is 3.19:1) |
| Use `icon-small.svg` at 16 and 32 px | Scale the 128 master down to toolbar size |
| Write "Superficial · by LYSIU" in regular weight sentence case | Set a label in tracked capitals or mono |
| Show the real overlay in marketing (ring, cursor, name pill, pill) | Mock up UI the product doesn't have, or add haze, a dot grid or a coloured half to a headline |

## Checking it

- `node docs/brand/preflight.mjs` is the slop pre-flight. It scans the extension's CSS and HTML, the overlay's inline styles, the icons, the banner and the store images' composition, and passes only when: no hue appears in chrome other than ink, neutrals, success and danger; the agent colour appears only on agent identity; every radius is on the scale; there is no gradient and no glow; there is one elevation shadow; only the two font stacks are used and no font ships; there is no tracked capital, caps label or mono eyebrow; there is no emoji; and `COLORS` is the palette above. (Before the redesign: 3 grey families, 13 distinct radii of which 8 off the scale, 18 shadow layers of which 13 coloured and 5 glows, 6 font stacks, 8 tracked-capital rules, 4 font files. After: 1 grey family, 5 radii, 4 shadow layers that are all the one neutral elevation, 2 font stacks, no tracked capitals, no font files.)
- `node docs/brand/screens.mjs` writes every surface, light and dark, to `screens/`: `panel-first-run`, `panel-agents-empty`, `panel-agents`, `panel-ask-empty`, `panel-settings`, `panel-settings-error`, `panel-run`, `panel-run-failed`, `panel-run-details`, `permission`, `welcome`, `overlay-handoff` (the ask card, with the page ring in its waiting state), plus `overlay-mid-action` and `overlay-colours`. It uses the throwaway test browser only; the first-run card is the real element shown over a connected browser.
