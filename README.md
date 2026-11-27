# token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/betterblueblue/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/betterblueblue/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A radar for token launches that have not happened yet. It reads a sealed snapshot of every
protocol DefiLlama tracks, finds the ones that still record no token and are not a wrapped or
staked product of one that trades, and ranks them by what their launch would be worth. Each row
opens into a detail view with the model's own inputs and a seven-step plan for farming it.

The scoring is one function of the snapshot's own figures, applied to every protocol the same
way: TVL times a base multiple, times a growth multiplier from the seven-day TVL change (clamped),
times a maturity multiplier from how long the protocol has run with no token, times a chain-breadth
multiplier from how many chains it is live on. No protocol name is special-cased. The early radar
below the $50M watchlist floor is held to the same eligibility rule as the watchlist itself, so
bridges, liquid-staking receipts, wrapped tokens and exchange products are left out even when their
TVL is large: those are tokens that already trade, not launches waiting to happen.

Implied value is this entry's own claim, never a price or a prediction: a model of what a launch
would be worth, built from the snapshot alone.

## Running it

```sh
# with the competition kit's sealed snapshot (input/snapshot.json in the kit)
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input /path/to/kit/input/snapshot.json

# then open the dashboard
open out/dashboard/index.html
```

Node 22 or later, standard library only, nothing to install. The program writes `out/board.json`
(the ranked board), `out/data.js` (the dashboard's data), `out/dashboard/` (the static page, no
network) and `out/dossier.json` (the summary the judge reads). It refuses a board that misses a
watchlist slug, or a screenshots/ directory with fewer than three images.

## What's in here

- `main.ts` — the entrypoint: reads the snapshot, writes the board, the data, the dashboard, the
  screenshots and the dossier.
- `lib/model.ts` — the radar-2 model, the eligibility rule, the farm plans and the board builder.
- `dashboard/` — the static page: `index.html`, `app.css`, `app.js`. It recomputes every row from
  the snapshot figures and checks the number `board.json` carries.
- `screenshots/` — the three required views: the board, a detail view, a filtered view.
- `vendor/makefun-board.ts` — make.fun's dashboard-dossier library, copied from the kit byte for byte.

---

<sub>Entered on [make.fun](https://make.fun/?ref=75k23xv8&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
