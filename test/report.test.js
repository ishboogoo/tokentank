// The History export: an Excel workbook with several sheets, or a plain CSV.
const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('zlib');
const I18n = require('../src/i18n');
const report = require('../src/core/report');
const { writeXlsx, colName, excelDate, sheetNames, crc32 } = require('../src/core/xlsx');

const history = {
  start: '2026-12-01',
  end: '2026-12-03',
  services: [
    { id: 'a', name: 'Claude', currency: 'USD', daily: [{ date: '2026-12-01', usd: 2 }, { date: '2026-12-03', usd: 3 }], itemDaily: { 'claude-opus-5-5': { '2026-12-01': 1.5, '2026-12-03': 3 }, 'claude-haiku-5-5': { '2026-12-01': 0.5 } } },
    { id: 'b', name: 'Fireworks, "AI"', currency: 'USD', daily: [{ date: '2026-12-02', usd: 1 }], itemDaily: {} },
    { id: 'c', name: 'Grok', error: 'Grok is having trouble right now.' },
  ],
};
const platforms = [
  { id: 'a', type: 'anthropic', name: 'Claude', options: { breakdown: 'model' } },
  { id: 'b', type: 'fireworks', name: 'Fireworks, "AI"', options: { breakdown: 'model' } },
];
const latest = {
  a: { result: { spend: 5, currency: 'USD', daily: history.services[0].daily }, gauge: { kind: 'credits', remaining: 20, overage: 1.25, grants: [{ label: 'Monthly API credit', amount: 25, left: 20, monthly: true, renews: '2026-12-20', daysLeft: 16.5, asOf: '2026-11-19', covers: ['messages_api'] }] } },
  b: { result: { spend: 1, currency: 'USD', daily: history.services[1].daily }, gauge: { kind: 'spend', limit: 50 } },
};
const now = new Date('2026-12-03T12:00:00Z');
const subs = [{ name: 'Claude Max', amount: 100, currency: 'USD' }, { name: 'Local plan', amount: 3000, currency: 'JPY' }];
const sheets = () => report.buildSheets({ history, platforms, latest, subscriptions: subs, now });
const cellValues = (sheet) => sheet.rows.map((r) => (r || []).map((c) => (c && typeof c === 'object' ? c.v : c)));

function unzip(buf) {
  const files = {};
  let i = buf.length - 22;
  while (buf.readUInt32LE(i) !== 0x06054b50) i--;
  const count = buf.readUInt16LE(i + 10);
  let p = buf.readUInt32LE(i + 16);
  for (let n = 0; n < count; n++) {
    assert.equal(buf.readUInt32LE(p), 0x02014b50);
    const csize = buf.readUInt32LE(p + 20), nameLen = buf.readUInt16LE(p + 28), extra = buf.readUInt16LE(p + 30), comment = buf.readUInt16LE(p + 32), off = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nameLen).toString('utf8');
    const lnLen = buf.readUInt16LE(off + 26), lxLen = buf.readUInt16LE(off + 28);
    const data = zlib.inflateRawSync(buf.slice(off + 30 + lnLen + lxLen, off + 30 + lnLen + lxLen + csize));
    assert.equal(crc32(data), buf.readUInt32LE(p + 16), `crc of ${name}`);
    files[name] = data.toString('utf8');
    p += 46 + nameLen + extra + comment;
  }
  return files;
}

test('the workbook has a summary, daily, by-item, details and credits sheet', () => {
  assert.deepEqual(sheets().map((s) => s.name), ['Summary', 'Daily', 'By item', 'Details', 'Credits']);
});

