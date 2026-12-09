# token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/zxu756/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/zxu756/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar: it reads a sealed DefiLlama snapshot of 758 protocols, ranks the 197 that record no token by what their launch would be worth, and writes an offline dashboard with a detail view and a farm plan for each one.

- **Implied value = value if it launches × token odds, both fitted on the snapshot itself.** The value if it launches is a Huber regression of ln(market cap) on ln(TVL) over the 119 protocols whose token already trades (exchanges left out), read at TVL × carry (7-day growth compounded for two more weeks). Its error is ×3.4 five-fold and ×2.2 walk-forward (fit on peers listed before 2024-08-22, test on the rest), against ×5.0 and ×4.8 for one flat multiple; a category premium is tested every run and left out. The odds are a logistic fit of which protocols record a token, whose terms are each kept only if dropping them lowers the held-out AUC (kept: TVL, days with no token, a missing listing date, 7-day growth; dropped: chains and category, whose rates are estimated inside each training fold), AUC 0.77 and Brier 0.196. Every row carries its rank range over 100 bootstrap refits of both fits. No protocol is named in the model.
- **A page to work with.** Sort and filter the board, open any protocol's derivation and plan, compare up to four side by side, pin protocols, change the plan assumptions (user share, the value of your hour), download the view as CSV, and drive it from the keyboard (/ search, j and k, Enter, c compare, p pin). Every view is a link.
- **Every protocol accounted for.** Ranked (no token on record), trading, token recorded without a market cap, or set aside by the watchlist rule (exchanges, staked or bridged products, versioned deployments). All 40 watchlist protocols are on the board.
- **Farm plans with numbers.** A 30 to 60 day timeline of eight steps on calendar dates from the snapshot day, each with its cash cost and your minutes, on the cheapest of a protocol's main chains: the expected value per $1,000 held at a stated 10% user share, the deposit that pays $25 an hour (Farm, Size up or Watch), the risk to size against with an exit trigger, and the net payoff after gas and bridging if the token launches at the low end, the model value or the high end. The deposit is rounded up so it always covers what the hourly rate needs.
- **One model, run twice.** `dashboard/model.js` writes `board.json` from `main.ts` and rebuilds the same board in the page, which shows a checksum against `board.json`.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input path/to/snapshot.json
open out/dashboard/index.html
```

Node 22.18 or later, standard library only, no network. `tools/shoot.sh <snapshot.json>` rebuilds `out/` and retakes the four screenshots with headless Chrome (and Pillow, to shrink them). Implied values are a model's estimates, not prices, and nothing here is financial advice.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
