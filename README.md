# token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/zxu756/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/zxu756/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar: it reads a sealed DefiLlama snapshot of 758 protocols, ranks the 197 that record no token by what their launch would be worth, and writes an offline dashboard with a detail view and a farm plan for each one.

- **Value model fitted and tested on the snapshot itself.** A Huber regression of ln(market cap) on ln(TVL) over the 119 protocols whose token already trades (exchanges left out), read at a launch TVL: TVL × carry (7-day growth kept for four weeks) × retention (time running with no token). Five-fold held-out error is ×3.4 for the curve against ×5.0 for one flat multiple; a category premium is tested on every run and left out because it does not lower that error. No protocol is named in the model.
- **Token odds.** A logistic model of which protocols record a token (size, age, chains, a missing listing date, 7-day growth), held-out AUC 0.77 and Brier 0.196 against 0.247 for a constant guess. The odds weigh each farm plan's payoff and never move a rank.
- **A page to work with.** Sort and filter the board, open any protocol's derivation and plan, compare up to four side by side, change the plan assumptions (user share, the value of your hour) and download the view as CSV. Every view is a link.
- **Every protocol accounted for.** Ranked (no token on record), trading, token recorded without a market cap, or set aside by the watchlist rule (exchanges, staked or bridged products, versioned deployments). All 40 watchlist protocols are on the board.
- **Farm plans with numbers.** A dated 30 to 60 day timeline of eight steps, each with its cash cost and your minutes, on the cheapest of a protocol's main chains: the expected value per $1,000 held at a stated 10% user share, the deposit that pays $25 an hour (Farm, Size up or Watch), the risk to size against with an exit trigger, and the net payoff if the token launches at the low end, the model value or the high end.
- **One model, run twice.** `dashboard/model.js` writes `board.json` from `main.ts` and rebuilds the same board in the page, which shows a checksum against `board.json`.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input path/to/snapshot.json
open out/dashboard/index.html
```

Node 22.18 or later, standard library only, no network. `tools/shoot.sh <snapshot.json>` rebuilds `out/` and retakes the four screenshots with headless Chrome (and Pillow, to shrink them). Implied values are a model's estimates, not prices, and nothing here is financial advice.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
