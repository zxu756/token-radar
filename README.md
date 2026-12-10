# token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/zxu756/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/zxu756/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar: it reads a sealed DefiLlama snapshot of 758 protocols, ranks the 198 that record no token by implied value (launch value × token odds), and writes an offline dashboard with a detail view and a farm plan for each one.

- **Implied value = value if it launches × token odds, both fitted on the snapshot itself, every term tested twice.** Each model starts from a baseline and adds candidate terms in a fixed order; a term stays only if it lowers the held-out error both 5-fold and walk-forward (fit on the peers DefiLlama listed first, test on the newer ones), and each list ends with a placebo. The value if it launches is a Huber regression of ln(market cap) over the 119 protocols whose token already trades (exchanges left out): the size curve on ln(TVL) passes (median miss ×3.41 five-fold and ×2.19 walk-forward, against ×5.13 and ×4.23 for a flat multiple); 7-day growth, category, days listed, chain count and the placebo do not. The odds are a logistic fit of which protocols record a token, fitted on the 348 with no sibling token (a protocol whose name starts with the same word that records one: a family token is not a launch of its own) and trying the brief's three signals first: 7-day growth and years with no token pass on the Brier score (0.176 five-fold, 0.178 walk-forward; AUC 0.80 and 0.70); TVL, category, chain count and the placebo do not. Seven ranked protocols have a sibling token and are tagged. The printed P25–P75 and P10–P90 bands are quantiles of held-out errors, and the page reports how often each holds on peers it was built without (50% band: 51% five-fold, 54% walk-forward; 80% band: 77% and 66%). Every row carries its rank range: the middle 90 of 100 bootstrap refits of both fits. No protocol is named in the model.
- **A page to work with.** Sort and filter the board, open any protocol's derivation and plan, compare up to four side by side, change the plan assumptions (user share, the value of your hour), download the view as CSV, and drive it from the keyboard (/ search, Enter, c compare, Esc). Every view is a link.
- **Every protocol accounted for, evidence first.** The board opens with six readings (out-of-sample miss, band honesty, odds Brier, terms kept, plans worth farming, watchlist coverage), a check strip recomputed on every load, a ledger putting each of the 758 protocols in exactly one group (ranked, trading, token recorded without a market cap, or set aside by the watchlist rule as an exchange, a staked or bridged product, or a versioned deployment), and the three test tables. All 40 watchlist protocols are on the board.
- **Farm plans with numbers.** A 45-day timeline of eight steps on calendar dates from the snapshot day, each with its cash cost and your minutes, on the cheapest of a protocol's main chains: the expected value per $1,000 held at a stated 10% user share, the deposit that pays $25 an hour (Farm, Size up or Watch), the risk to size against with an exit trigger, and the net payoff after gas and bridging if the token launches at the low end, the model value or the high end. The deposit is rounded up so it always covers what the hourly rate needs.
- **One model, run twice.** `dashboard/model.js` writes `board.json` from `main.ts` and rebuilds the same board in the page, which shows a checksum against `board.json`.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input path/to/snapshot.json
open out/dashboard/index.html
```

Node 22.18 or later, standard library only, no network. `tools/shoot.sh <snapshot.json>` rebuilds `out/` and retakes the four screenshots with headless Chrome (and Pillow, to shrink them). Implied values are a model's estimates, not prices, and nothing here is financial advice.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
