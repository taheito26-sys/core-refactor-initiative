# Video references

Videos the owner sent, what they show, and what the app took from each. See CLAUDE.md section 19.

## "Tiny Taps: 30 little moments that make an app feel good"

Instagram reel `DhZtdYbgEjF` by uiximran, posted 2026-12-25, 12 seconds. A grid of 30 small animated
interactions on a light background with a red accent.

| Moment | In this app |
| --- | --- |
| Pull to refresh | added: both portals |
| Hold to confirm | added: delete order, deal, batch |
| Slide to unlock | added as slide to approve: order approvals |
| Done! | added: tick with a burst on success messages |
| Day / Night (springy switch) | added: every switch |
| Tab bar | added: the active icon pops |
| React | added: chat reactions pop in |
| Undo | added: the icon turns when pressed |
| Zoom | added: the icon grows when pressed |
| Count up | added: figures on Orders, Stock, Cash and Net position |
| Toast, Typing, Accordion, Drop a file, Swipe away, Show password | already present |
| Passcode, Rate it, Voice note, Dial, Fast charge, Drag to sort, Pick a color, Face scan, Pick a date, Add a tag, Compare, Flip card, Join Wi-Fi, Price range | not added: most would need a new feature or screen; ask before building one |

## "Messy to clean: 5 spacing rules"

Instagram reel `Dgig3Y7J2PI` by ale.uiux, 38 seconds. One booking screen is fixed step by step. It first shows that
adding more space everywhere makes it worse, then applies five rules with the same content and colours.

| Rule | In this app (`src/styles/spacing.css`) |
| --- | --- |
| One scale: 8, 16, 24 | tokens `--sp-1`, `--sp-2`, `--sp-3`, used by the shared page rules |
| 8 inside a group, 24 between groups | page sections 24 apart; tiles and tabs 8 apart |
| One margin, everything starts on one line | 16 on every page inside the merchant shell |
| Equal padding on every side of a card | 16 for cards, 8 for small tiles |
| Buttons 48 tall, 8 apart | main buttons, tabs and search on phones |

Not covered: spacing inside individual dialogs, rows and forms still uses each page's own values.
