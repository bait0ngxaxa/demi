# Thai name line break — Personal Home greeting (2026-12-13)

Evidence for the DESIGN.md **Person-Name Rule**: a person's name never breaks inside a word.

## Problem

A patient reported (Android LIFF) that the Personal Home hero read "สวัสดี, สุร" / "ชัย ทองอยู่". Thai has no spaces
between words, so the browser breaks Thai text by dictionary; the given name "สุรชัย" is not in it and was cut at a
syllable. The `<h1>` also used `text-balance`, which moves the break toward the middle of the heading, into the name.

## Method

`check.mjs` renders the real `HomeHero` markup (`before.html` = `main` at `9491539`: one string title with
`text-balance`; `after.html` = this change: greeting, ", ", then `PersonNameText`) inside the app's mobile gutter
(`px-4`), with the real Tailwind CSS compiled from `app/globals.css` and the Noto Sans Thai faces of a local
`next build`, in Chrome (Playwright 1.58.2). Name: given name "สุรชัย", family name "ทองอยู่".

It measures each rendered line of the `<h1>` from per-character boxes, and for the after state asserts that every
`[data-person-name-part]` is laid out on exactly one line. "Text 115%" raises the root font size by 15 %, as Android's
larger-text setting does in a WebView; it reproduces the reported break at 360 px.

```text
node docs/verification/thai-name-line-break/check.mjs <repo> <out-dir with before.html and after.html> <playwright/index.mjs>
```

## Result

| State | Text | 320 px | 360 px | 390 px |
| --- | --- | --- | --- | --- |
| before | 100 % | สวัสดี, สุร / ชัย ทองอยู่ | one line | one line |
| before | 115 % | สวัสดี, สุร / ชัย ทองอยู่ | **สวัสดี, สุร / ชัย ทองอยู่** | one line |
| after | 100 % | สวัสดี, สุรชัย / ทองอยู่ | one line | one line |
| after | 115 % | สวัสดี, สุรชัย / ทองอยู่ | สวัสดี, สุรชัย / ทองอยู่ | one line |

After the change no line starts or ends inside a name part. Screenshots: `before-<width>[-text115].png` and
`after-<width>[-text115].png` (hero section, device scale 2).

The full Home layout audit (`npm run test:mobile:layout -- --home`, CI `visual-regression.yml`) now also asserts on
every Personal Home capture that each greeting name part is one line; its fixture patient is "สมชาย ตรวจหน้าจอ".
