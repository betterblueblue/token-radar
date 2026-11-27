// Token Radar's dashboard. It reads window.RADAR (written beside dashboard/ by main.ts) and shows
// the ranked board, a filterable table, and a per-protocol detail drawer carrying the model's own
// inputs and the protocol's farm plan. Nothing is fetched: every byte on the page is in data.js.
//
// The page re-derives each row from the snapshot figures and checks the number board.json carries,
// so the page's arithmetic and the board's data are visibly the same. Nothing here is hand-picked:
// one function scores every protocol, and one derivation writes every farm plan.
(function () {
  'use strict';

  var RADAR = window.RADAR;
  if (!RADAR) return;
  var mount = document.getElementById('board');
  var view = { q: '', category: 'all', chain: 'all', watchlistOnly: false, tab: 'pre-token', sort: 'implied', dir: -1, selected: null };

  // --- Numbers as the reader sees them ---

  var moneyFmt = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });

  function fmtMoney(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return moneyFmt.format(n);
  }

  function fmtChange(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }

  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }

  // The model again, in the page: TVL times the base, times growth, seasoning and chain spread.
  function recomputeValue(row, model) {
    var change = row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d;
    var clamped = Math.min(model.growth_cap, Math.max(model.growth_floor, change));
    var growth = 1 + (clamped / 100) * model.growth_weight;
    var age = row.age_days === null || row.age_days === undefined ? model.unknown_age_days : row.age_days;
    var season = model.maturity_floor + (Math.min(Math.max(age, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
    var extra = row.chains && row.chains.length > 0 ? row.chains.length - 1 : 0;
    var spread = 1 + Math.min(extra, model.chain_cap) * model.chain_weight;
    return Math.max(1, Math.round(row.tvl_usd * model.base_multiple * growth * season * spread));
  }

  // --- A tiny element builder ---
  //
  // h('div', {class: 'x', text: 'hi'}, child, 'more') builds the node. Attributes whose names
  // start with "on" become listeners; "class", "text" and "html" are the obvious shortcuts.

  function h(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (key) {
        var value = attrs[key];
        if (key === 'class') node.className = value;
        else if (key === 'text') node.textContent = value;
        else if (key === 'html') node.innerHTML = value;
        else if (key.slice(0, 2) === 'on') node.addEventListener(key.slice(2), value);
        else if (value !== null && value !== undefined) node.setAttribute(key, value);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) {
        child.forEach(function (c) { if (c) node.appendChild(c); });
      } else if (typeof child === 'string') {
        node.appendChild(document.createTextNode(child));
      } else {
        node.appendChild(child);
      }
    }
    return node;
  }

  // --- The farm plan, re-derived in the page ---
  //
  // The same derivation main.ts writes to board.json: category, chains, TVL and age decide the
  // action, the second action, the capital, the hold and every cost and time. The plan book lists
  // categories in priority order; the first entry whose keyword appears in the category wins.

  function homeChain(p) {
    return p.chains && p.chains.length > 0 ? p.chains[0] : 'its main chain';
  }

  function stakeSize(p) {
    if (p.tvl_usd >= 5e9) return 250;
    if (p.tvl_usd >= 1e9) return 150;
    if (p.tvl_usd >= 1e8) return 100;
    return 50;
  }

  function holdFor(age) {
    if (age === null || age === undefined) return 30;
    if (age < 180) return 60;
    if (age < 365) return 45;
    return 30;
  }

  var PLAN_BOOK = [
    {
      keys: ['lend', 'cdp', 'collateral'],
      first: function (name, capital, chain) { return `Supply $${capital} of USDC to ${name} on ${chain} and keep the position open.`; },
      second: function (name, _capital, _chain, small) { return `Borrow a small amount, under $${small}, against the supply, so the wallet uses both sides of ${name}'s market.`; }
    },
    {
      keys: ['dex', 'yield', 'leveraged farm'],
      first: function (name, capital, chain) { return `Provide $${capital} of liquidity to ${name}'s main pool on ${chain} and keep the position open.`; },
      second: function (name) { return `Swap a small amount through ${name}'s pool once, so the wallet is a trader as well as a liquidity provider.`; }
    },
    {
      keys: ['bridge'],
      first: function (name, capital, chain) { return `Bridge $${capital} of USDC to ${chain} through ${name} and use the bridged funds in its app.`; },
      second: function () { return `Use the bridged funds in the destination chain's app once, so the bridge is not a dead end.`; }
    },
    {
      keys: ['staking', 'restak'],
      first: function (name, capital) { return `Stake $${capital} of the chain's staking asset through ${name} and keep the receipt.`; },
      second: function (name) { return `Restake the receipt token once if ${name} offers it, so the position compounds instead of sitting.`; }
    },
    {
      keys: ['perpetual', 'derivative'],
      first: function (name, capital) { return `Deposit $${capital} of USDC as margin on ${name} and open one small hedge.`; },
      second: function () { return `Close the hedge after a week and open a fresh one, so the margin account stays active.`; }
    },
    {
      keys: ['prediction'],
      first: function (name, capital) { return `Fund $${capital} and place one market position on ${name}.`; },
      second: function () { return `Settle the first market and place a second one, so the account is not a single bet.`; }
    },
    {
      keys: ['curator', 'allocator'],
      first: function (name, capital, chain) { return `Deposit $${capital} into a ${name} vault on ${chain} and keep the shares.`; },
      second: function (name) { return `Deposit a second, smaller tranche into a different ${name} vault, so the account holds more than one position.`; }
    },
    {
      keys: ['stable'],
      first: function (name, capital, chain) { return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain}.`; },
      second: function () { return `Hold the stable asset for a full week and use it in one transaction, so it is not idle.`; }
    },
    {
      keys: ['rwa'],
      first: function (name, capital, chain) { return `Mint $${capital} of the protocol's yield asset on ${chain} and hold it.`; },
      second: function () { return `Reinvest the first yield payout into the same asset, so the position compounds.`; }
    },
    {
      keys: ['insurance'],
      first: function (name, capital, chain) { return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy.`; },
      second: function () { return `Check the policy's coverage once a month and renew it if it lapses.`; }
    }
  ];

  var FALLBACK_PLAN = {
    keys: [],
    first: function (name, capital, chain) { return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`; },
    second: function (_name, _capital, chain) { return `Make a second, smaller deposit into a different pool or vault on ${chain}.`; }
  };

  function planFor(category) {
    var c = (category || '').toLowerCase();
    for (var i = 0; i < PLAN_BOOK.length; i++) {
      var entry = PLAN_BOOK[i];
      for (var j = 0; j < entry.keys.length; j++) {
        if (c.indexOf(entry.keys[j]) >= 0) return entry;
      }
    }
    return FALLBACK_PLAN;
  }

  function renderStep(step) {
    var s = step.text + ' Cost: ' + step.cost + '. Time: ' + step.time + '.';
    if (s.length > 600) s = s.slice(0, 596) + '...';
    if (s.length < 20) s = s + " Hold the position and check the protocol's own page.";
    return s;
  }

  function farmPlan(p) {
    var chain = homeChain(p);
    var capital = stakeSize(p);
    var hold = holdFor(p.age_days);
    var template = planFor(p.category);
    var small = Math.max(10, Math.round(capital / 4));
    var setupGas = capital >= 150 ? 8 : 4;
    return [
      { text: 'Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.', cost: 'under $3 of gas for the first transaction', time: '5 minutes' },
      { text: template.first(p.name, capital, chain), cost: '$' + capital + ' of capital and about $' + setupGas + ' of gas', time: '15 minutes to set up' },
      { text: template.second(p.name, capital, chain, small), cost: 'about $' + small + ' of capital and about $2 of gas', time: '10 minutes' },
      { text: 'Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote.', cost: 'about $2 of gas a week', time: '10 minutes a week' },
      { text: `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot.`, cost: `the $${capital} stays in the position`, time: `${hold} days` },
      { text: "Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes.", cost: 'no fee to check, and never pay to claim', time: '10 minutes' },
      { text: 'Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.', cost: 'nothing but the log', time: '5 minutes' }
    ].map(renderStep);
  }

  // One honest warning, computed from the row's own figures: a shrinking protocol, a brand-new one,
  // or a very large one each farm differently.
  function cautionFor(row) {
    if (row.change_7d !== null && row.change_7d !== undefined && row.change_7d < -20) {
      return 'TVL fell ' + Math.abs(row.change_7d).toFixed(1) + '% in seven days: the protocol is shrinking, so a position may not last long enough to be counted.';
    }
    if (row.age_days !== null && row.age_days !== undefined && row.age_days < 90) {
      return 'Listed ' + row.age_days + ' days ago: a new protocol, so the contract risk is higher than a seasoned one and the position should stay small.';
    }
    if (row.tvl_usd >= 1e9) {
      return 'TVL over $1B means a launch, if it comes, is split across many more users than a small protocol\'s.';
    }
    return 'A launch is never promised: this row records no token, which is a fact about the snapshot, not a guarantee of an airdrop.';
  }

  // --- The view state, kept in the URL hash ---

  function syncFromHash() {
    var hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    var params = new URLSearchParams(hash);
    if (params.get('q')) view.q = params.get('q');
    if (params.get('p')) view.selected = params.get('p');
    if (params.get('category')) view.category = params.get('category');
    if (params.get('chain')) view.chain = params.get('chain');
    if (params.get('watchlist') === '1') view.watchlistOnly = true;
  }

  function syncToHash() {
    var params = new URLSearchParams();
    if (view.q) params.set('q', view.q);
    if (view.category !== 'all') params.set('category', view.category);
    if (view.chain !== 'all') params.set('chain', view.chain);
    if (view.watchlistOnly) params.set('watchlist', '1');
    if (view.selected) params.set('p', view.selected);
    var next = params.toString();
    if (next) window.history.replaceState(null, '', '#' + next);
    else window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }

  // --- Filtering and sorting ---

  function visibleRows() {
    var q = view.q.trim().toLowerCase();
    return RADAR.rows.filter(function (r) {
      if (view.watchlistOnly && !r.watchlist) return false;
      if (view.category !== 'all' && r.category !== view.category) return false;
      if (view.chain !== 'all' && (!r.chains || r.chains.indexOf(view.chain) < 0)) return false;
      if (!q) return true;
      var hay = [r.name, r.slug, r.category, (r.chains || []).join(' ')].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }

  var SORT_KEYS = {
    name: function (r) { return r.name.toLowerCase(); },
    tvl: function (r) { return r.tvl_usd; },
    growth: function (r) { return r.change_7d === null ? -Infinity : r.change_7d; },
    age: function (r) { return r.age_days === null ? Infinity : r.age_days; },
    implied: function (r) { return r.implied_value_usd; }
  };

  function orderedRows(list) {
    var key = SORT_KEYS[view.sort] || SORT_KEYS.implied;
    return list.slice().sort(function (a, b) {
      var av = key(a);
      var bv = key(b);
      if (av < bv) return -view.dir;
      if (av > bv) return view.dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }

  function medianValue() {
    var values = RADAR.rows.map(function (r) { return r.implied_value_usd; }).sort(function (a, b) { return a - b; });
    return values.length ? values[Math.floor(values.length / 2)] : 0;
  }

  // --- The page, built section by section ---

  function topBar() {
    return h('header', { class: 'top' },
      h('div', { class: 'brand' }, h('span', { class: 'mark' }), h('span', { class: 'brand-name' }, h('b', { text: 'Token Radar' }), ' — pre-token protocols, ranked')),
      h('div', { class: 'top-meta' },
        h('span', { text: 'Snapshot ' + RADAR.as_of }),
        h('span', { text: 'DefiLlama protocol index' }),
        h('span', { class: 'model-tag', text: RADAR.model_version + ' model' })
      )
    );
  }

  function intro() {
    return h('section', { class: 'lede' },
      h('div', null,
        h('h1', { text: RADAR.watchlist_size + ' watchlist protocols, ranked by implied value' }),
        h('p', null,
          'The watchlist is the floor: every protocol with at least $' + Math.round(RADAR.floor_usd / 1e6) + 'M of TVL and no token on record. The early radar adds ' + RADAR.early_size + ' pre-token protocols below that floor, held to the same rule: no wrapped, staked or bridged product of a token that already trades. ',
          h('b', { text: 'Implied value is a model, not a promise.' })
        )
      ),
      h('div', { class: 'facts' },
        h('div', { class: 'fact' }, h('span', { text: 'Watchlist covered' }), h('b', { text: RADAR.watchlist_size + ' / ' + RADAR.watchlist_size })),
        h('div', { class: 'fact' }, h('span', { text: 'Pre-token rows scored' }), h('b', { text: String(RADAR.board_size) })),
        h('div', { class: 'fact' }, h('span', { text: 'Total implied value' }), h('b', { text: fmtMoney(RADAR.total_implied_usd) })),
        h('div', { class: 'fact' }, h('span', { text: 'Median row' }), h('b', { text: fmtMoney(medianValue()) })),
        h('div', { class: 'fact' }, h('span', { text: 'Live-token protocols set aside' }), h('b', { text: String(RADAR.live_size) }))
      )
    );
  }

  function filterBar() {
    var categories = Array.from(new Set(RADAR.rows.map(function (r) { return r.category || 'Other'; }))).sort();
    var chains = Array.from(new Set(RADAR.rows.reduce(function (acc, r) { return acc.concat(r.chains || []); }, []))).sort();
    var search = h('input', { type: 'search', id: 'q', placeholder: 'Search name, category or chain', value: view.q, 'aria-label': 'Search the board' });
    search.addEventListener('input', function () { view.q = search.value; syncToHash(); render(); });
    var select = h('select', { id: 'category', 'aria-label': 'Filter by category' },
      h('option', { value: 'all', text: 'All categories' }),
      categories.map(function (c) { return h('option', { value: c, text: c, selected: c === view.category ? 'selected' : null }); })
    );
    select.addEventListener('change', function () { view.category = select.value; syncToHash(); render(); });
    var chainSelect = h('select', { id: 'chain', 'aria-label': 'Filter by chain' },
      h('option', { value: 'all', text: 'All chains' }),
      chains.map(function (c) { return h('option', { value: c, text: c, selected: c === view.chain ? 'selected' : null }); })
    );
    chainSelect.addEventListener('change', function () { view.chain = chainSelect.value; syncToHash(); render(); });
    var watchToggle = h('button', { type: 'button', class: 'toggle', 'aria-pressed': view.watchlistOnly ? 'true' : 'false', text: 'Watchlist only', onclick: function () { view.watchlistOnly = !view.watchlistOnly; syncToHash(); render(); } });
    var pre = h('button', { type: 'button', 'aria-pressed': view.tab === 'pre-token' ? 'true' : 'false', text: 'Pre-token', onclick: function () { view.tab = 'pre-token'; render(); } });
    var live = h('button', { type: 'button', 'aria-pressed': view.tab === 'live' ? 'true' : 'false', text: 'Live token', onclick: function () { view.tab = 'live'; render(); } });
    return h('div', { class: 'controls' },
      h('div', { class: 'field' }, h('label', { for: 'q', text: 'Search' }), search),
      h('div', { class: 'field' }, h('label', { for: 'category', text: 'Category' }), select),
      h('div', { class: 'field' }, h('label', { for: 'chain', text: 'Chain' }), chainSelect),
      h('div', { class: 'field' }, h('label', { text: 'Coverage' }), watchToggle),
      h('div', { class: 'field' }, h('span', { class: 'sub', text: 'Token status' }), h('div', { class: 'tabs' }, pre, live)),
      h('span', { class: 'count', text: view.tab === 'pre-token' ? visibleRows().length + ' rows shown' : RADAR.live.length + ' live-token protocols' })
    );
  }

  function sortHead(key, label) {
    return h('th', { scope: 'col' },
      h('button', { type: 'button', onclick: function () { if (view.sort === key) view.dir = -view.dir; else { view.sort = key; view.dir = -1; } render(); } },
        label,
        view.sort === key ? h('span', { 'aria-hidden': 'true', text: view.dir < 0 ? ' v' : ' ^' }) : null
      )
    );
  }

  function chainLabel(r) {
    if (!r.chains || r.chains.length === 0) return 'an unnamed chain';
    var shown = r.chains.slice(0, 2).join(', ');
    return r.chains.length > 2 ? shown + ' +' + (r.chains.length - 2) : shown;
  }

  function shortChainLabel(r) {
    if (!r.chains || r.chains.length === 0) return 'an unnamed chain';
    return r.chains.slice(0, 2).join(', ');
  }

  function preTokenTable() {
    var list = orderedRows(visibleRows());
    if (list.length === 0) {
      return h('div', { class: 'panel' }, h('div', { class: 'empty' },
        h('h2', { text: 'No protocol matches that filter' }),
        h('p', { text: 'Clear the search or pick another category or chain to see the board again.' }),
        h('button', { class: 'button primary', type: 'button', text: 'Clear filters', onclick: function () { view.q = ''; view.category = 'all'; view.chain = 'all'; view.watchlistOnly = false; syncToHash(); render(); } })
      ));
    }
    // The bar is always against the board's largest implied value, so a row's bar means the same
    // thing whatever the sort or the filter is.
    var max = Math.max.apply(null, RADAR.rows.map(function (r) { return r.implied_value_usd; })) || 1;
    var tbody = h('tbody');
    list.forEach(function (r) {
      var growth = r.change_7d === null ? 'n/a' : fmtChange(r.change_7d);
      var growthClass = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
      var tr = h('tr', {
        'data-selected': view.selected === r.slug ? 'true' : 'false',
        tabindex: '0',
        onclick: function () { showDetail(r.slug); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); showDetail(r.slug); } }
      },
        h('td', { class: 'rank', text: String(r.rank) }),
        h('td', null, h('div', { class: 'name' },
          h('div', null, h('b', { text: r.name }), r.watchlist ? h('span', { class: 'badge', text: 'WATCHLIST' }) : null),
          h('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + chainLabel(r) })
        )),
        h('td', { class: 'num', text: fmtMoney(r.tvl_usd) }),
        h('td', { class: 'num ' + growthClass, text: growth }),
        h('td', { class: 'num', text: fmtAge(r.age_days) }),
        h('td', null, h('div', { class: 'implied' },
          h('div', { class: 'bar', 'aria-hidden': 'true' }, h('i', { style: 'width:' + Math.max(3, Math.round((r.implied_value_usd / max) * 100)) + '%' })),
          h('span', { class: 'num', text: fmtMoney(r.implied_value_usd) })
        )),
        h('td', null, h('span', { class: 'status', text: 'no token' }))
      );
      tbody.appendChild(tr);
    });
    return h('div', { class: 'panel' },
      h('div', { class: 'table-wrap' },
        h('table', null,
          h('caption', { class: 'sub', text: 'Pre-token protocols, strongest implied value first. Select a row for its model and farm plan.' }),
          h('thead', null, h('tr', null,
            sortHead('implied', 'Rank'),
            sortHead('name', 'Protocol'),
            sortHead('tvl', 'TVL'),
            sortHead('growth', '7d'),
            sortHead('age', 'Age'),
            sortHead('implied', 'Implied value'),
            h('th', { scope: 'col', text: 'Token' })
          )),
          tbody
        )
      )
    );
  }

  function liveTokenTable() {
    var tbody = h('tbody');
    RADAR.live.forEach(function (r) {
      tbody.appendChild(h('tr', null,
        h('td', { class: 'num', text: 'live' }),
        h('td', null, h('div', { class: 'name' }, h('b', { text: r.name }), h('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + shortChainLabel(r) }))),
        h('td', { class: 'num', text: fmtMoney(r.tvl_usd) }),
        h('td', { class: 'num ' + (r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtChange(r.change_7d) }),
        h('td', { class: 'num', text: fmtMoney(r.mcap_usd) }),
        h('td', null, h('span', { class: 'status live', text: 'already trades' }))
      ));
    });
    return h('div', { class: 'panel' },
      h('div', { class: 'table-wrap' },
        h('table', null,
          h('caption', { class: 'sub', text: 'Token live: these protocols already trade, so their market cap is a fact, not a model. They are set aside from the pre-token ranking.' }),
          h('thead', null, h('tr', null, h('th', { scope: 'col', text: 'Status' }), h('th', { scope: 'col', text: 'Protocol' }), h('th', { scope: 'col', text: 'TVL' }), h('th', { scope: 'col', text: '7d' }), h('th', { scope: 'col', text: 'Market cap' }), h('th', { scope: 'col', text: 'Token' }))),
          tbody
        )
      )
    );
  }

  function modelSection() {
    var m = RADAR.model;
    return h('section', { class: 'panel model' },
      h('h2', { text: 'How implied value is computed' }),
      h('p', { class: 'sub', text: 'Every row is scored by one function of the snapshot figures. No protocol name is special-cased, and no row is hand-picked.' }),
      h('div', { class: 'formula' },
        h('b', { text: 'implied = round( tvl_usd x ' + m.base_multiple + ' x growth x maturity x breadth )' }),
        h('div', { text: 'growth = 1 + clamp(change_7d, ' + m.growth_floor + ', ' + m.growth_cap + ') / 100 x ' + m.growth_weight }),
        h('div', { text: 'maturity = ' + m.maturity_floor + ' + min(age_days, ' + m.maturity_days + ') / ' + m.maturity_days + ' x ' + m.maturity_range + '  (age unknown: ' + m.unknown_age_days + ' days)' }),
        h('div', { text: 'breadth = 1 + min(chains - 1, ' + m.chain_cap + ') x ' + m.chain_weight + '  (one chain: 1.00, six or more: 1.25)' })
      ),
      h('div', { class: 'constants' },
        h('div', null, h('span', { text: 'Base multiple of TVL' }), h('b', { text: String(m.base_multiple) })),
        h('div', null, h('span', { text: 'Growth weight' }), h('b', { text: String(m.growth_weight) })),
        h('div', null, h('span', { text: 'Growth clamp' }), h('b', { text: m.growth_floor + ' to ' + m.growth_cap + '%' })),
        h('div', null, h('span', { text: 'Maturity range' }), h('b', { text: m.maturity_floor + ' to ' + (m.maturity_floor + m.maturity_range) })),
        h('div', null, h('span', { text: 'Maturity horizon' }), h('b', { text: (m.maturity_days / 365).toFixed(0) + ' years' })),
        h('div', null, h('span', { text: 'Chain breadth cap' }), h('b', { text: '1 + ' + m.chain_cap + ' x ' + m.chain_weight }))
      ),
      h('ul', { class: 'caveats' },
        h('li', null, h('b', { text: 'TVL is the dominant signal. ' }), 'A token scales with the value its protocol secures, so the board is mostly TVL order with growth, maturity and breadth as adjustments.'),
        h('li', null, h('b', { text: 'The early radar holds the watchlist rule. ' }), 'A protocol below the floor is ranked only when it is not a bridge, a liquid-staking receipt, a wrapped or staked product, a versioned pool or an exchange product: those are tokens that already trade, not launches waiting to happen.'),
        h('li', null, h('b', { text: 'Records no token is not has no token. ' }), 'The snapshot is DefiLlama\'s record. A protocol may have a token the record misses, and a ranked protocol may never launch one.'),
        h('li', null, h('b', { text: 'Implied value is this entry\'s claim. ' }), 'It is a model of what a launch would be worth, built from the snapshot alone. It is not a price, a prediction or investment advice.')
      )
    );
  }

  function pageFoot() {
    return h('footer', { class: 'foot' },
      h('span', { text: 'Source: ' + RADAR.source }),
      h('span', { text: 'Snapshot ' + RADAR.as_of + '. Model ' + RADAR.model_version + '. The board, the detail view and the farm plans are all computed from this snapshot; nothing is fetched, and nothing leaves this page.' })
    );
  }

  // --- The detail drawer ---

  var panel = h('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
  panel.addEventListener('close', function () { view.selected = null; syncToHash(); });

  function showDetail(slug) {
    var row = RADAR.rows.filter(function (r) { return r.slug === slug; })[0];
    if (!row) return;
    view.selected = slug;
    syncToHash();
    panel.textContent = '';
    var steps = farmPlan(row);
    var recomputed = recomputeValue(row, RADAR.model);
    var checkNote = recomputed === row.implied_value_usd
      ? ', the same number board.json carries.'
      : ', which differs from the board: the data would be stale.';
    panel.appendChild(h('div', { class: 'detail-head' },
      h('div', null,
        h('span', { class: 'brand-name', text: 'Rank ' + row.rank + ' of ' + RADAR.board_size + (row.watchlist ? ' · watchlist' : ' · early radar') }),
        h('h2', { id: 'detail-title', text: row.name }),
        h('p', { class: 'sub', text: (row.category || 'Other') + ' on ' + (row.chains && row.chains.length ? row.chains.join(', ') : 'an unnamed chain') })
      ),
      h('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: 'Close', onclick: function () { panel.close(); } })
    ));
    panel.appendChild(h('section', { class: 'detail-section' },
      h('h3', { text: 'Implied value' }),
      h('div', { class: 'equation' },
        h('div', null, h('span', { text: 'TVL x ' + RADAR.model.base_multiple }), h('b', { class: 'num', text: fmtMoney(row.tvl_usd * RADAR.model.base_multiple) })),
        h('div', null, h('span', { text: 'Seven-day growth' }), h('b', { class: 'num', text: fmtChange(row.change_7d) })),
        h('div', null, h('span', { text: 'Age with no token' }), h('b', { class: 'num', text: fmtAge(row.age_days) })),
        h('div', null, h('span', { text: 'Chains' }), h('b', { class: 'num', text: String(row.chains ? row.chains.length : 0) })),
        h('div', null, h('span', { text: 'Growth multiplier' }), h('b', { class: 'num', text: String(row.growth_multiplier) })),
        h('div', null, h('span', { text: 'Maturity multiplier' }), h('b', { class: 'num', text: String(row.maturity_multiplier) })),
        h('div', null, h('span', { text: 'Chain-breadth multiplier' }), h('b', { class: 'num', text: String(row.chain_multiplier) })),
        h('div', { class: 'total' }, h('span', { text: 'Implied value' }), h('b', { class: 'num', text: fmtMoney(row.implied_value_usd) }))
      ),
      h('p', { class: 'sub', text: 'Model ' + RADAR.model_version + ': the same function scores every protocol. The page recomputes this row as ' + fmtMoney(recomputed) + checkNote + ' This is an estimate, not a price.' })
    ));
    panel.appendChild(h('section', { class: 'detail-section' },
      h('div', { class: 'watch' }, h('b', { text: 'Watch out: ' }), cautionFor(row))
    ));
    panel.appendChild(h('section', { class: 'detail-section' },
      h('h3', { text: 'Farm plan' }),
      h('ol', { class: 'steps' }, steps.map(function (s) {
        var at = s.indexOf(' Cost: ');
        var action = at >= 0 ? s.slice(0, at) : s;
        var tail = at >= 0 ? s.slice(at + 1) : '';
        return h('li', null, h('b', { text: action }), h('span', { class: 'cost', text: tail }));
      }))
    ));
    if (typeof panel.showModal === 'function') {
      if (!panel.open) panel.showModal();
    } else {
      panel.setAttribute('open', '');
    }
  }

  // --- Render ---

  function render() {
    mount.textContent = '';
    var shell = h('div', { class: 'shell' });
    shell.appendChild(topBar());
    shell.appendChild(intro());
    shell.appendChild(filterBar());
    shell.appendChild(view.tab === 'pre-token' ? preTokenTable() : liveTokenTable());
    if (view.tab === 'pre-token') shell.appendChild(modelSection());
    shell.appendChild(pageFoot());
    mount.appendChild(shell);
    mount.setAttribute('aria-busy', 'false');
    if (!panel.isConnected) mount.appendChild(panel);
    if (view.selected) showDetail(view.selected);
  }

  syncFromHash();
  render();
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && panel.open) panel.close();
  });
})();
