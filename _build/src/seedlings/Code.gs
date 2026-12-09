/**
 * Greentopia seedling orders: backend for https://www.greentopia.jp/support/seedlings.html
 *
 * Lives inside the "Seedling Orders" Google Sheet owned by info@greentopia.jp
 * (Extensions > Apps Script). The Sheet is the source of truth:
 *   Inventory  one row per item, in display order. Edit qty_available, indoor_only and active freely.
 *   Orders     one row per order, appended by this script. Never edit the order_id or items_json columns.
 *
 * First time: run setup() once from the Apps Script editor, then Deploy > New deployment > Web app
 * (Execute as: Me, Who has access: Anyone). Send the web app URL to whoever maintains the website.
 *
 * To void an order and put its stock back: open the Orders tab, click any cell in that order's row,
 * then Greentopia > Cancel this order (returns stock).
 */

const CONFIG = {
  NOTIFY_EMAIL: 'info@greentopia.jp',   // gets a notice for every order
  SENDER_NAME: 'Greentopia Japan',
  REPLY_TO: 'info@greentopia.jp',
  INVENTORY: 'Inventory',
  ORDERS: 'Orders',
  TIMEZONE: 'Asia/Tokyo',
  MAX_PER_LINE: 500
};

const INV_HEADERS = ['id', 'category_en', 'category_ja', 'name_en', 'name_ja', 'qty_available', 'indoor_only', 'active'];
const ORD_HEADERS = ['order_id', 'received', 'name', 'contact', 'site_changed', 'site_change_details',
                     'items', 'note', 'language', 'status', 'items_json'];

// Starting stock, December 9, 2026. Only written by setup() when the Inventory tab is empty.
const SEED = [
  ['kale-bouquet-5', 'Kale', 'ケール', 'Kale Bouquet 5', 'ケールブーケ5', 35, false],
  ['kale-kitchen', 'Kale', 'ケール', 'Kitchen kale', '食べるケール', 26, false],
  ['kale-dino', 'Kale', 'ケール', 'Dino (lacinato)', 'ディノケール（カーボロネロ）', 21, false],
  ['kale-dwarf-siberian', 'Kale', 'ケール', 'Dwarf Siberian', 'ドワーフ・シベリアン', 21, false],
  ['kale-portuguese', 'Kale', 'ケール', 'Portuguese', 'ポルトガルケール', 14, false],
  ['kale-curled-monroe', 'Kale', 'ケール', 'Curled Monroe', 'カールドモンロー', 12, false],
  ['kale-scarlet', 'Kale', 'ケール', 'Scarlet', 'スカーレットケール', 9, false],
  ['kale-juicy-purple', 'Kale', 'ケール', 'Juicy Purple', 'ジューシーパープル', 9, false],
  ['kale-juliano', 'Kale', 'ケール', 'Juliano', 'ジュリアーノ', 8, false],
  ['chima-sanchu', 'Lettuce & salad greens', 'レタス・葉物野菜', 'Chima sanchu', 'チマサンチュ', 21, false],
  ['romaine-parris', 'Lettuce & salad greens', 'レタス・葉物野菜', 'Romaine (Parris)', 'ロメインレタス（パリス）', 14, false],
  ['sunny-lettuce', 'Lettuce & salad greens', 'レタス・葉物野菜', 'Sunny lettuce', 'サニーレタス', 14, false],
  ['butter-crunch', 'Lettuce & salad greens', 'レタス・葉物野菜', 'Butter crunch', 'バタークランチレタス', 14, false],
  ['spinach', 'Lettuce & salad greens', 'レタス・葉物野菜', 'Spinach', 'ほうれん草', 7, false],
  ['shungiku', 'Lettuce & salad greens', 'レタス・葉物野菜', 'Shungiku', '春菊', 2, false],
  ['arugula', 'Lettuce & salad greens', 'レタス・葉物野菜', 'Arugula', 'ルッコラ', 2, false],
  ['basil-sweet', 'Herbs', 'ハーブ', 'Sweet basil', 'スイートバジル', 8, true],
  ['basil-lemon', 'Herbs', 'ハーブ', 'Lemon basil', 'レモンバジル', 4, true],
  ['cilantro', 'Herbs', 'ハーブ', 'Cilantro', 'パクチー（コリアンダー）', 2, false],
  ['calendula', 'Edible flowers', '食用花', 'Calendula', 'キンセンカ（カレンデュラ）', 4, false],
  ['cornflower', 'Edible flowers', '食用花', 'Cornflower', 'ヤグルマギク（コーンフラワー）', 2, false],
  ['bouquet-curly-kale', 'Ready-made bouquets', 'ブーケ（完成品）', 'Curly Kale bouquet', 'カーリーケール・ブーケ', 20, false],
  ['bouquet-peppery', 'Ready-made bouquets', 'ブーケ（完成品）', 'Peppery bouquet', 'ペッパリー・ブーケ', 19, false],
  ['bouquet-lettuce', 'Ready-made bouquets', 'ブーケ（完成品）', 'Lettuce bouquet', 'レタス・ブーケ', 13, false]
];

