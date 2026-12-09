# token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/zxu756/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/zxu756/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar: it reads a sealed DefiLlama snapshot of 758 protocols, ranks the 197 that record no token by what their launch would be worth, and writes an offline dashboard with a detail view and a farm plan for each one.

- **Value model fitted on the snapshot itself.** A least-squares line of ln(market cap) on ln(TVL) over the 119 protocols whose token already trades (exchanges left out), times a shrunk category premium, a 7-day momentum factor and a track-record factor for time running with no token. No protocol is named in the model.
- **Every protocol accounted for.** Ranked (no token on record), trading, token recorded without a market cap, or set aside by the watchlist rule (exchanges, staked or bridged products, versioned deployments). All 40 watchlist protocols are on the board.
- **Farm plans with numbers.** The cheapest of a protocol's main chains, capital sized to four times break-even, gas per transaction, a hold period by age, and the value per $1,000 held at a stated 10% user share.
- **One model, run twice.** `dashboard/model.js` writes `board.json` from `main.ts` and rebuilds the same board in the page, which shows a checksum against `board.json`.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input path/to/snapshot.json
open out/dashboard/index.html
```

Node 22.18 or later, standard library only, no network. `tools/shoot.sh <snapshot.json>` rebuilds `out/` and retakes the three screenshots with headless Chrome. Implied values are a model's estimates, not prices, and nothing here is financial advice.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
