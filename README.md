# Folio

Your portfolio on the Even Realities G2 Dashboard, for eToro accounts. A read-only widget: equity,
today's and open P/L, your biggest movers and your largest positions, in dollars and percent or in
percent only. Folio shows numbers only. It isn't financial advice and can't trade.

<p><img src="docs/sim/preview.jpg" alt="Card and Expanded previews: percentages only" width="520" /></p>

*(Previews on the phone page, drawn from an invented account in `fixtures/`.)*

## What it shows

**Percentages only.** Folio never shows an amount of money: amounts are used to compute the
percentages and are never sent to the glasses or the phone page.

**Card** (352×288, the default view):

```
P/L +9.15% · Cash 18.38%
CCash 1.45% · Real · 14:05
Position    P/L %    Today    Cash
NVDA        +31.8%   +2.40%
@Trader     +5.26%   +0.32%   15.4%
…your 7 largest holdings
```

- **P/L**: open P/L in % of the total invested. **Cash**: the account's available cash in % of equity.
- **CCash** (copy cash): only the free cash inside your copy portfolios, in % of equity (shown when you copy someone). Cash and CCash never overlap.
- **Cash column**: for each copied trader, the share of that copy portfolio held in cash.

**Expanded** (576×288): the same header in one line, then **every** holding as eToro's app groups
them: one row per instrument (all its positions together) and one row per copied trader (the copy
portfolio as a whole, never its thousands of positions), counted the way eToro does (its positions,
its cash and the trader's closed-position profit). 8 rows to a page; with more, the pages turn at
each refresh ("1/3").

**Fees** (what eToro reports; spreads are inside its prices and never reported, so not included):
- Card: **Fees %** = fees on all open positions (overnight fees net of dividends, ticket fees, taxes) in
  % of total invested. Expanded: a **Fees** column per holding, in % of what you put in (a copied
  trader: what you put into that copy).
- Phone page, **Check fees**: per copied trader the open fees and their parts (overnight, ticket, taxes,
  and eToro's own transaction-fee total to compare); and trades closed since your earliest copy started
  (at most 12 months): the number of trades and their fees, copied and your own. eToro's trade history
  has no copy id, so closed copied trades are one total for all copies. Read fresh on each tap
  (up to 15 pages of 200 trades), never stored.

Errors are one line ("Key rejected: check Folio"). When eToro is busy the widget keeps the last
good numbers with their time.

## Privacy and safety (the point of this design)

```
phone: Even app  ──HTTPS POST {keys in the body}──▶  er-server /folio  ──GET──▶  public-api.etoro.com
       (SDK local storage)                            in memory, one request          read endpoints only
```

- **Key permissions (Read only):** *User info* (for `/me`, the read-only check) and *Balance* for Real (and Demo if you use a Demo key) for the portfolio. Market data needs nothing extra.
- **Keys:** eToro's key screen shows a *Public key* (the API's `x-api-key`) and a *Private key* (the API's User Key, `x-user-key`, shown once). Folio needs both.
- **Your keys live only on your phone**, in the Even app's storage for Folio, because the widget
  refreshes while Folio is closed. The phone page never shows them again after saving.
- **Why a relay at all:** eToro's API sends no CORS headers (browser pages can't call it, the phone
  page included), and the Even app's widget fetch can't send eToro's key headers. So each refresh
  goes through a pass-through module, `folio`, on er-server.
- **The relay keeps nothing.** Keys and numbers exist inside one request: no cache, no database, no
  counters or usage stats, no per-user state, nothing logged per request. `/folio/health` says only
  that it is up. Keys travel in the POST body, never in a URL. `test/app.test.ts` checks that keys
  never appear in a response, header, log line or error, and that every refresh asks eToro again.
- **It only talks to eToro.** The outbound client allows GET to a short list of read endpoints
  (below) and nothing else (`server/etoro-client.ts`); `test/client.test.ts` fails on any other path, method, origin or
  query, and on any trading, transfer or watchlist path in the code.
- **Read-only keys only.** Before reading your portfolio, Folio reads `/api/v1/me` and refuses the
  key unless its scopes are listed and none is a write scope; a refused key is never saved on the
  phone. Folio never tries a write to find out.
- **A strangers' gate:** the private build carries an app key (never in this repo); the relay
  refuses requests without it.
- **The host:** er-server never reads, buffers or captures request bodies (raw bytes go straight to
  Folio's handler) and runs Folio with its per-request log line switched off (`logRequests: false`;
  no other module's lines carry an IP either). Its per-IP rate limiter (120/min) keeps the client
  address in memory for its token bucket only, never logged or stored. Render's edge may keep its
  own operational data under Render's policies, outside our control.

| eToro endpoint (GET) | Used for |
|---|---|
| `/api/v1/me` | display name, the read-only check |
| `/api/v1/trading/info/real/pnl` or `/demo/pnl` | positions, P/L, credit, orders, copy portfolios |
| `/api/v1/market-data/search?instrumentId=…&fields=instrumentId,internalSymbolFull,dailyPriceChange` | ticker and daily % change of the instruments you hold |
| `/api/v1/trading/info/{real,demo}/aggregate-portfolio?pnlLevel=None` | Check fees only: eToro's transaction-fee total per copy |
| `/api/v1/trading/info/trade/history` (Demo: `…/trade/demo/history`) | Check fees only: fees and count of closed trades |

## How the numbers are computed (`core/portfolio.ts`)

From eToro's guides, checked against their worked examples in `test/portfolio.test.ts`:

- **Available cash** = credit − (manual pending market orders + pending limit orders)
- **Total invested** = positions + copy positions + copy cash (available − closed profit) + pending orders + their external costs
- **Open P/L** = Σ position P/L + Σ copy position P/L + Σ copy closed-position profit; **P/L %** = open P/L ÷ total invested
- **Equity** = available cash + total invested + open P/L
- **Position P/L %** = its P/L ÷ its invested amount

**Today** (no eToro endpoint gives it for an account): for each position, the previous close is
implied by the instrument's daily change, `P0 = P1 ÷ (1 + daily%)`, where `P1` is the position's
current close rate. Today's P/L = `(P1 − P0) × units × direction × conversion rate`, or from the open
rate for positions opened in the last 24 hours. If units don't reproduce eToro's own P/L (a
leverage convention), the result is scaled to eToro's P/L. Today % = today ÷ (equity − today); a
position's today % = its today P/L ÷ its exposure at the previous close (so a short gains when the
price falls). The day's currency move of non-USD assets is not included.

## Refresh

The Even app polls the widget every 60 s (the minimum), and every poll gets fresh numbers (about
three eToro calls a minute, well inside eToro's limits). Expanded pages turn with the polls, once a
minute. Large eToro replies (copy portfolios with thousands of positions) are read and parsed one at
a time on the shared host and reduced at once to the few fields Folio uses.

## Development

```bash
npm install
npm test            # unit tests, offline (fixtures/: invented account in eToro's documented shapes)
npm run typecheck
npm run sim         # simulator: local relay on :8804 with a fake eToro, app on :5218, automation :9946
npm run qr          # Widget preview QR (dev server on :5218; widget requests go to the deployed relay)
npm run app-key     # creates .env FOLIO_APP_KEY if missing; prints only its SHA-256 for the relay
npm run er:pack     # er-pack/: the relay as Node 24 .ts files, no npm libraries
npm run er:host     # loads er-pack/ like er-server does and checks it
npm run pack        # private build folio-<version>.ehpk
```

In the fake eToro, user keys starting with `reject-key`, `busy-key`, `limit-key`, `write-key` or
`noscope-key` simulate a rejected key, an outage, rate limiting, a key with write permission and
a key whose scopes aren't listed.

## er-server module `folio`

`POST /folio/widget`, `POST /folio/test`, `GET /folio/health`. No database, no jobs, no libraries.
One environment variable, not secret: `ER_FOLIO_APP_KEY_SHA256` (`npm run app-key`).

## License

MIT, see [LICENSE](LICENSE).

## Acknowledgements

`core/glyphs.ts` is generated from [`@evenrealities/pretext`](https://www.npmjs.com/package/@evenrealities/pretext)
(MIT, © Even Realities). Folio is not affiliated with or endorsed by eToro.