/* ------------------------------------------------------------------ setup */

function setup() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  ss.setSpreadsheetTimeZone(CONFIG.TIMEZONE);

  const inv = sheetNamed_(ss, CONFIG.INVENTORY, true);
  if (inv.getLastRow() <= 1) {
    inv.getRange(1, 1, 1, INV_HEADERS.length).setValues([INV_HEADERS]);
    const rows = SEED.map(r => r.concat([true]));   // active = true
    inv.getRange(2, 1, rows.length, INV_HEADERS.length).setValues(rows);
    const checks = SpreadsheetApp.newDataValidation().requireCheckbox().build();
    inv.getRange(2, 7, rows.length + 200, 2).setDataValidation(checks);
    inv.getRange(2, 6, rows.length + 200, 1).setNumberFormat('0');
    styleHeader_(inv, INV_HEADERS.length);
    inv.setColumnWidth(1, 160); inv.setColumnWidths(2, 4, 190);
    console.log('Inventory tab filled with ' + rows.length + ' items.');
  } else {
    console.log('Inventory tab already has data, so it was left as it is.');
  }

  const ord = sheetNamed_(ss, CONFIG.ORDERS, false);
  if (ord.getLastRow() === 0) {
    ord.getRange(1, 1, 1, ORD_HEADERS.length).setValues([ORD_HEADERS]);
    styleHeader_(ord, ORD_HEADERS.length);
    ord.setColumnWidth(7, 360);
  }

  // Ask for the email permission now, so the first real order doesn't stall on it.
  console.log('Emails left today: ' + MailApp.getRemainingDailyQuota());
  console.log('Setup done. Next: Deploy > New deployment > Web app.');
}

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Greentopia')
    .addItem('Cancel this order (returns stock)', 'cancelSelectedOrder')
    .addToUi();
}

/* ------------------------------------------------------------------ web app */

function doGet() {
  const inv = readInventory_();
  return json_({ ok: true, items: publicStock_(inv), updated: new Date().toISOString() });
}