test('summary: period totals per service, this month, subscriptions and the whole bill', () => {
  const [sum] = sheets();
  const v = cellValues(sum);
  const row = (label) => v.find((r) => r[0] === label);
  assert.equal(row('Claude')[2], 5);
  assert.equal(row('Fireworks, "AI"')[2], 1);
  const totals = sum.rows.filter((r) => r && r[0] && r[0].v === 'Total (USD)');
  assert.equal(totals[0][2].v, 6);
  assert.match(totals[0][2].f, /^SUMIF\(/);
  assert.equal(totals[2][2].v, 100, 'subscriptions in other currencies are listed but not added to USD');
  assert.ok(v.some((r) => r[0] === 'Local plan' && r[1] === 'JPY' && r[2] === 3000));
  const bill = v.find((r) => String(r[0]).startsWith('This month’s AI bill'));
  assert.equal(bill[2], 106);
  assert.ok(v.some((r) => String(r[0]).includes('Grok is having trouble')), 'errors are noted');
  const claudeMonth = v.filter((r) => r[0] === 'Claude')[1];
  assert.deepEqual(claudeMonth.slice(2, 5), [5, 20, 1.25]);
});

test('daily: every day of the period, one column per service, totals that add up', () => {
  const daily = sheets()[1];
  const v = cellValues(daily);
  assert.deepEqual(v[0], ['Date', 'Claude (USD)', 'Fireworks, "AI" (USD)', 'Total (USD)']);
  assert.deepEqual(v.slice(1, 4).map((r) => r[0]), ['2026-12-01', '2026-12-02', '2026-12-03']);
  assert.deepEqual(v.slice(1, 4).map((r) => r[3]), [2, 1, 3]);
  assert.deepEqual(v[4].slice(1), [5, 1, 6]);
  assert.equal(daily.rows[1][3].f, 'B2+C2');
  assert.deepEqual(daily.freeze, { rows: 1, cols: 1 });
});

test('by item and details split spend by model, and services without items show All', () => {
  const [, , items, det] = sheets();
  const v = cellValues(items);
  assert.deepEqual(v[1].slice(0, 5), ['Claude', 'Model', 'claude-opus-5-5', 'USD', 4.5]);
  assert.equal(v.find((r) => r[0] === 'Fireworks, "AI"')[2], 'All');
  assert.equal(cellValues(det).length, 1 + 4);
  assert.equal(items.filter, `A1:F${items.rows.length}`);
});

test('credits: amount, used, left and the refill date', () => {
  const cr = cellValues(sheets()[4]);
  assert.deepEqual(cr[1].slice(0, 7), ['Claude', 'Monthly API credit', 'Monthly', 'USD', 25, 5, 20]);
  assert.equal(cr[1][7], '2026-12-20');
  assert.equal(cr[1][10], 'No');
});

test('the .xlsx is a valid zip with the parts Excel needs, and formulas carry their values', () => {
  const files = unzip(writeXlsx(sheets()));
  for (const part of ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet5.xml']) assert.ok(files[part], part);
  assert.match(files['xl/workbook.xml'], /<sheet name="Summary" sheetId="1" r:id="rId1"\/>/);
  assert.match(files['xl/worksheets/sheet2.xml'], /<pane xSplit="1" ySplit="1" topLeftCell="B2"/);
  assert.match(files['xl/worksheets/sheet2.xml'], /<f>B2\+C2<\/f><v>2<\/v>/);
  assert.match(files['xl/worksheets/sheet1.xml'], /Fireworks, &quot;AI&quot;/);
  assert.match(files['xl/worksheets/sheet2.xml'], /<c r="A2" s="6"><v>46357<\/v><\/c>/, 'dates are real Excel dates');
});

test('sheet names and cells are safe for Excel', () => {
  assert.deepEqual(sheetNames([{ name: 'a/b:c' }, { name: 'A/B:C' }, { name: 'x'.repeat(40) }]), ['a b c', 'A B C 2', 'x'.repeat(31)]);
  assert.equal(colName(0), 'A');
  assert.equal(colName(25), 'Z');
  assert.equal(colName(26), 'AA');
  assert.equal(excelDate('1900-03-01'), 61);
  const files = unzip(writeXlsx([{ name: 'S', rows: [['bad\u0001char <tag> & more']] }]));
  assert.match(files['xl/worksheets/sheet1.xml'], /badchar &lt;tag&gt; &amp; more/);
});

test('labels and sheet names follow the interface language', () => {
  try {
    I18n.setLanguage('ja', 'en-US');
    const s = sheets();
    assert.deepEqual(s.map((x) => x.name), ['概要', '日別', '項目別', '明細', 'クレジット']);
    assert.equal(s[1].rows[0][0].v, '日付');
  } finally {
    I18n.setLanguage('en', 'en-US');
  }
});

test('the CSV keeps English headers and one row per day, service and item', () => {
  const csv = report.toCsv(history);
  const lines = csv.trim().split('\r\n');
  assert.equal(lines[0], 'date,service,item,amount,currency');
  assert.deepEqual(lines.slice(1), [
    '2026-12-01,Claude,claude-haiku-5-5,0.5,USD',
    '2026-12-01,Claude,claude-opus-5-5,1.5,USD',
    '2026-12-02,"Fireworks, ""AI""",All,1,USD',
    '2026-12-03,Claude,claude-opus-5-5,3,USD',
  ]);
});
