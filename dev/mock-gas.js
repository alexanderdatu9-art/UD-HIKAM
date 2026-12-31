/**
 * Tiruan (mock) layanan Google Apps Script untuk uji coba lokal tanpa Google.
 * Meniru perilaku penting Spreadsheet: string tanggal/angka otomatis dikonversi
 * kecuali kolom diformat teks '@'.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');

function createGas() {
  let OFFSET = 0; // geser waktu (ms) untuk uji tutup bulan
  const HostDate = Date;
  class FakeDate extends HostDate {
    constructor(...a) { if (!a.length) super(HostDate.now() + OFFSET); else super(...a); }
    static now() { return HostDate.now() + OFFSET; }
  }

  let idSeq = 1;
  const newId = p => p + '_' + (idSeq++).toString(36) + crypto.randomBytes(4).toString('hex');
  const books = {};
  const files = {};
  const folders = {};
  const stats = { reads: 0, writes: 0 };

  /* ---------- Spreadsheet ---------- */
  function convert(v, fmt) {
    if (fmt === '@' || typeof v !== 'string') return v;
    if (/^\d{4}-\d{2}-\d{2}( \d{2}:\d{2}(:\d{2})?)?$/.test(v)) return new FakeDate(v.replace(' ', 'T') + (v.length === 10 ? 'T00:00:00' : '') + '+07:00');
    if (/^-?\d+(\.\d+)?$/.test(v) && !/^0\d/.test(v)) return Number(v);
    if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v); // Sheets juga membuang nol di depan
    return v;
  }
  function Sheet(name) {
    this.name = name;
    this.rows = Array.from({ length: 1000 }, () => new Array(26).fill(''));
    this.fmt = Array.from({ length: 1000 }, () => new Array(26).fill(''));
    this.maxCols = 26;
  }
  Sheet.prototype = {
    getName() { return this.name; },
    getMaxRows() { return this.rows.length; },
    getMaxColumns() { return this.maxCols; },
    getLastRow() {
      for (let i = this.rows.length - 1; i >= 0; i--) if (this.rows[i].some(v => v !== '' && v !== null)) return i + 1;
      return 0;
    },
    setFrozenRows() { },
    insertRowsAfter(after, n) {
      const fmtSrc = this.fmt[after - 1] || new Array(this.maxCols).fill('');
      this.rows.splice(after, 0, ...Array.from({ length: n }, () => new Array(this.maxCols).fill('')));
      this.fmt.splice(after, 0, ...Array.from({ length: n }, () => fmtSrc.slice()));
    },
    deleteRows(start, n) { this.rows.splice(start - 1, n); this.fmt.splice(start - 1, n); },
    insertColumnsAfter(after, n) { this.maxCols += n; this.rows.forEach(r => r.splice(after, 0, ...new Array(n).fill(''))); this.fmt.forEach(r => r.splice(after, 0, ...new Array(n).fill(''))); },
    deleteColumns(start, n) { this.maxCols -= n; this.rows.forEach(r => r.splice(start - 1, n)); this.fmt.forEach(r => r.splice(start - 1, n)); },
    getRange(r, c, nr, nc) {
      nr = nr || 1; nc = nc || 1;
      if (r < 1 || c < 1 || r + nr - 1 > this.rows.length || c + nc - 1 > this.maxCols) {
        throw new Error(`Range di luar ukuran sheet ${this.name}: r${r} c${c} ${nr}x${nc} (max ${this.rows.length}x${this.maxCols})`);
      }
      return new Range(this, r, c, nr, nc);
    }
  };
  function Range(sh, r, c, nr, nc) { Object.assign(this, { sh, r, c, nr, nc }); }
  Range.prototype = {
    getValues() {
      stats.reads++;
      const out = [];
      for (let i = 0; i < this.nr; i++) out.push(this.sh.rows[this.r - 1 + i].slice(this.c - 1, this.c - 1 + this.nc).map(v => v instanceof HostDate ? new FakeDate(v.getTime()) : v));
      return out;
    },
    setValues(v) {
      stats.writes++;
      if (v.length !== this.nr || v.some(row => row.length !== this.nc)) throw new Error('setValues: ukuran data tidak cocok dengan range');
      for (let i = 0; i < this.nr; i++) for (let j = 0; j < this.nc; j++) {
        const f = this.sh.fmt[this.r - 1 + i][this.c - 1 + j];
        let val = v[i][j];
        if (val === undefined || val === null) val = '';
        if (typeof val === 'object' && !(val instanceof HostDate)) throw new Error('setValues: nilai objek tidak valid');
        this.sh.rows[this.r - 1 + i][this.c - 1 + j] = convert(val, f);
      }
      return this;
    },
    clearContent() { for (let i = 0; i < this.nr; i++) for (let j = 0; j < this.nc; j++) this.sh.rows[this.r - 1 + i][this.c - 1 + j] = ''; return this; },
    setNumberFormat(f) { for (let i = 0; i < this.nr; i++) for (let j = 0; j < this.nc; j++) this.sh.fmt[this.r - 1 + i][this.c - 1 + j] = f; return this; },
    setFontWeight() { return this; },
    setBackground() { return this; }
  };
  function Book(name) {
    this.id = newId('ss'); this.name = name; this.sheets = [new Sheet('Sheet1')];
    books[this.id] = this;
    files[this.id] = makeFile(this.id, name);
  }
  Book.prototype = {
    getId() { return this.id; },
    getUrl() { return 'https://docs.google.com/spreadsheets/d/' + this.id; },
    getSheetByName(n) { return this.sheets.find(s => s.name === n) || null; },
    insertSheet(n) { const s = new Sheet(n); this.sheets.push(s); return s; },
    getSheets() { return this.sheets.slice(); },
    deleteSheet(s) { this.sheets.splice(this.sheets.indexOf(s), 1); }
  };

  /* ---------- Drive ---------- */
  function makeFile(id, name, blob) {
    return {
      id, name, trashed: false, blob, parent: null, created: new FakeDate(),
      getId() { return this.id; }, getName() { return this.name; },
      moveTo(f) { this.parent = f.id; return this; },
      setTrashed(t) { this.trashed = t; },
      setSharing() { this.shared = true; },
      getDateCreated() { return this.created; },
      makeCopy(name, folder) { const c = makeFile(newId('file'), name); c.parent = folder.id; files[c.id] = c; return c; }
    };
  }
  function iter(arr) { let i = 0; return { hasNext: () => i < arr.length, next: () => arr[i++] }; }
  function makeFolder(name, parent) {
    const f = {
      id: newId('fld'), name, parent,
      getId() { return this.id; }, getName() { return this.name; }, getUrl() { return 'https://drive.google.com/drive/folders/' + this.id; },
      createFolder(n) { return makeFolder(n, this.id); },
      getFoldersByName(n) { return iter(Object.values(folders).filter(x => x.parent === this.id && x.name === n)); },
      createFile(blob) { const fl = makeFile(newId('img'), blob.name, blob); fl.parent = this.id; files[fl.id] = fl; return fl; },
      getFiles() { return iter(Object.values(files).filter(x => x.parent === this.id && !x.trashed)); }
    };
    folders[f.id] = f;
    return f;
  }

  const props = {};
  const cache = {};
  const tzFmt = (d, tz, fmt) => {
    const parts = {};
    new Intl.DateTimeFormat('en-GB', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
      .formatToParts(d).forEach(p => { parts[p.type] = p.value; });
    if (parts.hour === '24') parts.hour = '00';
    return fmt.replace('yyyy', parts.year).replace('MM', parts.month).replace('dd', parts.day)
      .replace('HH', parts.hour).replace('mm', parts.minute).replace('ss', parts.second);
  };

  const gas = {
    Date: FakeDate,
    console: { log() { }, error: (...a) => console.error('[GAS]', ...a) },
    Logger: { log: (...a) => console.log('[GAS Logger]', ...a) },
    SpreadsheetApp: {
      create: n => new Book(n),
      openById: id => { if (!books[id]) throw new Error('Spreadsheet tidak ada: ' + id); return books[id]; }
    },
    DriveApp: {
      Access: { ANYONE_WITH_LINK: 'ANYONE_WITH_LINK' }, Permission: { VIEW: 'VIEW' },
      createFolder: n => makeFolder(n, null),
      getFolderById: id => { if (!folders[id]) throw new Error('Folder tidak ada'); return folders[id]; },
      getFileById: id => { if (!files[id]) throw new Error('File tidak ada'); return files[id]; }
    },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => (k in props ? props[k] : null), setProperty: (k, v) => { props[k] = String(v); },
      getProperties: () => Object.assign({}, props), deleteProperty: k => { delete props[k]; } }) },
    CacheService: {
      getScriptCache: () => ({
        get: k => (k in cache ? cache[k] : null), put: (k, v) => { if (String(v).length > 100000) throw new Error('Cache value terlalu besar'); cache[k] = String(v); },
        remove: k => { delete cache[k]; }, getAll: ks => { const o = {}; ks.forEach(k => { if (k in cache) o[k] = cache[k]; }); return o; },
        putAll: m => Object.keys(m).forEach(k => { cache[k] = String(m[k]); })
      })
    },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => { } }) },
    Session: { getScriptTimeZone: () => 'Asia/Jakarta' },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'sha256' }, Charset: { UTF_8: 'utf8' },
      getUuid: () => crypto.randomUUID(),
      computeDigest: (alg, s) => Array.from(crypto.createHash('sha256').update(String(s), 'utf8').digest()).map(b => (b > 127 ? b - 256 : b)),
      formatDate: (d, tz, fmt) => tzFmt(d, tz, fmt),
      base64Decode: s => Array.from(Buffer.from(s, 'base64')),
      newBlob: (bytes, mime, name) => ({ bytes, mime, name })
    },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: s => ({ content: s, setMimeType() { return this; } }) },
    ScriptApp: {
      WeekDay: { SUNDAY: 'SUNDAY' },
      getProjectTriggers: () => [], deleteTrigger() { },
      newTrigger: () => { const t = { timeBased: () => t, onMonthDay: () => t, atHour: () => t, onWeekDay: () => t, create: () => t }; return t; }
    }
  };

  const ctx = vm.createContext(gas);
  const dir = path.join(__dirname, '..', 'apps-script');
  // urutan sama seperti di editor Apps Script
  ['Code.gs', 'Setup.gs', 'Master.gs', 'Transaksi.gs', 'Arsip.gs', 'Pengiriman.gs'].forEach(f => {
    vm.runInContext(fs.readFileSync(path.join(dir, f), 'utf8'), ctx, { filename: f });
  });

  return {
    ctx, books, files, props, cache, stats,
    run: (fn, ...args) => ctx[fn](...args),
    post: body => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(body) } }).content),
    shiftDays: d => { OFFSET += d * 86400000; },
    setOffsetMs: ms => { OFFSET = ms; },
    book: () => books[props.MAIN_ID]
  };
}

module.exports = { createGas };
