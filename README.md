# Torn Stock Signals

A userscript for [Torn](https://www.torn.com) that shows Buy, Sell or Hold under each stock on the stock market page. It only reads Torn's official API. It never clicks, buys or sells; you make every trade yourself.

## What you see

- One line at the top saying what to do, such as "Sell ABC. Buy DEF or GHI."
- A strip under each stock with its signal and where the price sits in its 30-day range.
- Advice when you open a stock: how many shares to sell, what you'd get, and any bonus you'd lose.
- A Lock link, for stocks you keep for their bonus. Locked stocks get no signals.
- Your all-time flipping profit, losses and fees, with bonus income listed separately.

## The rule

- **Buy:** the price is in the bottom 20% of its 30-day range.
- **Sell:** you own it, the price is in the top 20%, and you'd make at least 1% after Torn's 0.1% sell fee.
- **Hold:** anything else.

Opening a Buy shows what the rule would have returned on that stock over the past year, next to buying once and keeping it.

The rule bets that prices bounce back. There is no stop-loss, so a stock that keeps falling keeps showing Buy. Past prices don't predict future ones.

## Install

1. Install a userscript manager such as [Tampermonkey](https://www.tampermonkey.net).
2. Open [the script](https://github.com/FreakSatsuma/torn-stock-signals/raw/main/torn-stock-signals.user.js) and confirm the install.
3. Open Torn's stock market and paste a **Limited Access** API key into the panel.

The first load takes about a minute while it fetches a year of prices. After that it does so once a day, and refreshes current prices every minute while the page is in view.

Written with Torn PDA in mind, but not tested there yet.

## Your API key and data

| | |
|---|---|
| Data storage | Only on your device, in your script manager |
| Data sharing | Nobody |
| Purpose of use | Competitive advantage: your own stock signals and profit totals |
| Key storage and sharing | Only on your device, sent only to api.torn.com |
| Key access level | Limited |

API calls used: `user/stocks`, `user/personalstats`, `torn/stocks`, `torn/{id}/stocks` and `torn/items`.

## Limits

- Torn's one-year chart has one price about every 44 hours, so short spikes and dips can be missed.
- Bonus items are priced at Torn's market value, which may differ from what you sell them for.
- Bonus income is recorded only when the stock page is open as you collect.

## Tests

`node test.js`