function doPost(e) {
  let req;
  try {
    req = JSON.parse(e.postData.contents);
  } catch (err) {
    return json_({ ok: false, error: 'bad_request' });
  }

  // Spam trap: real visitors never see or fill the "website" field.
  if (req.website) return json_({ ok: true, order_id: 'GT-0', ignored: true });

  const name = clean_(req.name, 100);
  const contact = clean_(req.contact, 200);
  if (!name || !contact) return json_({ ok: false, error: 'missing_fields' });
  const lang = req.lang === 'ja' ? 'ja' : 'en';

  const want = {};
  (Array.isArray(req.items) ? req.items : []).forEach(line => {
    const id = String((line && line.id) || '').slice(0, 60);
    const qty = Math.floor(Number(line && line.qty));
    if (id && qty > 0 && qty <= CONFIG.MAX_PER_LINE) want[id] = (want[id] || 0) + qty;
  });
  if (!Object.keys(want).length) return json_({ ok: false, error: 'empty' });

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return json_({ ok: false, error: 'busy' });

  let order;
  try {
    const inv = readInventory_();
    const byId = {};
    inv.items.forEach(it => { byId[it.id] = it; });

    // Re-check every line against the stock as it is right now.
    const changes = [];
    Object.keys(want).forEach(id => {
      const it = byId[id];
      const available = it && it.active ? it.qty : 0;
      if (want[id] > available) changes.push({ id: id, requested: want[id], available: available });
    });
    if (changes.length) {
      return json_({ ok: false, error: 'stock_changed', changes: changes, items: publicStock_(inv) });
    }

    const lines = [];
    Object.keys(want).forEach(id => {
      const it = byId[id];
      inv.sheet.getRange(it.row, inv.col.qty_available).setValue(it.qty - want[id]);
      lines.push({ id: id, qty: want[id], name_en: it.name_en, name_ja: it.name_ja });
    });

    const ord = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(CONFIG.ORDERS);
    const now = new Date();
    const id = 'GT-' + Utilities.formatDate(now, CONFIG.TIMEZONE, 'yyMMdd') + '-' +
               String(Math.max(ord.getLastRow(), 1)).padStart(3, '0');
    const siteChanged = req.site_changed === 'yes' ? 'yes' : (req.site_changed === 'no' ? 'no' : '');
    order = {
      id: id, when: now, name: name, contact: contact, lang: lang, lines: lines,
      siteChanged: siteChanged, siteDetails: clean_(req.site_change_details, 1000), note: clean_(req.note, 2000)
    };
    ord.appendRow([
      id, now, cell_(name), cell_(contact), siteChanged, cell_(order.siteDetails),
      lines.map(l => l.name_en + ' × ' + l.qty).join('\n'),
      cell_(order.note), lang, 'new', JSON.stringify(lines.map(l => ({ id: l.id, qty: l.qty })))
    ]);
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }

  let emailed = false;
  try { emailed = sendEmails_(order); } catch (err) { console.error('Email failed: ' + err); }
  return json_({ ok: true, order_id: order.id, emailed: emailed });
}

/* ------------------------------------------------------------------ cancel from the menu */

function cancelSelectedOrder() {
  const ui = SpreadsheetApp.getUi();
  const sheet = SpreadsheetApp.getActiveSheet();
  if (sheet.getName() !== CONFIG.ORDERS) { ui.alert('Open the Orders tab and click a cell in the order first.'); return; }
  const row = sheet.getActiveCell().getRow();
  if (row < 2) { ui.alert('Click a cell in an order row first.'); return; }
  const head = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  const c = name => head.indexOf(name) + 1;
  const values = sheet.getRange(row, 1, 1, head.length).getValues()[0];
  const orderId = values[c('order_id') - 1];
  if (String(values[c('status') - 1]).toLowerCase() === 'cancelled') { ui.alert(orderId + ' is already cancelled.'); return; }
  if (ui.alert('Cancel ' + orderId + ' and put its stock back?', ui.ButtonSet.YES_NO) !== ui.Button.YES) return;

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const lines = JSON.parse(values[c('items_json') - 1] || '[]');
    const inv = readInventory_();
    const byId = {};
    inv.items.forEach(it => { byId[it.id] = it; });
    const missing = [];
    lines.forEach(l => {
      const it = byId[l.id];
      if (it) inv.sheet.getRange(it.row, inv.col.qty_available).setValue(it.qty + l.qty);
      else missing.push(l.id + ' × ' + l.qty);
    });
    sheet.getRange(row, c('status')).setValue('cancelled');
    SpreadsheetApp.flush();
    ui.alert(orderId + ' cancelled and stock returned.' +
             (missing.length ? '\nNot found in Inventory, so not returned: ' + missing.join(', ') : ''));
  } finally {
    lock.releaseLock();
  }
}

