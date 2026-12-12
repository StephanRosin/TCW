# TCW design (C1b)

One look for every TCW app: public Spielbetrieb site, Waidcup, Helferpunkte, central admin.
Tokens, fonts and the theme logic live in `packages/ui-tokens`; this page says how to use them.
Decided with the club on 06.12.2026 (Coral palette, Platztafel typography).

## Principles

1. **One system.** The same header, tabs, buttons, tables, cards and badges look the same in every app.
   An app may add its own components, built from the same tokens.
2. **Calm and legible.** Glass panes, light (hell) or navy (dunkel), navy text, coral only as an accent.
   Legibility wins over transparency: text on a pane holds 4.5:1 at its worst spot over the photo.
3. **The court is the scene.** Every app shows the court photo behind the header and the first panes; it
   fades into a calm surface further down (see Glass).
4. **Accessible.** Body text at least 4.5:1, large text and UI parts 3:1, visible focus ring
   (`--color-focus`, 2–3 px outline, offset 2 px), touch targets at least 44 px on mobile,
   `prefers-reduced-motion` respected (the tokens set durations to 0).

## Palette

| Token | Value | Use |
|---|---|---|
| `--tcw-navy` | #14254a | main colour: text and headings (light), surfaces (dark) |
| `--tcw-blue` (Soft Blue) | #8fb4e3 | lines, fills, text **only on navy** |
| `--tcw-tint` | #eef4fb | soft surfaces, button fill (light) |
| `--tcw-line` | #c9daf1 | borders, separators |
| `--tcw-coral` | #f26b4a | accent: active tab bar, icons, arrows, highlights, focus |
| `--tcw-coral-text` | #a83b1b | coral as text on light surfaces (6.3:1 on white, ≥ 4.5:1 on glass) |

Rules:
- Soft Blue, tint and line are **never text on white**.
- Coral on white is 3:1: never body text; fine for icons, borders, bars and display text ≥ 24 px.
- **No white text on coral.**
- Apps use the semantic `--color-*` tokens (see `tokens.css`), never palette values or literal colours.
  Literal colours in app CSS are a review finding, except the exceptions below.

## Themes

Two themes, switched by `data-theme` on `<html>`: **hell** (default when the system is light) and
**dunkel**. Logic: `@tcw/ui-tokens` (`getStoredTheme`, `applyTheme`, `THEMES`), key `tcw-theme` in a
cookie on `sterostxc.ch` that every TCW app shares (`src/prefs.ts`, localStorage as fallback); the
language (`tcw_language`) is stored the same way, so a choice in one app holds in all of them. Old values (club, nacht, sand, wald, schiefer, night) map onto the two. Every app has the
same switch: two buttons "Hell" / "Dunkel" (or a single toggle labelled with the target), placed in the
header next to the language switch where there is one.

- **Hell:** court photo fading into a light sky blue (`--color-scene-bg`), light glass header and panes,
  navy text, coral accents.
- **Dunkel:** the same photo, darker, fading into deep navy; navy glass, light text, soft-blue links,
  coral accents. Primary buttons become soft blue with navy text.

## Glass

Decided 12.12.2026 from the reference `TCW-UI-Review/Glas/index.html`. Glass is the only look, in both
themes; there is no switch for it.

- **Scene:** `<body class="tcw-scene">` (rules in `@tcw/ui-tokens/components.css`). The photo
  (`/bg-home.jpg`, shipped by each app) scrolls with the page, is darkened on the left top under the page
  title and fades out; below it clay and sky tints with two faint court lines. An app may show its own
  photos as the scene (Waidcup welcome: the two slides) and set `--scene-photo: none`.
- **Header:** floats: inset from the sides, round corners, `--glass-header-bg`, lit edge. Below 68rem it
  keeps the second row; only that row stays in view when scrolling. Menus in the header are opaque
  (`--color-surface`): a menu inside a blurred header cannot blur the page itself.
- **Panes:** few and big. `--glass-bg`, 1 px `--glass-border`, `--glass-radius` (23 px, 19 px on phones),
  `--glass-shadow`, `--glass-blur` (25 px, 155 % saturation). Rows, fields, tables and cards inside a pane
  get no blur of their own; separators use `--glass-line`. Work views without a title of their own put all
  content in one pane (`.glass-pane`), so no label stands on the photo.
- **On the photo:** page title, season and date in `--color-on-photo` with `--photo-text-shadow`. Buttons
  and switches there use `--photo-glass-*` (white text on dark glass; the first or selected one opaque white
  with navy text).
- **Strong pane:** the next helper event on the start page uses `--glass-strong-bg` (navy in both themes).
- **Dialogs, menus, sticky table heads:** opaque or `--glass-solid`, never see-through.
- **Fallbacks:** without `backdrop-filter` and with `prefers-reduced-transparency` the panes become opaque.

## Typography

- Titles, tabs, table headers, numbers, badges: **Barlow Condensed** (`--font-title`), 600–700,
  uppercase with letter-spacing 0.04–0.12em for small labels, normal case for big headings.
