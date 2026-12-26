# Sri Yantra

A phone game that teaches you to draw the Sri Yantra (Sri Chakra) in the traditional order, then walk its nine enclosures (the navavarana) from the outside in, as in worship.

**Get the game:** [fourier18.github.io/sri-yantra-build-001](https://fourier18.github.io/sri-yantra-build-001/), with a Play button and install steps for Android and iPhone/iPad. Once installed it works offline.

**Play in the browser:** [app.html](https://fourier18.github.io/sri-yantra-build-001/app.html)

## Privacy

No user information is retained. The game has no accounts, ads, analytics, trackers or cookies, and sends nothing over the internet. Progress and settings are saved only on your own device. A strict Content-Security-Policy stops the pages from loading code from anywhere else. GitHub Pages, which hosts the site, keeps its own visitor logs (see the [GitHub privacy statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement)).

## How to play

### Part 1: Draw the yantra

1. Tap the glowing centre. The vertical axis and a circle appear as reference guides only.
2. Drag each of the nine lines onto its dashed guide, or use **Up** and **Down**, then **Place line**. Each line shows its traditional mark on the diameter's 48 parts.
3. Join the ends of each line to its tip point: drag the tip up or down and let go, or press **Join here**. Five triangles point down (Shakti) and four point up (Shiva).
4. Tap the five glowing rings of the 43 small triangles: 14, 10, 10, 8 and 1.
5. Tap the dashed petals to open the lotus of eight petals, then the lotus of sixteen.
6. Draw the three circles: tap when the moving circle meets the dashed one, or press **Draw now**.
7. Draw the three lines of the bhupura, the earth square, the same way.
8. Open the four gates of the bhupura: tap each glowing gate, or press its **Open** button.
9. Place the bindu last: tap the centre of the smallest triangle, or press **Place the bindu**.

### Part 2: The worship journey

Press **Begin the worship journey** and go inward from the bhupura to the bindu. Each enclosure shows its name, meaning, shape, presiding Chakreshvari and its class of yoginis.

Every step has a labelled button, so nothing depends on dragging or timing alone. **Hint**, **Learn** (with the sources the game is built on) and **Settings** (music, sound effects, vibration, reduced motion) are always on screen. Your progress is saved on the device.

The music is original and made live in code: raga Bhupali with tanpura drone, tabla, a plucked lead, temple bells and an Om drone. An instrument joins as each part of the yantra is drawn.

## Run it yourself

Needs [Node.js](https://nodejs.org/). From the repo folder:

```
node build.js
```

That writes two things:

- `dist/index.html`: the whole game in one file. Open it in a browser.
- `docs/`: the GitHub Pages site (install page, installable offline app, service worker). Serve it from any web server.

### Security tests

```
npm install
npm test
```

`tests/static.mjs` checks the code and the built site: no unsafe HTML writes, no eval, no network calls, nothing loaded from other sites, a strict Content-Security-Policy, saved data checked before use, and no secrets in the repo. `tests/browser.mjs` runs the site in headless Chrome at phone sizes: every request stays on the site, injected code is blocked, tampered saves can't inject or break the game, the app is installable and plays offline.

## Credits

Triangle geometry adapted from [Sri Yantra: mathematical construction](https://texample.net/sri-yantra/) on texample.net (CC BY-SA 4.0). Font: [Fredoka](https://github.com/hafontia/Fredoka-One) (SIL Open Font License, included in `fonts/`).
