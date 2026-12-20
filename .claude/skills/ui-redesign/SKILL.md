---
name: ui-redesign
description: Use when redesigning or restyling a web page, dashboard or app screen, when the user wants the cream sidebar design used before, or when a page looks wrong on a phone - tables cut off, buttons wrapping unevenly, tiny chart text, iPhone zooming on tap, "needs to be dynamic", "not good on iPhone", responsive or mobile sizing.
---

# UI redesign

A redesign is finished when every screen width has been measured and looked at from top to bottom, and the figures still match the old page.

If the `unslop:unslop` skill is installed, use it to find the direction and remove template looks; without it, this skill is enough. This skill adds the order of work, a ready design and the phone layout.

## Order of work

1. **Look at the live page** and list what is wrong with it.
2. **Draft before building.** Make standalone HTML drafts in the scratchpad with the page's real figures, at desktop and phone width. Offer two directions, and include one that keeps the product's current colours: a new layout in familiar colours is often what people pick. Stop until the user chooses.
3. **Build** on a branch. Change presentation only; keep the data logic, wording of caveats, credits and addresses.
4. **Compare every figure** with the old page: load both in jsdom with the same data, step through all the choices, and compare the numbers.
5. **Check all widths** with the script below, then read the screenshots.
6. **Show it running.** For a phone on the same Wi-Fi, give `http://<this computer's address>:<port>`. Ask before pushing or deploying.

## Check all widths

```bash
node <skill folder>/scripts/check-widths.mjs "<url>" --shots <scratchpad>/widths [--allow ".tabs"] [--dark]
```

It emulates 320 to 1440 px, turns the phone without a reload, and reports: page scrolling sideways, content cut off inside a wrapper, charts shrunk from another width, text under 11 px, controls under 44 px, and fields that make an iPhone zoom. Fix or explain every line. Use `--allow` only for things meant to be swiped, such as a row of tabs, and say which.

Then open **all** the 393 px screenshots (iPhone 16), not only the first, for uneven wrapping, repeated titles and long gaps. Chrome is not Safari: say so, and ask for a look on a real phone.

**"The page does not scroll sideways" proves nothing about tables.** A wrapper with `overflow-x: auto` keeps the page narrow while hiding most of its columns.

## Phone fixes

| Problem | Fix |
|---|---|
| Table cut off, up to about 6 columns | Let cells wrap, 13px text, 8px between columns, hide decorative columns |
| Table cut off, more columns | `.stack`: a block per row, each figure labelled from `data-label` |
| Short buttons wrap unevenly | Even grid: `repeat(auto-fit, minmax(80px, 1fr))` |
| Long buttons wrap unevenly | One row to swipe, running to the screen edge so a cut-off label shows there is more |
| Sidebar does not fit | Selects at the top and a folded list of section links, from 900px down so a phone on its side gets them too |
| Title repeated by the select | Style the select as the title; keep the `h1` for screen readers |
| iPhone zooms in on tap | Selects and inputs at 16px or more |
| Hard to tap | 44px high or more |
| Chart text tiny, or wrong after turning | Draw at the box's own width and redraw with a `ResizeObserver`; a window `resize` listener misses late layout |

## The design

`design.css` has the whole system and `example.html` shows each part in use. Copy what the page needs and replace the colours if the product has its own.

- **Surfaces:** cream page, white panels, hairlines. No shadows, gradients or pills.
- **One accent** marks the recommended thing, the selected control and focus. Everything else is grey.
- **Type:** serif for the `h1` only, system sans for the rest, monospace for key figures. Weights 400 and 500.
- **Answer rows:** subject, answer with a small note, a scale comparing all candidates, the key figure on the right.
- **Charts:** the recommended line in the accent, the others grey with different markers, names on the lines when there is room, and always a legend or table.
- **Housekeeping figures** go in one quiet line low on the page, not in cards at the top.

## Common mistakes

- Viewing one state at phone width. Check the fullest one, and the empty or "no answer" ones.
- Section links that change the address hash when the hash already stores the user's choices: scroll by script instead.
- Rebuilding controls on each click, which loses keyboard focus: update them in place.
- Trusting a redraw test run with Chrome's `--virtual-time-budget`: `ResizeObserver` may not fire there.
- Screenshots taken during a colour fade look broken: leave out transitions on load.