/* ------------------------------------------------------------------ emails */

function sendEmails_(o) {
  const when = Utilities.formatDate(o.when, CONFIG.TIMEZONE, 'yyyy-MM-dd HH:mm');
  const listBoth = o.lines.map(l => '  • ' + l.name_en + ' (' + l.name_ja + ') × ' + l.qty).join('\n');
  const listEn = o.lines.map(l => '  • ' + l.name_en + ' × ' + l.qty).join('\n');
  const listJa = o.lines.map(l => '  ・' + l.name_ja + ' × ' + l.qty).join('\n');
  const customerEmail = isEmail_(o.contact) ? o.contact : '';

  MailApp.sendEmail({
    to: CONFIG.NOTIFY_EMAIL,
    subject: 'New seedling order ' + o.id + ' from ' + o.name,
    name: CONFIG.SENDER_NAME,
    replyTo: customerEmail || CONFIG.REPLY_TO,
    body: [
      'Order ' + o.id + ', received ' + when,
      '',
      'Name: ' + o.name,
      'Contact: ' + o.contact,
      'Anything changed at their site: ' + (o.siteChanged || 'not answered') + (o.siteDetails ? ' — ' + o.siteDetails : ''),
      'Comments: ' + (o.note || '(none)'),
      'Language: ' + o.lang,
      '',
      'Items:',
      listBoth,
      '',
      customerEmail ? 'A confirmation was emailed to the customer.' : 'No email address given (LINE or other), so no confirmation was sent.',
      'Stock has already been reduced in the Inventory tab.'
    ].join('\n')
  });

  if (!customerEmail) return false;
  const ja = o.lang === 'ja';
  const T = ja ? {
    subject: '【Greentopia】苗のご注文を承りました（' + o.id + '）',
    hello: o.name + ' 様',
    thanks: 'Greentopiaの苗をご注文いただき、ありがとうございます。以下の内容で承りました。',
    orderNo: '注文番号', received: '受付日時', item: '品目', qty: '数量', comments: 'コメント',
    delivery: 'お届けについては、これまでどおり担当者よりご連絡いたします。',
    reply: '内容の変更やご質問は、このメールにご返信ください。'
  } : {
    subject: 'Your Greentopia seedling order ' + o.id,
    hello: 'Hi ' + o.name + ',',
    thanks: 'Thank you for your seedling order. Here is what we received.',
    orderNo: 'Order number', received: 'Received', item: 'Item', qty: 'Qty', comments: 'Your comments',
    delivery: "We'll be in touch about delivery as usual.",
    reply: 'To change anything or ask a question, just reply to this email.'
  };
  const nameOf = l => ja ? l.name_ja : l.name_en;

  const plain = [
    T.hello, '', T.thanks, '',
    T.orderNo + ': ' + o.id,
    T.received + ': ' + when, '',
    o.lines.map(l => '  ' + nameOf(l) + ' × ' + l.qty).join('\n'), '',
    o.note ? T.comments + ': ' + o.note + '\n' : '',
    T.delivery, T.reply, '',
    'Greentopia Japan', 'info@greentopia.jp · www.greentopia.jp'
  ].join('\n');

  const cell = 'padding:8px 0;border-bottom:1px solid #DBE2D6;';
  const rows = o.lines.map(l =>
    '<tr><td style="' + cell + '">' + esc_(nameOf(l)) + '</td>' +
    '<td style="' + cell + 'text-align:right;white-space:nowrap;">× ' + l.qty + '</td></tr>').join('');
  const html =
    '<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.6;color:#14201A;max-width:560px;">' +
    '<p>' + esc_(T.hello) + '</p>' +
    '<p>' + esc_(T.thanks) + '</p>' +
    '<p style="margin:18px 0 4px;"><strong>' + esc_(T.orderNo) + ':</strong> ' + esc_(o.id) + '<br>' +
    '<strong>' + esc_(T.received) + ':</strong> ' + esc_(when) + '</p>' +
    '<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;margin:8px 0 18px;">' +
    '<tr><th align="left" style="' + cell + 'font-size:12px;color:#5C6B62;">' + esc_(T.item) + '</th>' +
    '<th align="right" style="' + cell + 'font-size:12px;color:#5C6B62;">' + esc_(T.qty) + '</th></tr>' + rows + '</table>' +
    (o.note ? '<p><strong>' + esc_(T.comments) + ':</strong> ' + esc_(o.note).replace(/\n/g, '<br>') + '</p>' : '') +
    '<p>' + esc_(T.delivery) + '<br>' + esc_(T.reply) + '</p>' +
    '<p style="margin-top:24px;color:#5C6B62;font-size:13px;">Greentopia Japan<br>' +
    '<a href="mailto:info@greentopia.jp" style="color:#1E6B47;">info@greentopia.jp</a> · ' +
    '<a href="https://www.greentopia.jp/" style="color:#1E6B47;">www.greentopia.jp</a></p>' +
    '</div>';

  MailApp.sendEmail({
    to: customerEmail,
    subject: T.subject,
    name: CONFIG.SENDER_NAME,
    replyTo: CONFIG.REPLY_TO,
    body: plain,
    htmlBody: html
  });
  return true;
}

