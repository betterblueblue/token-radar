# token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/betterblueblue/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/betterblueblue/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar: it reads a sealed snapshot of every protocol DefiLlama tracks, works out which ones still record no token and are not a wrapped or staked product of one that trades, ranks them by what their launch would be worth, and shows a board, a detail view for each protocol, and the steps to farm it.

The model (radar-2) scores every protocol with one function of the snapshot's own figures: TVL times a base multiple, times a growth multiplier (seven-day TVL change, clamped), times a maturity multiplier (how long it has run with no token), times a chain-breadth multiplier (how many chains it is live on). No protocol name is special-cased. The early radar below the $50M watchlist floor is held to the same eligibility rule as the watchlist itself, so bridges, liquid-staking receipts, wrapped tokens and exchange products are left out even when their TVL is large: those are tokens that already trade, not launches waiting to happen.

Implied value is the entry's own claim, never a price or a prediction: a model of what a launch would be worth, built from the snapshot alone.

## Run it

```sh
# with the competition kit's sealed snapshot (input/snapshot.json in the kit)
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input /path/to/kit/input/snapshot.json

# then open the dashboard
open out/dashboard/index.html
```

Node 22 or later, standard library only, no install. The program writes `out/board.json` (the ranked board), `out/data.js` (the dashboard's data), `out/dashboard/` (the static page, no network) and `out/dossier.json` (the summary the judge reads). It refuses a board that misses a watchlist slug, or a screenshots/ directory with fewer than three images.

## Layout

- `main.ts` — the entrypoint: reads the snapshot, writes the board, the data, the dashboard, the screenshots and the dossier.
- `lib/model.ts` — the radar-2 model, the eligibility rule, the farm plans, the board builder.
- `dashboard/` — the static page: `index.html`, `app.css`, `app.js`. It recomputes every row from the snapshot figures and checks the number `board.json` carries.
- `screenshots/` — the three required views: the board, a detail view, a filtered view.
- `vendor/makefun-board.ts` — make.fun's dashboard-dossier library, copied from the kit byte for byte.

---

<sub>Entered on [make.fun](https://make.fun/?ref=75k23xv8&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
