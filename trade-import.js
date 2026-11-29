// Trade-file formats use broker calendar dates, independent of browser timezone.
const HJImport = (() => {
  function rows(text, delimiter = ',') {
    const result = [];
    let row = [], field = '', quoted = false;
    const endRow = () => {
      row.push(field);
      if (row.some(cell => cell.trim())) result.push(row);
      row = [];
      field = '';
    };
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (ch === '"') {
        if (quoted && text[i + 1] === '"') { field += '"'; i++; }
        else quoted = !quoted;
      } else if (!quoted && ch === delimiter) {
        row.push(field); field = '';
      } else if (!quoted && (ch === '\n' || ch === '\r')) {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        endRow();
      } else field += ch;
    }
    if (quoted) throw new Error('Unclosed quoted field in trade file.');
    endRow();
    return result;
  }

  function csvField(value) {
    const text = String(value ?? '');
    return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
  }

  function date(value) {
    const match = String(value || '').trim().match(/^(\d{4})[./-](\d{1,2})[./-](\d{1,2})(?:\b|T)/);
    if (!match) return '';
    const day = [match[1], match[2].padStart(2, '0'), match[3].padStart(2, '0')].join('-');
    const d = new Date(day + 'T12:00:00Z');
    return Number.isFinite(d.getTime()) && d.toISOString().startsWith(day) ? day : '';
  }

  function journalRows(table) {
    const [header, ...data] = table;
    const keys = header.map(k => k.trim().toLowerCase());
    return data.map(row => {
      const get = key => row[keys.indexOf(key)] ?? '';
      const trade = { symbol: get('symbol').trim().toUpperCase(), dir: get('direction').trim(),
        outcome: get('outcome').trim() || 'Manual', strategy: get('strategy'), notes: get('notes'),
        sessionDate: date(get('sessiondate')), brokerTicket: get('brokerticket').trim() };
      for (const key of ['entry','lots','sl','tp','pips','gross','fee','net','rr']) trade[key] = Number(get(key)) || 0;
      for (const key of ['commission','swap']) {
        if (get(key).trim()) trade[key] = Number(get(key));
      }
      if (!get('net').trim()) trade.net = trade.gross - trade.fee;
      return trade;
    }).filter(t => t.symbol && t.dir);
  }

  function brokerRows(table, pipSize) {
    if (!table.length) return [];
    const [header, ...data] = table;
    const keys = header.map(k => k.toLowerCase().replace(/[^a-z0-9]/g, ''));
    const col = (...names) => names.map(name => keys.indexOf(name)).find(i => i >= 0);
    const repeated = name => keys.indexOf(name) !== keys.lastIndexOf(name) ? keys.lastIndexOf(name) : undefined;
    const entry = col('openprice','entry','price'), exit = col('closeprice','exitprice') ?? repeated('price');
    const opened = col('opentime','time'), closed = col('closetime') ?? repeated('time') ?? (keys.includes('opentime') ? col('time') : undefined);
    const trades = [];
    for (const row of data) {
      const get = i => (row[i] || '').trim();
      const num = i => Number(get(i).replace(/\s/g,'')) || 0;
      const symbol = get(col('symbol','item','pair','instrument')).toUpperCase();
      const side = get(col('type','side','direction')).toLowerCase();
      const lots = parseFloat(get(col('volume','lots','size','amount')));
      if (!symbol || !['buy','sell','long','short'].includes(side) || !(lots > 0)) continue;
      const dir = ['buy','long'].includes(side) ? 'Long' : 'Short';
      const open = num(entry), close = num(exit), sl = num(col('sl','stoploss')), tp = num(col('tp','takeprofit'));
      const commission = num(col('commission','comm')), swap = num(col('swap','rollover'));
      const gross = num(col('gross','grossprofit','profit','pnl','pl'));
      const fee = get(col('fee')) ? num(col('fee')) : Number((-(commission + swap + num(col('taxes')))).toPrecision(15));
      const reportedNet = col('net','netprofit','netpnl');
      const net = get(reportedNet) ? num(reportedNet) : Number((gross-fee).toPrecision(15));
      const unit = pipSize(symbol);
      trades.push({ symbol, dir, lots, entry: open, sl, tp,
        pips: open && close && unit ? +(Math.abs(close-open)/unit).toFixed(1) : 0,
        gross, fee, net, commission, swap, outcome: gross > 0 ? 'TP' : gross < 0 ? 'SL' : 'BE',
        rr: sl && tp && open !== sl ? +(Math.abs((tp-open)/(open-sl))).toFixed(2) : 0,
        brokerTicket: get(col('ticket','position','positionid','id')), strategy: get(col('strategy')) || 'MT5 Import',
        notes: get(col('comment')) || 'Imported from MT5', sessionDate: date(get(closed)) || date(get(opened)) });
    }
    return trades;
  }

  return { rows, csvField, date, journalRows, brokerRows };
})();
