# Fcoused UI design guide

The dashboard is a work tool for shop owners, office staff and recruiters.
They come to it to check numbers, scan lists and act on one row. Every rule
below serves that: calm surfaces, clear hierarchy, colour only where it
means something.

## Foundations (all in `src/app/globals.css`, `src/app/layout.tsx`)

- **Colour.** Warm graphite neutrals: canvas `#131315`, surface `#18181b`,
  raised `#212125`, line `#2c2c31`. The brand gold (`--primary`, `#d6a84f`)
  is the one accent: the primary button, the active nav item and the
  selected tab underline. Nothing else is gold.
- **Status colours** carry meaning only: `success` done, `warning` needs a
  person, `destructive` failed or deleted, sky and violet only for order
  states. Never use a colour for decoration.
- **Type.** IBM Plex Sans for everything (Plex Sans Devanagari for Hindi),
  Plex Mono for IDs, phone numbers and codes. Weights 400, 500 and 600 only.
  Page title `text-2xl font-semibold tracking-tight`; section title
  `text-base font-semibold`; body `text-sm`; secondary `text-xs
  text-muted-foreground`. Numbers that line up use `tabular-nums`.
- **Radius.** `--radius` is 0.5rem: inputs and buttons `rounded-md` (6px),
  containers `rounded-md` or `rounded-lg`. `rounded-full` is for status dots
  and avatars only, never for buttons, badges or panels.
- **Text contrast.** Muted text is `#8f8f98` on the canvas (5.8:1).
  Don't go dimmer, and don't put muted text on raised surfaces in tiny sizes.

## Colour palette

All text pairs below are at least 4.5:1 on the canvas, card and raised surfaces
(checked; text 15.9:1, muted 5.8:1 on the canvas).

| Token | Value | Use |
|---|---|---|
| `--gq-sidebar` | `#0e0e10` | sidebar |
| `--gq-canvas` (`--background`) | `#131315` | page background |
| `--gq-surface` (`--card`) | `#18181b` | cards, table headers, popovers |
| `--gq-raised` | `#212125` | selected tab, chips, skeletons |
| `--gq-hover` (`--accent`) | `#25252a` | hover in menus and on ghost/outline buttons |
| `--gq-line` (`--border`) | `#2c2c31` | hairlines and dividers |
| `--gq-line-strong` (`--input`) | `#3a3a41` | form-field borders |
| `--gq-text` | `#ededef` | main text |
| `--gq-secondary-text` | `#b4b4bb` | row content, secondary values |
| `--gq-muted-text` | `#8f8f98` | labels, hints, metadata |
| `--gq-action` (`--primary`) | `#d6a84f` | the one primary button, active nav, selected underline |
| `--gq-selected` (`--sidebar-accent`) | `#2a2419` | active sidebar item only |
| `--gq-success` | `#3fbf8f` | done, connected, on the menu |
| `--gq-warning` | `#f0883e` (orange) | needs a person; a different hue from the gold so warnings never look like buttons |
| `--gq-error` (`--destructive`) | `#ef6b6b` | failed, overdue, delete |
| `--chart-1..5` | gold, `#3fbf8f`, `#5aa9e6`, `#a78bfa`, `#ef6b6b` | chart series, in that order |

Badges are tinted (`bg-*/10`, `border-*/30`, coloured text), never solid fills.

## Light theme

The app follows the choice in the account menu (Light, Dark, Same as device;
dark is the default). Light tokens live in `:root`, dark ones in `.dark`.

| Token | Light value | Note |
|---|---|---|
| canvas / card / raised | `#f7f7f5` / `#ffffff` / `#efefec` | |
| line / input border | `#e4e4e0` / `#cfcfc9` | |
| text / secondary / muted | `#1a1a1d` / `#45454c` / `#686870` | muted 5.2:1 |
| primary (buttons) | `#d6a84f` with `#17130b` text | 8.4:1 |
| `text-brand` (gold text, links) | `#8a6212` | bright gold on white is only 2.2:1 |
| success / warning / error | `#167a55` / `#a54a06` / `#c62f2f` | all at least 4.5:1 on white |

Rules: use `text-brand` for gold text, never `text-primary` (that is the
button fill). Tailwind palette colours need a pair, e.g.
`text-sky-700 dark:text-sky-400`. The logo has a `-light.png` copy with a
dark tagline; `BrandLogo` swaps them.

## Home dashboard

Order of rows: headline numbers, then what needs a person today, then trends,
then recent activity.

- **Headline cards** (`KpiCard`): four equal cards, fixed 148px tall, each
  with label, value, change against the previous period of the same length,
  and a sparkline. Green when the change is good, red when bad (for "missed or
  failed", lower is good).
- **Rows share one height.** The wide panel (2 of 3 columns) and the narrow
  panel beside it have the same fixed height; long lists scroll inside.
- **Daily counts are bars**, never smoothed lines: a curve invents values
  between days.

## Layout

- The sidebar sits flush to the window edge with a hairline border: no
  floating dock, glow or shadow.
- A page is a header (title, one-line description, at most two actions) and
  then the content. No hero banners and no welcome chips.
- Put filters as **underline tabs** (selected = foreground text plus a 2px
  gold underline) above a search and select row. No gold pill segmented
  controls.
- Show summary numbers **inline** ("6 open | 2 need a check") or in one
  plain row. Don't make a card per number with an icon in the corner.
- Use cards only for content that is a unit (a profile section, a dialog).
  Lists are tables or divided rows inside one bordered container.

## Tables and lists

- The header is sentence case, `text-xs font-medium text-muted-foreground`,
  not uppercase with letter-spacing.
- A row needing attention gets a 2px `warning` left border and a short
  "Needs a check" note, not a pill badge.
- An inline status is a dot plus a label in a borderless select; the border
  shows on hover.
- Click the row to open it. Keep row actions to one control.

## Words

- Write plain, specific labels: "Needs a check", "New order", "Taken on
  calls by Riya". Avoid marketing lines ("Smarter outreach, better
  outcomes") and section labels like "QUICK ACTIONS".
- An empty state is one sentence saying what will appear and how to get it,
  with no big icon tile. A filtered-empty state says how to widen the filter.

## Don'ts (what makes a screen look generated)

- Uppercase tracked eyebrows over every block.
- An icon in a tinted rounded square next to every heading or stat.
- A grid of identical cards with arrow icons as navigation.
- Gold or gradient fills on anything but the one primary action.
- Several badges in one row; more than one accent colour on a screen.
