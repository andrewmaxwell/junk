# crochet

Crochet patterns for Andrew's friend Sydney, who doubts an AI can write a good one. The first is **Windfall**, a mosaic crochet scarf with six leaves. The deliverable is `windfall-scarf.pdf`. This isn't a homepage project (no README, on purpose).

Sydney is an intermediate crocheter and likes earthy, warm colors. Andrew said to surprise her on style.

## Commands

- `node build.js` renders the pictures, checks the written rows, and prints the PDF. `node build.js --no-images` skips the pictures, and `node build.js corner worn` renders only those two.
- `node check.js` checks the pattern alone and prints every row.

## How it fits together

- `pattern.js` is the source of truth: the half-leaf chart, the order of the leaves, and the code that turns the chart into stitches and words.
- `check.js` "crochets" the scarf from the words, following the stitch rules, and compares the result with the chart. `build.js` runs it on the text read back from the laid-out page, so what's printed is what's checked.
- `pattern.html`, `pattern.css` and `document.js` are the PDF's pages. Text that isn't rows (materials, border counts, finishing) is typed by hand in `pattern.html`, and nothing checks it.
- `render.html` and `render.js` draw the pictures stitch by stitch from `pattern.js`. `yarn.js` has the yarn's path in each stitch, `surface.js` has the flat and worn shapes (a small cloth simulation over a dress form), and `shots.js` lists the pictures and their labels.
- `browser.js` serves this folder and opens Chrome with the real GPU.

## Inset mosaic rules (what makes a chart workable)

- Each chart line is two rows in one color, right side then wrong side. Colors alternate every line.
- A cell in the line's color is worked. A cell in the other color is skipped, with as many chains as stitches skipped. (Some designers chain one more. HanJan's tutorial uses equal, and it keeps every row's count at 37.)
- The next line's color fills the skipped stitch with a long dc (mdc), three rows down, in front of both chains. So **a stitch can't be skipped on two lines in a row**: an off-color cell needs that same color directly above and below it.
- Keep skips to 3 or fewer so chains don't snag. That's why the background is speckled: a solid cream area would need long skips.
- Edge stitches are always worked.
- Rows are mirror images, so wrong-side rows read the same and left-handers need no changes.
- Reversing the line order keeps a chart valid. The second half of the scarf uses that, so the leaves point down at both ends.

## Numbers

- Gauge 17 sts and 20 rows = 4 in, DK yarn, 5 mm hook. Chosen from published DK mosaic patterns (16 to 19 sts, 18 to 22 rows). A chart cell is about 1.7 times as tall as it is wide.
- Yardage is an estimate: 1.8 in of yarn per sc, 3.2 in per mdc, 0.75 in per ch, plus border and fringe, then 15 to 20% extra. That gives about 330 yd cream, 104 rust, 75 each mustard and olive before the extra.
- Border: 41 on a short end (37 with 3 in each corner) and 242 on a long side (5 of every 6 row ends), so 566, then 574.
- **Nobody has crocheted it yet**, and the PDF says so. If Sydney makes it, put her real gauge and yarn use here and in `pattern.html`.