/* ------------------------------------------------------------------ helpers */

function readInventory_() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(CONFIG.INVENTORY);
  const values = sheet.getDataRange().getValues();
  const head = values[0].map(h => String(h).trim());
  const col = {};
  INV_HEADERS.forEach(h => { col[h] = head.indexOf(h) + 1; });
  const items = [];
  for (let r = 1; r < values.length; r++) {
    const v = values[r];
    const id = String(v[col.id - 1] || '').trim();
    if (!id) continue;
    items.push({
      row: r + 1,
      id: id,
      category_en: String(v[col.category_en - 1] || ''),
      category_ja: String(v[col.category_ja - 1] || ''),
      name_en: String(v[col.name_en - 1] || ''),
      name_ja: String(v[col.name_ja - 1] || ''),
      qty: Math.max(0, Math.floor(Number(v[col.qty_available - 1]) || 0)),
      indoor: v[col.indoor_only - 1] === true || String(v[col.indoor_only - 1]).toUpperCase() === 'TRUE',
      active: v[col.active - 1] === true || String(v[col.active - 1]).toUpperCase() === 'TRUE'
    });
  }
  return { sheet: sheet, col: col, items: items };
}

function publicStock_(inv) {
  return inv.items.filter(it => it.active).map(it => ({
    id: it.id, category_en: it.category_en, category_ja: it.category_ja,
    name_en: it.name_en, name_ja: it.name_ja, qty: it.qty, indoor_only: it.indoor
  }));
}

function sheetNamed_(ss, name, useFirstIfEmpty) {
  let sh = ss.getSheetByName(name);
  if (sh) return sh;
  const first = ss.getSheets()[0];
  if (useFirstIfEmpty && first.getLastRow() === 0 && first.getLastColumn() === 0) {
    first.setName(name);
    return first;
  }
  return ss.insertSheet(name);
}

function styleHeader_(sh, n) {
  sh.getRange(1, 1, 1, n).setFontWeight('bold').setBackground('#E2EFE7');
  sh.setFrozenRows(1);
}

// Trim and cap length.
function clean_(v, max) {
  return String(v == null ? '' : v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, max);
}

// Stop customer text from being read as a spreadsheet formula when written to the Sheet.
function cell_(s) {
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

// Escape text for the HTML email.
function esc_(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function isEmail_(s) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(s));
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