- Running text, table cells, forms: **Barlow** (`--font-body`), 400–700, 16–17 px base, line-height 1.5.
  Same family as the titles, wide instead of condensed; no serif font anywhere.
- Numbers in tables: `--font-numeric` with `font-variant-numeric: tabular-nums`, right aligned.
- Import `@tcw/ui-tokens/fonts.css` once per app; remove the old self-hosted fonts the app no longer uses.

## Components

Shared classes in `@tcw/ui-tokens/components.css` (import after `tokens.css`): `.tcw-theme-switch`
and `.tcw-btn` (`--primary`, `--danger`, `--arrow`, `__icon`) plus the global focus ring. Use them, or
keep an app's class names and copy their declarations exactly; both must render identically.

- **Header:** floating glass (see Glass), club logo and name left, language code and theme icon right.
  The public apps use `CompactHeader` and `@tcw/shared/styles/compact.css`. On phones links move
  into a disclosure. The page title and season sit above the content with a segmented control
  for the team or event filters. Spielbetrieb and Waidcup pass `SectionTabs` to `CompactHeader` as
  `nav`: on screens wider than 68rem the sections sit in the header row and the whole header sticks;
  below that they form a second row with three shortcuts and a menu, and only that row sticks. The
  header links then move into the menu. Spielbetrieb groups sections into menus (Interclub, Spieler)
  so the row fits. CM uses the same layout in plain HTML.
- **Tabs / navigation:** text in `--color-text-muted`, active tab `--color-text` with a 3 px coral bar
  (`--color-tab-active`) underneath; hover changes text colour only.
- **Buttons (variant C):** `--color-btn-bg` fill, 1 px `--color-btn-border`, `--color-btn-text`,
  `--radius-sm`, icon or arrow (→) in `--color-btn-icon`. Primary action: `--color-btn-primary-bg` /
  `--color-btn-primary-text`. Danger: `--color-danger` text and border on the normal fill.
  Link buttons (Kontakt, WhatsApp, Stadt Zürich, Parkkarte …) are variant C in every app, icons in navy
  (light) / tint (dark), never white on colour.
- **Cards / panels:** big surfaces are glass panes (see Glass); cards inside a pane use `--color-surface`,
  1 px `--color-border`, `--radius`, no shadow.
- **Tables:** header row `--color-surface-2` with navy Barlow Condensed uppercase labels, rows separated
  by `--color-border`, own club rows `--color-own-row`, numbers right aligned.
- **Badges / chips:** `--color-surface-2` fill, `--color-text` label in Barlow Condensed; status badges use
  the status tokens (`--color-success`/`-bg`, `--color-danger`/`-bg`, `--color-warning`/`-bg`).
- **Messages:** success/error/warning boxes with the `-bg` token and a 3 px left border in the status colour.
- **Team photos** have their own space above the roster. Keep names and ranks on a solid surface.
- **Text on photos** (page titles over the scene, webcam): the scene darkens the title area; elsewhere
  `--photo-scrim` (gradient) or `--color-scrim` / `--color-scrim-strong` (solid) under the text,
  `--color-on-photo` for the text, in both themes.
- **Media frames** (lightbox, webcam, 3D tour): `--color-media-bg`, dark in both themes.
- **Highlights** (search hits, marked cells): `--color-highlight-bg`.
- **Forms:** inputs `--color-surface`, 1 px `--color-input-border` (3:1), `--radius-sm`, focus ring `--color-focus`.

## Motion

Only `--dur-fast`/`--dur` with `--ease`, for hover, focus and small reveals. No bouncing or looping
animation on content. Existing purposeful animations (e.g. Helferpunkte balls) may stay.

## Exceptions

- **Helferpunkte:** the clay court (red sand `#b5482a`) and the yellow ball (`#d8ec3f`) stay as the
  ranking graphic; everything around it (header, text, buttons, tables) uses the tokens.
- **Waidcup kiosk ball and trophies:** the tennis ball graphic keeps the ball yellow, the trophies gold and
  silver; the copy-to-email table in Order of Play keeps literal colours because mail clients ignore CSS variables.
- **Waidcup 3D tour:** the WebGL scene keeps its own colours; the UI around it uses the tokens.
- **Charts / brackets:** may use the palette directly where a series needs a colour, with a comment.

## Per app

| App | Where | Notes |
|---|---|---|
| Spielbetrieb (public) | `packages/shared/src/styles/app.css`, `packages/tournament-ui`, `products/spielbetrieb/web` | replaces the six old themes with hell/dunkel; `app.css` is shared with Waidcup |
| Waidcup | `products/waidcup/web/src/styles/waidcup.css`, its components | builds on `app.css`; buttons identical to the TCW site |
| Helferpunkte | `products/helferpunkte/web/src/helfer.css` | Platztafel typography already; colours to tokens, keep court and ball |
| Admin | `products/admin/web/src/index.css` | floating glass header and tabs; work area on the calm line drawing |
| Helfer | `products/helfer/web/src/helfer.css` | event list as one glass pane |
| Clubmeisterschaft | separate repo `cm-platz`, `public/style.css` | copies of `tokens.css`/`components.css` in `public/tcw/` |
