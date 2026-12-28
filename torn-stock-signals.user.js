// ==UserScript==
// @name         Torn Stock Signals
// @namespace    torn-stock-signals
// @version      1.4.2
// @description  Shows Buy, Sell or Hold beside each stock. Turns a dollar amount into a share count. It never buys or sells for you.
// @author       FreakSatsuma
// @license      MIT
// @homepageURL  https://github.com/FreakSatsuma/torn-stock-signals
// @supportURL   https://github.com/FreakSatsuma/torn-stock-signals/issues
// @match        https://www.torn.com/page.php?sid=stocks*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        GM_xmlhttpRequest
// @connect      api.torn.com
// ==/UserScript==

(function () {
  'use strict';

  const FEE = 0.001, MIN_PROFIT = 0.01, WINDOW = 30 * 86400, LOW = 0.2, HIGH = 0.8, MIN_POINTS = 10;

  function signal(prices, price, cost, min = MIN_PROFIT) {
    const all = [...prices, price], lo = Math.min(...all), hi = Math.max(...all);
    if (prices.length < MIN_POINTS || lo === hi) return { action: 'NONE', pos: null };
    const pos = (price - lo) / (hi - lo);
    if (pos <= LOW) return { action: 'BUY', pos };
    if (cost !== null && pos >= HIGH && price * (1 - FEE) >= cost * (1 + min)) return { action: 'SELL', pos };
    return { action: 'HOLD', pos };
  }

  // history: [[seconds, price], ...] oldest first
  function backtest(history, min) {
    const start = history.findIndex(([t]) => t >= history[0][0] + WINDOW);
    if (start < 0) return null;
    let money = 1, cost = null, left = 0;
    for (let i = start; i < history.length; i++) {
      const [t, price] = history[i];
      while (history[left][0] < t - WINDOW) left++;
      const { action } = signal(history.slice(left, i + 1).map((h) => h[1]), price, cost, min);
      if (action === 'BUY' && cost === null) cost = price;
      else if (action === 'SELL') { money *= price * (1 - FEE) / cost; cost = null; }
    }
    const last = history[history.length - 1][1];
    if (cost !== null) money *= last * (1 - FEE) / cost;
    return { rule: money - 1, keep: last * (1 - FEE) / history[start][1] - 1 };
  }

  // "$1,000,000" or "1x Drug Pack"; anything else (energy, perks) has no cash value here.
  function parsePayout(text) {
    const cash = text.match(/^\$([\d,]+)$/), item = text.match(/^(\d+)x (.+)$/);
    if (cash) return { cash: Number(cash[1].replace(/,/g, '')) };
    return item ? { qty: Number(item[1]), item: item[2] } : {};
  }

  // Log entries hold { money } or { item: { id: quantity } }; energy, points and the like have no cash value here.
  function bonusTotal(entries, priceOf) {
    let value = 0, unpriced = 0;
    for (const { data } of entries) {
      const items = Object.entries(data.item || {});
      if (data.money) value += data.money;
      else if (items.length && items.every(([id]) => priceOf[id])) value += items.reduce((n, [id, qty]) => n + qty * priceOf[id], 0);
      else unpriced++;
    }
    return { count: entries.length, value, unpriced };
  }

  // "100k", "$1.5m" or "250,000" to a number; null if it isn't an amount. "1,5m" is refused: it could mean 1.5m or 15m.
  function parseMoney(text) {
    const m = text.replace(/[$\s]/g, '').match(/^((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d*)?|\.\d+)([kmb]?)$/i);
    return m && m[1].replace(/,/g, '') * { '': 1, k: 1e3, m: 1e6, b: 1e9 }[m[2].toLowerCase()];
  }

  // Buying never spends more than the amount; selling brings in at least the amount after the fee.
  const sharesFor = (side, money, price) => (side === 'buy' ? Math.floor(money / price + 1e-9) : Math.ceil(money / (price * (1 - FEE)) - 1e-9));

  // What the shares cost on average, across every purchase still held.
  function averageCost(buys) {
    const bought = buys.reduce((n, b) => n + b.shares, 0);
    return bought ? buys.reduce((n, b) => n + b.shares * b.price, 0) / bought : null;
  }

  // A bonus that was ready and now isn't, with the shares still held, has just been collected.
  // seen: stock id -> blocks that were ready last time, or 0
  function findCollected(stocks, seen) {
    return {
      got: stocks.filter(({ id, perk }) => perk && !perk.ready && seen[id] === perk.blocks),
      seen: Object.fromEntries(stocks.map(({ id, perk }) => [id, perk?.ready ? perk.blocks : 0])),
    };
  }

  if (typeof window === 'undefined') { module.exports = { signal, backtest, parsePayout, bonusTotal, parseMoney, sharesFor, averageCost, findCollected, WINDOW }; return; }    // for tests in Node

  const REFRESH = 60e3, DAY = 864e5, HOUR = 36e5;
  // Torn PDA keeps every script's data in one shared place, so each name needs a prefix.
  const load = (k, def) => { try { return JSON.parse(GM_getValue('tss-' + k, 'null')) ?? def; } catch { return def; } };
  const save = (k, v) => GM_setValue('tss-' + k, JSON.stringify(v));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  const usd = (n, o) => (n < 0 ? '-$' : '$') + Math.abs(n).toLocaleString('en-US', { maximumFractionDigits: 2, ...o });
  const big = (n) => usd(n, { notation: 'compact' });
  const pct = (n) => (n > 0 ? '+' : '') + (n * 100).toFixed(1) + '%';

  // Torn PDA replaces this text with the app's own key; elsewhere the # signs remain.
  const pdaKey = '###PDA-APIKEY###', inPda = !pdaKey.includes('#');
  const PHONE = '(pointer:coarse),(max-width:600px)';
  let key = inPda ? pdaKey : load('key', '');
  let locked = load('locked', []);
  const history = load('history', {});    // stock id -> { at, points }
  let totals = load('totals', null);      // { at, ...Torn's lifetime numbers }
  let prices = load('prices', { at: 0, by: {} });    // market value of the items bonuses pay out
  let income = load('income', null);    // bonuses collected while this script was running
  if (!income) save('income', income = { since: Date.now(), list: [] });
  let expanded = load('expanded', !matchMedia(PHONE).matches);
  let hideLocked = load('hideLocked', false), minProfit = load('minProfit', MIN_PROFIT);
  let earlier = load('earlier', 0);    // value of bonuses from before `income` starts, typed in or imported
  let settingsOpen = false, changingKey = false, importing = '', importNote = '', market = [], mine = {};    // importing: '', 'form' or 'busy'
  let stocks = [], message = '', open = null, busy = false, updated = 0;

  function request(path, params = {}) {
    const url = `https://api.torn.com/v2/${path}?${new URLSearchParams({ key, ...params })}`;
    return new Promise((resolve, reject) => {
      const fail = () => reject(new Error("Couldn't reach Torn's API. Trying again in a minute."));
      GM_xmlhttpRequest({
        method: 'GET', url, timeout: 30e3, onerror: fail, ontimeout: fail,
        onload: (r) => {
          let data;
          try { data = JSON.parse(r.responseText); } catch { return fail(); }
          if (!data.error) return resolve(data);
          const err = new Error(`Torn API: ${data.error.error}`);
          err.code = data.error.code;
          reject(err);
        },
      });
    });
  }

  function perkOf(s, mine) {
    const { increment, available, frequency, progress } = mine.bonus, { cash, qty, item } = parsePayout(s.bonus.description);
    const each = cash ?? (item && prices.by[item] ? qty * prices.by[item] : null);
    return {
      text: s.bonus.description, passive: s.bonus.passive, blocks: increment, ready: available && !s.bonus.passive,
      every: frequency, left: Math.max(0, frequency - progress), value: each === null || s.bonus.passive ? null : each * increment,
    };
  }

  async function getPrices(market, mine) {
    const names = market.filter((s) => mine[s.id]?.bonus.increment).map((s) => parsePayout(s.bonus.description).item).filter(Boolean);
    if (Date.now() - prices.at < DAY && names.every((n) => n in prices.by)) return;
    const by = Object.fromEntries(names.map((n) => [n, null]));
    if (names.length) for (const i of (await request('torn/items')).items) if (i.name in by) by[i.name] = i.value.market_price;
    save('prices', prices = { at: Date.now(), by });
  }

  // Another tab may have saved since, so read what's stored before adding to it.
  function readShared() {
    locked = load('locked', []);
    income = load('income', income);
    earlier = load('earlier', 0);
  }

  function recordCollected() {
    const { got, seen } = findCollected(stocks, load('seen', {}));
    save('seen', seen);
    if (!got.length) return;
    income.list.push(...got.map(({ name, perk }) => ({ at: Date.now(), name, text: perk.text, value: perk.value })));
    save('income', income);
  }

  function judge(s, mine) {
    const shares = mine ? mine.shares : 0, buys = shares ? mine.transactions : [];
    const cost = averageCost(buys);
    const price = s.market.price, past = history[s.id]?.points || [], from = Date.now() / 1000 - WINDOW;
    return {
      id: s.id, name: s.acronym, price, shares,
      profit: cost === null ? null : price * (1 - FEE) / cost - 1,
      cost, perk: shares && mine.bonus.increment ? perkOf(s, mine) : null,
      test: past.length ? backtest(past, minProfit) : null,
      ...signal(past.filter(([t]) => t >= from).map((h) => h[1]), price, cost, minProfit),
    };
  }

  function update() {
    stocks = market.map((s) => judge(s, mine[s.id])).sort((a, b) => a.name.localeCompare(b.name));
    draw();
  }

  async function refresh() {
    if (!key || busy || document.hidden) return;
    busy = true;
    try {
      const owned = Object.fromEntries((await request('user/stocks')).stocks.map((s) => [s.id, s]));
      market = (await request('torn/stocks')).stocks;
      mine = owned;
      await getPrices(market, mine);
      if (!totals || Date.now() - totals.at > HOUR) {
        const t = (await request('user/personalstats', { cat: 'investments' })).personalstats.investments.stocks;
        save('totals', totals = { at: Date.now(), ...t });
      }
      readShared();
      update();
      recordCollected();
      const old = market.filter((s) => !(Date.now() - history[s.id]?.at < DAY));
      for (const [i, s] of old.entries()) {
        message = `Getting price history, ${i + 1} of ${old.length}. This happens once a day.`;
        update();
        const chart = (await request(`torn/${s.id}/stocks`, { cat: 'year' })).stocks?.chart?.history;
        // Without a chart, keep the old prices and ask again in an hour.
        history[s.id] = chart ? { at: Date.now(), points: chart.map((h) => [h.timestamp, h.price]).sort((a, b) => a[0] - b[0]) }
          : { at: Date.now() - DAY + HOUR, points: history[s.id]?.points || [] };
        save('history', history);    // saved each time, so leaving the page loses nothing
        await sleep(1000);           // stays well under Torn's 100 calls a minute
      }
      message = '';
      updated = Date.now();
      update();
    } catch (e) {
      message = e.message;
      // Torn can block people who keep sending keys it has refused: wrong, inactive owner, access too low, paused.
      if ([2, 13, 16, 18].includes(e.code)) {
        forgetKey();
        message = e.code === 16 ? 'That key needs Limited Access or higher, so the script can read your shares.' : `Torn refused that key: ${e.message}.`;
      }
      draw();
    } finally {
      busy = false;
    }
  }

  // The old key stays until Torn accepts the new one.
  async function changeKey(value) {
    message = 'Checking the key...';
    draw();
    try {
      await request('user/stocks', { key: value });
    } catch (e) {
      message = e.code === 16 ? 'That key needs Limited Access or higher. It was not saved.'
        : e.code ? `${e.message}. That key was not saved.` : "Couldn't reach Torn to check the key, so it was not saved. Try again.";
      return draw();
    }
    save('key', key = value);
    changingKey = false;
    totals = null;
    message = 'Key saved.';
    draw();
    refresh();
  }

  // One-time: values every stock bonus in the player's logs. The key is only ever held in this call.
  async function importBonuses(fullKey) {
    importing = 'busy';
    importNote = 'Reading your bonus logs...';
    draw();
    try {
      const found = new Map(), limit = 100;
      for (let to = Math.floor(Date.now() / 1000), more = true; more;) {
        const { log } = await request('user/log', { key: fullKey, log: '5530,5531,5532,5533,5534,5535,5536,5537', limit, to, sort: 'desc' });
        const before = found.size;
        for (const e of log) { found.set(e.id, e); to = Math.min(to, e.timestamp); }
        more = log.length >= limit && found.size > before;
        if (more) await sleep(1000);
      }
      const priceOf = Object.fromEntries((await request('torn/items')).items.map((i) => [i.id, i.value.market_price]));
      const { count, value, unpriced } = bonusTotal([...found.values()], priceOf);
      importing = '';
      importNote = 'No stock bonuses found in those logs. Nothing was changed.';
      if (count) {
        // The logs include what this script recorded, so start recording again from now.
        save('earlier', earlier = value);
        save('income', income = { since: Date.now(), list: [] });
        save('seen', {});
        importNote = `Added ${count} bonus${count === 1 ? '' : 'es'} worth ${usd(value)} at today's prices.${unpriced ? ` ${unpriced} had no cash value.` : ''} The key was not saved.`;
      }
    } catch (e) {
      importing = 'form';
      importNote = e.code === 16 ? "That key can't read your logs. It needs Full Access." : e.code ? `${e.message}.` : "Couldn't read your logs from Torn. Try again.";
      importNote += ' Nothing was changed, and the key was not saved.';
    }
    draw();
  }

  function forgetKey() { key = ''; GM_deleteValue('tss-key'); }

  // ---------- display ----------

  const css = document.createElement('style');
  css.textContent = `
    .tss{font:13px/1.45 Arial,sans-serif;color:#ddd;background:#262b26;font-variant-numeric:tabular-nums;box-sizing:border-box;text-align:left}
    .tss *{box-sizing:border-box} .tss b{font-weight:bold} .tss p{margin:6px 0 0}
    .tss button{font:inherit;color:#ddd;background:none;border:0;padding:4px 5px;cursor:pointer;text-decoration:underline}
    .tss .sell{color:#f0988f}.tss .buy{color:#86cf9c}.tss .hold{color:#aaa}
    #tss-panel{border:1px solid #485048;padding:10px 12px;margin:0 0 10px}
    #tss-panel .head{display:flex;justify-content:space-between;font-size:14px}
    #tss-panel .line b{display:inline-block;width:38px}
    #tss-panel summary{cursor:pointer;color:#bbb;margin-top:6px}
    #tss-panel dl{display:grid;grid-template-columns:repeat(auto-fit,minmax(105px,1fr));gap:8px;margin:8px 0 0}
    #tss-panel dt{color:#aaa;font-size:12px} #tss-panel dd{margin:0;font-weight:bold}
    #tss-panel table{border-collapse:collapse;margin-top:8px} #tss-panel th,#tss-panel td{border:1px solid #485048;padding:4px 8px;text-align:left;font-weight:normal} #tss-panel th{color:#aaa}
    #tss-panel .now{font-size:16px;margin:6px 0 8px} #tss-panel h3{font-size:13px;margin:12px 0 0;color:#ddd}
    #tss-panel input:not([type=checkbox]),#tss-panel select{font:inherit;background:#111;border:1px solid #666;color:#ddd;padding:6px} #tss-panel input:not([type=checkbox]){width:180px}
    #tss-panel label{display:flex;align-items:center;gap:8px;flex-wrap:wrap} #tss-panel input[type=checkbox]{width:18px;height:18px;margin:0}
    [data-tss-hidden]{display:none!important}
    .tss-row{padding:3px 12px;border-bottom:1px solid #1c1c1c}
    .tss-row .bar{display:grid;grid-template-columns:52px minmax(0,1fr) 54px;gap:10px;align-items:center}
    .tss-row .what{text-align:left;text-decoration:none;font-weight:bold;padding-left:0;color:inherit}
    .tss-row .track{position:relative;height:12px;margin:0 5px;background:linear-gradient(90deg,#2b5238 20%,transparent 20% 80%,#6a3833 80%),linear-gradient(#666,#666) center/100% 1px no-repeat}
    .tss-row .dot{position:absolute;top:2px;width:8px;height:8px;margin-left:-4px;border-radius:50%;background:currentColor}
    .tss-row .todo{border-left:3px solid;padding:2px 10px;margin:4px 0 6px} .tss-row .todo span{display:block;color:#ddd}
    .tss-cash{margin-top:12px;text-align:center} .tss-cash label{display:inline-flex;align-items:center;gap:10px}
    .tss-cash input{font:inherit;width:100px;height:30px;box-sizing:border-box;padding:0 10px;color:#fff;background:#000;border:1px solid #444;border-radius:5px}
    .tss-cash p{margin:6px 0 0} .tss-cash p:empty{display:none}
    [class*='manageContainer_']:has(.tss-cash){height:auto!important;min-height:140px}
    @media ${PHONE}{.tss button,#tss-panel summary{min-height:44px;min-width:44px} #tss-panel summary{line-height:44px;margin:0} #tss-panel label{min-height:44px} #tss-panel input:not([type=checkbox]),#tss-panel select{min-height:44px;font-size:16px} .tss-row{padding:0 12px}}`;
  document.head.append(css);

  const isLocked = (r) => locked.includes(r.id);
  const color = (r) => (isLocked(r) || !['SELL', 'BUY'].includes(r.action) ? 'hold' : r.action.toLowerCase());
  const word = (r) => (isLocked(r) ? 'Locked' : { SELL: 'Sell', BUY: 'Buy', HOLD: 'Hold', NONE: 'No data' }[r.action]);

  const days = (n) => `${n} day${n === 1 ? '' : 's'}`;
  const payout = (k) => esc(k.text) + (k.blocks > 1 ? ` x${k.blocks}` : '') +
    (k.passive ? '' : (k.value !== null && !k.text.startsWith('$') ? ` (${big(k.value)})` : '') + ` every ${days(k.every)}`);
  const names = (list, last) => list.map((r) => esc(r.name)).join(', ').replace(/, ([^,]*)$/, ` ${last} $1`);

  // The whole panel in one line. Buys are the three that did best over the past year.
  function summary() {
    const free = stocks.filter((r) => !isLocked(r)), sell = free.filter((r) => r.action === 'SELL');
    const plain = sell.filter((r) => !r.perk), perks = sell.filter((r) => r.perk);
    const buy = free.filter((r) => r.action === 'BUY' && r.test && r.test.rule > Math.max(0, r.test.keep))
      .sort((a, b) => b.test.rule - a.test.rule).slice(0, 3);
    const ready = stocks.filter((r) => r.perk?.ready);
    return [
      ready.length && `Collect your ${names(ready, 'and')} bonus${ready.length > 1 ? 'es' : ''}.`,
      plain.length && `<span class="sell">Sell</span> ${names(plain, 'and')}.`,
      perks.length && `<span class="sell">Sell</span> ${names(perks, 'and')}, or lock ${perks.length > 1 ? 'them to keep their bonuses' : 'it to keep its bonus'}.`,
      buy.length && `<span class="buy">Buy</span> ${names(buy, 'or')}.`,
    ].filter(Boolean).join(' ') || 'Nothing to do right now.';
  }

  function bonuses() {
    const held = stocks.filter((r) => r.perk), paying = held.filter((r) => r.perk.value !== null);
    const month = paying.reduce((n, { perk }) => n + perk.value * 30 / perk.every, 0);
    const since = new Date(income.since).toLocaleDateString([], { day: 'numeric', month: 'short' });
    return `<h3>Bonuses</h3><dl><div><dt>About per month</dt><dd class="buy">${big(month)}</dd></div>
      <div><dt>${earlier ? 'Collected in total' : `Collected since ${esc(since)}`}</dt><dd>${big(income.list.reduce((n, c) => n + (c.value || 0), earlier))}</dd></div>
      <div><dt>Collected all time</dt><dd>${totals ? esc(totals.payouts) : '-'} bonuses</dd></div></dl>
      ${held.map((r) => `<p><b>${esc(r.name)}</b> ${payout(r.perk)}<span class="hold">, ${
        r.perk.passive ? 'no cash value' : r.perk.ready ? 'ready to collect' : `ready in ${days(r.perk.left)}`}</span></p>`).join('')}`;
  }

  function advice(r) {
    if (isLocked(r)) return ['Locked', 'No signals for this stock until you unlock it.'];
    if (r.action === 'NONE') return ['No signal', "There aren't enough past prices yet."];
    if (r.action === 'SELL') {
      return [`Sell ${r.shares.toLocaleString('en-US')} shares`,
        `You'd get about ${big(r.shares * r.price * (1 - FEE))}, ${pct(r.profit)} on what you paid, after the fee.${r.perk ? ` You'd lose its bonus: ${payout(r.perk)}.` : ''}`];
    }
    if (r.action === 'BUY') {
      return ['Buy', `Price is ${r.pos < 0.005 ? 'at' : 'near'} its 30-day low. It could still fall further.` +
        (r.test ? ` Past year: this rule ${pct(r.test.rule)}, just keeping it ${pct(r.test.keep)}.` : '')];
    }
    if (!r.shares) return ['Do nothing', "Price isn't near its 30-day low."];
    return ['Keep your shares', (r.profit === null ? '' : `${pct(r.profit)} after the fee. `) +
      (r.pos < HIGH ? "Price isn't near its 30-day high yet." : `Sell needs at least ${+(minProfit * 100).toFixed(1)}%.`)];
  }

  const panel = document.createElement('section');
  panel.id = 'tss-panel';
  panel.className = 'tss';
  const strips = new Map();    // stock id -> its strip under Torn's row

  const keyForm = (extra = '', action = 'key', label = 'Save key') => `<p><input type="password" aria-label="Torn API key" autocomplete="off"> <button type="button" data-do="${action}">${label}</button>${extra}</p>`;
  const cancel = ' <button type="button" data-do="cancel">Cancel</button>';
  const table = (rows) => `<table>${rows.map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`).join('')}</table>`;

  function importBox() {
    return `${importNote ? `<p role="status">${esc(importNote)}</p>` : ''}${importing === 'busy' ? '' : importing !== 'form' ? '<p><button type="button" data-do="import">Import from my logs</button></p>'
      : `<p>Paste a Full Access API key. It's used once to read your stock bonus logs, then forgotten. You can delete it in Torn afterwards.</p>${keyForm(cancel, 'runImport', 'Import')}
        ${table([['Data storage', 'Only the total, on this device'], ['Data sharing', 'Nobody'], ['Purpose', 'Competitive advantage: adding up your past stock bonuses'],
          ['Key storage', 'Not stored, sent only to api.torn.com'], ['Key access level', 'Full']])}`}`;
  }

  function settings() {
    const kept = stocks.filter(isLocked);
    return `<h3>API key</h3>${inPda ? "<p>Uses the key from Torn PDA. To change it, edit this script's API key or your main key in PDA's settings.</p>"
      : changingKey ? `<p>Paste a Limited Access API key. Your current key stays until Torn accepts the new one.</p>${keyForm(cancel)}`
        : `<p>Saved, ending in ${esc(key.slice(-4))} <button type="button" data-do="change">Change</button> <button type="button" data-do="forget">Remove</button></p>`}
      <h3>Signals</h3><p><label>Sell only if I'd make at least <select data-set="min">${[...new Set([0, 0.005, 0.01, 0.02, 0.05, 0.1, minProfit])].sort((a, b) => a - b)
        .map((n) => `<option value="${n}" ${n === minProfit ? 'selected' : ''}>${+(n * 100).toFixed(1)}%</option>`).join('')}</select> after the fee</label></p>
      <h3>Earlier bonuses</h3><p><label>Worth collected before you installed this <input type="text" inputmode="numeric" autocomplete="off" data-set="earlier" placeholder="$0" value="${earlier ? usd(earlier) : ''}"></label></p>${importBox()}
      <h3>Locked stocks</h3><p><label><input type="checkbox" data-set="hide" ${hideLocked ? 'checked' : ''}> Hide them from Torn's list</label></p>
      <p class="hold">A hidden stock comes back while its bonus is ready to collect.</p>
      ${kept.length ? kept.map((r) => `<p><b>${esc(r.name)}</b> <button type="button" data-lock="${r.id}" aria-label="Unlock ${esc(r.name)}">Unlock</button></p>`).join('') : '<p class="hold">None locked.</p>'}`;
  }

  // Replacing the HTML drops keyboard focus and half-typed keys, so put both back.
  function redraw(root, html) {
    const el = document.activeElement, typed = root.querySelector('input[type=password]')?.value;
    const data = root.contains(el) ? [...el.attributes].filter((a) => a.name.startsWith('data-')).map((a) => `[${a.name}="${a.value}"]`).join('') : '';
    root.innerHTML = html;
    if (typed && root.querySelector('input[type=password]')) root.querySelector('input[type=password]').value = typed;
    if (data) root.querySelector(data)?.focus({ preventScroll: true });
  }

  function drawPanel() {
    if (panel.contains(document.activeElement) && document.activeElement.matches('input:not([type=checkbox]),select')) return;    // don't interrupt typing
    redraw(panel, panelHtml());
  }

  function panelHtml() {
    if (!key && inPda) {
      return `<div class="head"><b>Stock signals</b></div><p class="sell">${esc(message)}</p><p>Check the API key in Torn PDA's settings, then reload this page.</p>`;
    }
    if (!key) {
      return `<div class="head"><b>Stock signals</b></div>${message ? `<p class="sell">${esc(message)}</p>` : ''}
        <p>Paste a Limited Access API key.</p>
        ${keyForm()}
        ${table([['Data storage', 'Only on this device'], ['Data sharing', 'Nobody'],
          ['Purpose', 'Competitive advantage: your own stock signals and profit totals'], ['Key storage', 'Only on this device, sent only to api.torn.com'],
          ['Key access level', 'Limited']])}`;
    }
    const links = (a) => stocks.filter((r) => r.action === a && !isLocked(r))
      .map((r) => `<button type="button" data-go="${r.id}">${esc(r.name)}</button>`).join('') || ' <span class="hold">nothing right now</span>';
    return `<div class="head"><b>Stock signals</b><span class="hold">${updated ? `Updated ${esc(new Date(updated).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }))}` : ''}</span></div>
      ${message ? `<p>${esc(message)}</p>` : ''}
      ${stocks.length ? `${stocks.every((r) => history[r.id]) ? `<p class="now">${summary()}</p>` : ''}<div class="line"><b class="sell">Sell</b>${links('SELL')}</div><div class="line"><b class="buy">Buy</b>${links('BUY')}</div>` : ''}
      <details data-part="profits" ${expanded ? 'open' : ''}><summary data-sum="profits">Profits</summary>${totals ? `<h3>Flipping, all time</h3><dl>${[['Profit on sales', totals.profits], ['Loss on sales', totals.losses],
        ['Sell fees', totals.fees], ['Net after fees', totals.net_profits]].map(([k, v]) => `<div><dt>${k}</dt><dd>${big(v)}</dd></div>`).join('')}</dl>` : ''}
        ${stocks.length ? bonuses() : ''}</details>
      <details data-part="settings" ${settingsOpen ? 'open' : ''}><summary data-sum="settings">Settings</summary>${settings()}</details>`;
  }

  function drawStrip(r) {
    let el = strips.get(r.id);
    if (!el) {
      el = document.createElement('div');
      el.className = 'tss tss-row';
      strips.set(r.id, el);
    }
    const [title, text] = advice(r), at = r.pos === null ? null : Math.round(r.pos * 100);
    const html = `<div class="bar ${color(r)}"><button type="button" class="what" data-open="${r.id}" aria-expanded="${open === r.id}">${word(r)}</button>
      ${at === null || isLocked(r) ? '<span></span>' : `<span class="track" role="img" aria-label="${at}% of the 30-day range"><span class="dot" style="left:${at}%"></span></span>`}
      <button type="button" data-lock="${r.id}" aria-label="${isLocked(r) ? 'Unlock' : 'Lock'} ${esc(r.name)}">${isLocked(r) ? 'Unlock' : 'Lock'}</button></div>
      ${open === r.id ? `<div class="todo ${color(r)}"><b>${title}</b><span>${text}</span></div>` : ''}`;
    if (el.dataset.html !== html) { redraw(el, html); el.dataset.html = html; }
  }

  function draw() { drawPanel(); stocks.forEach(drawStrip); place(); }

  const ROW = "ul[class^='stock_']";
  function stockOf(row) {
    const logo = row.querySelector("img[src*='/logos/']")?.src.match(/\/logos\/(\w+)\.svg/i)?.[1].toUpperCase();
    return stocks.find((r) => r.id === Number(row.id)) || stocks.find((r) => r.name === logo);
  }

  // Dollar amounts to share counts. It only fills in Torn's own box; the player presses Buy or Sell.
  const BOX = "[class*='stockDropdown_']", cash = {};
  for (const [side, label] of [['buy', 'Spend up to'], ['sell', 'Get at least']]) {
    cash[side] = document.createElement('div');
    cash[side].className = 'tss-cash';
    cash[side].innerHTML = `<label>${label} <input type="text" autocomplete="off" placeholder="$100k" data-cash="${side}"></label><p role="status"></p>`;
    cash[side].addEventListener('input', (e) => fillShares(e.target));
  }
  const blockOf = (box, side) => box?.querySelector(`[class*='${side}Block_']`);
  const tornInput = (block) => block?.querySelector('input.input-money:not([type=hidden])');

  // One amount box inside each of Torn's Buy and Sell sections, unless Torn Tools has put its own there.
  function placeCash(box) {
    for (const side of ['buy', 'sell']) {
      const el = cash[side], block = blockOf(box, side);
      if (!tornInput(block) || block.textContent.includes('TornTools money input')) { el.remove(); continue; }
      const home = block.querySelector("[class*='manageBlock_']") || block;
      if (el.parentElement === home) continue;
      el.querySelector('input').value = el.lastElementChild.textContent = '';
      home.append(el);
    }
  }

  // Torn's own row can be newer than our last refresh.
  function priceOf(row, r) {
    const shown = parseFloat(row.querySelector("li[class*='stockPrice_'] [class*='price_']")?.textContent.replace(/[$,\s]/g, ''));
    return Math.abs(shown / r.price - 1) < 0.1 ? shown : r.price;
  }

  function fillShares(input) {
    const box = input.closest(BOX), row = box?.previousElementSibling, side = input.dataset.cash;
    const r = row?.matches(ROW) && stockOf(row), target = tornInput(blockOf(box, side));
    if (!r || !target) return;
    const money = parseMoney(input.value), price = priceOf(row, r);
    let n = money === null ? 0 : sharesFor(side, money, price);
    const short = side === 'sell' && n > r.shares;
    if (short) n = r.shares;
    // React ignores a plain .value change, so use the browser's own setter and announce it.
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(target, n ? String(n) : '');
    target.dispatchEvent(new Event('input', { bubbles: true }));
    // Torn already shows the share count and its value, so only speak up when something needs explaining.
    cash[side].lastElementChild.textContent = !input.value.trim() ? '' : money === null ? 'Type an amount like 100k or 2.5m.'
      : !n ? 'Less than one share.' : short ? "That's all your shares." : '';
  }

  // Torn redraws its list whenever it likes, so put anything missing back.
  function place() {
    if (!panel.isConnected) {
      const root = document.getElementById('stockmarketroot') || document.querySelector(ROW)?.parentElement;
      if (root) root.before(panel);
      else (document.querySelector('.content-wrapper') || document.body).prepend(panel);
    }
    const gone = new Set(strips.values());
    for (const row of document.querySelectorAll(ROW)) {
      const r = stockOf(row), strip = r && strips.get(r.id);
      if (!strip) continue;
      gone.delete(strip);
      // Torn's buy/sell box must stay directly under its row: Torn Tools looks for it there.
      const next = row.nextElementSibling === strip ? strip.nextElementSibling : row.nextElementSibling, box = next?.matches(BOX) ? next : null;
      if ((box || row).nextElementSibling !== strip) (box || row).after(strip);
      if (box) placeCash(box);
      // Keep a stock visible while its bonus is ready or Torn's buy/sell box is open below it.
      const hide = hideLocked && isLocked(r) && !r.perk?.ready && !box;
      row.toggleAttribute('data-tss-hidden', hide);
      // Torn Tools' filter hides rows too, and a strip alone doesn't say which stock it's for.
      strip.toggleAttribute('data-tss-hidden', getComputedStyle(row).display === 'none');
    }
    for (const strip of gone) strip.remove();
  }

  function onClick(e) {
    e.stopPropagation();
    const d = e.target.closest('button')?.dataset;
    if (!d) return;
    const input = d.do && panel.querySelector('input[type=password]'), value = input?.value.trim();
    if (input) { input.blur(); input.value = ''; }    // the panel doesn't redraw while the box has focus
    if (d.do === 'key' || d.do === 'runImport') {
      if (/^[a-z0-9]{16}$/i.test(value)) return d.do === 'key' ? changeKey(value) : importBonuses(value);
      const wrong = `A Torn key is 16 letters and numbers. That was ${value.length} characters.`;
      if (d.do === 'key') message = wrong;
      else importNote = wrong;
    }
    if (d.do === 'change') { changingKey = true; message = ''; if (importing === 'form') importing = importNote = ''; }    // one key box at a time
    if (d.do === 'import') { importing = 'form'; importNote = ''; changingKey = false; }
    if (d.do === 'cancel') { changingKey = false; message = importing = importNote = ''; }
    if (d.do === 'forget') { forgetKey(); changingKey = false; message = ''; }
    if (d.lock) {
      const id = Number(d.lock);
      const others = load('locked', []).filter((n) => n !== id);    // read again: another tab may have changed it
      locked = locked.includes(id) ? others : [...others, id];
      save('locked', locked);
    }
    if (d.open) open = open === Number(d.open) ? null : Number(d.open);
    if (d.go) open = Number(d.go);
    draw();
    if (d.go) strips.get(open)?.scrollIntoView({ block: 'center' });
  }
  panel.addEventListener('click', onClick);
  panel.addEventListener('toggle', (e) => {
    if (e.target.dataset.part === 'settings') settingsOpen = e.target.open;
    else save('expanded', expanded = e.target.open);
  }, true);
  panel.addEventListener('change', (e) => {
    const { set } = e.target.dataset;
    if (!set) return;
    e.target.blur();
    if (set === 'hide') save('hideLocked', hideLocked = e.target.checked);
    if (set === 'min') save('minProfit', minProfit = Number(e.target.value));
    if (set === 'earlier') {
      const text = e.target.value.trim(), value = text ? parseMoney(text) : 0;
      message = value === null ? 'Earlier bonuses needs a dollar amount, like 5m or 5,000,000.' : '';
      if (value !== null) save('earlier', earlier = Math.round(value));
    }
    update();
  });
  panel.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.type === 'password') e.target.parentElement.querySelector('button').click(); });
  document.addEventListener('click', (e) => {
    const strip = e.target.closest('.tss-row');
    if (strip) return onClick(e);
    const row = e.target.closest(ROW), r = row && stockOf(row);
    if (r && open !== r.id) { open = r.id; draw(); }    // opening a stock in Torn shows its advice too
  }, true);

  draw();
  setInterval(place, 1000);
  new MutationObserver(place).observe(document.getElementById('stockmarketroot') || document.body, { childList: true, subtree: true });
  setInterval(refresh, REFRESH);
  document.addEventListener('visibilitychange', () => { if (Date.now() - updated > REFRESH) refresh(); });
  refresh();
})();
