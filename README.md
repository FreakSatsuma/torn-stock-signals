# Torn Stock Signals

A userscript for [Torn](https://www.torn.com) that shows Buy, Sell or Hold under each stock on the stock market page. It only reads Torn's official API. It never buys or sells; you make every trade yourself.

## What you see

- One line at the top saying what to do, such as "Sell ABC. Buy DEF or GHI."
- A strip under each stock with its signal and where the price sits in its 30-day range.
- Advice when you open a stock: how many shares to sell, what you'd get, and any bonus you'd lose.
- An amount box in each of Torn's Buy and Sell sections, left out if Torn Tools already adds one. Type 100k and it fills in the number of shares; you still press Buy or Sell. Selling is rounded up, so you get at least that much after the fee.
- A Lock link, for stocks you keep for their bonus. Locked stocks get no signals.
- Settings to change or remove your API key, hide locked stocks from Torn's list, set the minimum profit for Sell, and add bonuses you collected before installing.
- Your all-time flipping profit, losses and fees, with bonus income listed separately.

## The rule

- **Buy:** the price is in the bottom 20% of its 30-day range.
- **Sell:** you own it, the price is in the top 20%, and you'd make at least 1% after Torn's 0.1% sell fee. You can change the 1% in Settings.
- **Hold:** anything else.

Opening a Buy shows what the rule would have returned on that stock over the past year, next to buying once and keeping it.

The rule bets that prices bounce back. There is no stop-loss, so a stock that keeps falling keeps showing Buy. Past prices don't predict future ones.

## Install

1. Install a userscript manager such as [Tampermonkey](https://www.tampermonkey.net).
2. Install it from [Greasy Fork](https://greasyfork.org/en/scripts/613180-torn-stock-signals).
3. Open Torn's stock market and paste a **Limited Access** API key into the panel.

The first load takes about a minute while it fetches a year of prices. After that it does so once a day, and refreshes current prices every minute while the page is in view.

### Torn PDA

Add the script in PDA's userscript settings. It uses the API key already set in PDA, so there's nothing to paste. It has been tested with PDA's script handler, but not yet in the app itself.

## Your API key and data

| | |
|---|---|
| Data storage | Only on your device |
| Data sharing | Nobody |
| Purpose of use | Competitive advantage: your own stock signals and profit totals |
| Key storage and sharing | Only on your device, sent only to api.torn.com |
| Key access level | Limited |

**Optional import:** to add up bonuses from before you installed the script, Settings can read your stock bonus logs once. That needs a **Full Access** key, which isn't saved and is sent only to api.torn.com. Only the total is kept. You can delete the key in Torn afterwards.

The script contains no API key. Everyone who installs it uses their own, and it sends nothing to the author.

In a browser, your script manager stores the data. Torn PDA stores it with the Torn page, where your other scripts could read your saved prices, totals and locks. The script never saves your key there.

API calls used: `user/stocks`, `user/personalstats`, `torn/stocks`, `torn/{id}/stocks` and `torn/items`, plus `user/log` for the optional import.

## Limits

- Torn's one-year chart has one price about every 44 hours, so short spikes and dips can be missed.
- Bonus items are priced at Torn's market value, which may differ from what you sell them for.
- Bonus income is recorded only when the stock page is open as you collect. For earlier ones, type in their value in Settings or import them from your logs.

## Tests

`node test.js`
