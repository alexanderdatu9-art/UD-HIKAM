/**
 * ============================================================
 *  APLIKASI INVENTORI TOKO — BACKEND (Google Apps Script)
 *  Code.gs : skema database, router API, sesi login, helper
 * ============================================================
 */

/** Struktur setiap sheet (urutan kolom = urutan di spreadsheet). */
const SCHEMA = {
  Users: ['id', 'username', 'password_hash', 'salt', 'nama', 'role', 'aktif', 'dibuat'],
  Barang: ['id', 'kode', 'nama', 'kategori', 'satuan_dasar', 'harga_beli', 'stok', 'stok_minimum', 'foto_ids', 'aktif', 'dibuat', 'diubah'],
  Barang_Satuan: ['id', 'barang_id', 'satuan', 'isi', 'harga_jual', 'barcode'],
  Pelanggan: ['id', 'nama', 'hp', 'alamat', 'catatan', 'aktif', 'dibuat'],
  Supplier: ['id', 'nama', 'hp', 'alamat', 'catatan', 'aktif', 'dibuat'],
  Transaksi: ['id', 'tanggal', 'jenis', 'pihak_id', 'pihak_nama', 'subtotal', 'diskon_item', 'diskon_nota', 'total', 'dibayar', 'sisa',
    'status', 'hutang', 'metode', 'jatuh_tempo', 'keterangan', 'hpp', 'user_id', 'user_nama', 'batal_oleh', 'batal_alasan', 'bayar_tunai', 'bayar_transfer', 'rekening', 'ongkir'],
  Transaksi_Detail: ['id', 'transaksi_id', 'tanggal', 'jenis', 'barang_id', 'nama_barang', 'satuan', 'isi', 'qty', 'harga', 'diskon', 'subtotal', 'hpp'],
  Pembayaran: ['id', 'transaksi_id', 'tanggal', 'jenis', 'pihak_nama', 'jumlah', 'metode', 'keterangan', 'user_id', 'user_nama', 'rekening'],
  Pengiriman: ['id', 'transaksi_id', 'tanggal', 'jadwal', 'nama', 'hp', 'alamat', 'catatan', 'barang', 'ongkir', 'status', 'sopir',
    'waktu_kirim', 'waktu_selesai', 'penerima', 'catatan_selesai', 'user_id', 'user_nama'],
  Keranjang_Pending: ['id', 'label', 'pelanggan_nama', 'total', 'data', 'user_id', 'user_nama', 'dibuat', 'diubah'],
  Stok_Log: ['id', 'tanggal', 'barang_id', 'nama_barang', 'perubahan', 'stok_akhir', 'sumber', 'ref_id', 'keterangan', 'user_id'],
  Pengaturan: ['key', 'value'],
  Arsip_Index: ['periode', 'file_id', 'url', 'jumlah_transaksi', 'diperbarui'],
  Rekap_Bulanan: ['periode', 'omzet', 'diskon', 'hpp', 'laba', 'jumlah_jual', 'pembelian', 'jumlah_beli', 'kas_masuk', 'kas_keluar',
    'piutang_akhir', 'hutang_akhir', 'dibuat', 'masuk_tunai', 'masuk_transfer', 'keluar_tunai', 'keluar_transfer', 'ongkir'],
  Rekap_Barang_Bulanan: ['periode', 'barang_id', 'nama_barang', 'qty_dasar', 'omzet', 'hpp', 'laba']
};

/** Kolom yang disimpan sebagai teks (supaya nol di depan / tanggal tidak diubah Sheets). */
const TEXT_COLS = {
  Users: ['username', 'dibuat'],
  Barang: ['kode', 'foto_ids', 'dibuat', 'diubah'],
  Barang_Satuan: ['barcode'],
  Pelanggan: ['hp', 'dibuat'],
  Supplier: ['hp', 'dibuat'],
  Transaksi: ['tanggal', 'jatuh_tempo', 'rekening'],
  Transaksi_Detail: ['tanggal'],
  Pembayaran: ['tanggal', 'rekening'],
  Pengiriman: ['tanggal', 'jadwal', 'hp', 'waktu_kirim', 'waktu_selesai'],
  Keranjang_Pending: ['label', 'data', 'dibuat', 'diubah'],
  Stok_Log: ['tanggal'],
  Pengaturan: ['value'],
  Arsip_Index: ['periode', 'diperbarui'],
  Rekap_Bulanan: ['periode', 'dibuat'],
  Rekap_Barang_Bulanan: ['periode']
};

/** Sheet yang dipindah ke file arsip bulanan. */
const ARSIP_SHEETS = ['Transaksi', 'Transaksi_Detail', 'Pembayaran', 'Stok_Log', 'Pengiriman'];

/** Sheet yang ada di file utama. */
const MAIN_SHEETS = Object.keys(SCHEMA);

const SESSION_TTL = 21600; // 6 jam (batas CacheService), diperpanjang otomatis di setiap request

const DEFAULT_SETTINGS = {
  nama_toko: 'UD. HIKAM',
  alamat_toko: '',
  telp_toko: '',
  footer_struk: 'Terima kasih atas kunjungan Anda',
  lebar_struk: '58',
  maks_diskon_kasir: '10',
  izinkan_stok_minus: 'false',
  kasir_boleh_beli: 'false',
  pending_hari: '7', // keranjang pending dihapus otomatis setelah N hari
  rekening_bank: '' // satu rekening per baris, misal: BRI 1234567890 a.n. UD. HIKAM
};

class AppError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'AppError';
    this.code = code || '';
  }
}

/** Daftar aksi API. roles kosong = semua user yang login. */
function getRoutes_() {
  const A = ['admin'];
  return {
    login: { fn: apiLogin, auth: false },
    logout: { fn: apiLogout },
    me: { fn: apiMe },
    gantiPassword: { fn: apiGantiPassword },

    userList: { fn: apiUserList, roles: A },
    userSimpan: { fn: apiUserSimpan, roles: A },
    pengaturanSimpan: { fn: apiPengaturanSimpan, roles: A },

    barangList: { fn: apiBarangList },
    barangSimpan: { fn: apiBarangSimpan, roles: A },
    stokOpname: { fn: apiStokOpname, roles: A },
    fotoUpload: { fn: apiFotoUpload, roles: A },
    fotoHapus: { fn: apiFotoHapus, roles: A },

    kontakList: { fn: apiKontakList },
    kontakSimpan: { fn: apiKontakSimpan },

    transaksiSimpan: { fn: apiTransaksiSimpan },
    transaksiList: { fn: apiTransaksiList },
    transaksiDetail: { fn: apiTransaksiDetail },
    transaksiBatal: { fn: apiTransaksiBatal, roles: A },

    hutangList: { fn: apiHutangList },
    hutangBayar: { fn: apiHutangBayar },
    hutangBayarPihak: { fn: apiHutangBayarPihak },

    pendingList: { fn: apiPendingList },
    pendingSimpan: { fn: apiPendingSimpan },
    pendingHapus: { fn: apiPendingHapus },

    pengirimanList: { fn: apiPengirimanList },
    pengirimanUpdate: { fn: apiPengirimanUpdate },

    dashboard: { fn: apiDashboard },
    laporanTahunan: { fn: apiLaporanTahunan, roles: A },
    arsipList: { fn: apiArsipList, roles: A },
    tutupBulan: { fn: apiTutupBulan, roles: A }
  };
}

/* ============================================================
 *  ENTRY POINT
 * ============================================================ */

function doGet() {
  return out_({ ok: true, data: 'API Toko aktif' });
}

function doPost(e) {
  let req;
  try {
    req = JSON.parse(e.postData.contents);
  } catch (err) {
    return out_({ ok: false, error: 'Request tidak valid' });
  }
  try {
    const route = getRoutes_()[req.action];
    if (!route) throw new AppError('Aksi tidak dikenal: ' + req.action);
    let user = null;
    if (route.auth !== false) {
      user = requireSession_(req.token);
      if (route.roles && route.roles.indexOf(user.role) < 0) throw new AppError('Akses ditolak untuk akun ' + user.role);
    }
    const data = route.fn(req.data || {}, user);
    return out_({ ok: true, data: data });
  } catch (err) {
    const known = err instanceof AppError;
    if (!known) console.error(err && err.stack ? err.stack : err);
    return out_({ ok: false, error: known ? err.message : 'Server error: ' + (err && err.message), code: known ? err.code : '' });
  }
}

function out_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/* ============================================================
 *  SESI & PASSWORD
 * ============================================================ */

function createSession_(u) {
  const token = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  CacheService.getScriptCache().put('sess_' + token, String(u.id), SESSION_TTL);
  return token;
}

function requireSession_(token) {
  if (!token) throw new AppError('Silakan login terlebih dahulu', 'AUTH');
  const cache = CacheService.getScriptCache();
  const uid = cache.get('sess_' + token);
  if (!uid) throw new AppError('Sesi berakhir, silakan login ulang', 'AUTH');
  const u = findById_('Users', uid);
  if (!u || !isTrue_(u.aktif)) {
    cache.remove('sess_' + token);
    throw new AppError('Akun tidak aktif', 'AUTH');
  }
  cache.put('sess_' + token, uid, SESSION_TTL);
  return { id: u.id, username: u.username, nama: u.nama, role: u.role, token: token };
}

function hashPassword_(password, salt) {
  let h = salt + '|' + password;
  for (let i = 0; i < 300; i++) {
    h = toHex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, h + salt, Utilities.Charset.UTF_8));
  }
  return h;
}

function toHex_(bytes) {
  return bytes.map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
}

/* ============================================================
 *  HELPER DATABASE
 * ============================================================ */

let MAIN_BOOK_ = null;

function ss_() {
  if (MAIN_BOOK_) return MAIN_BOOK_;
  const id = PropertiesService.getScriptProperties().getProperty('MAIN_ID');
  if (!id) throw new AppError('Database belum di-setup. Jalankan fungsi setup() di editor Apps Script.');
  MAIN_BOOK_ = SpreadsheetApp.openById(id);
  return MAIN_BOOK_;
}

function hasSheet_(name, book) {
  return !!(book || ss_()).getSheetByName(name);
}

function sheet_(name, book) {
  const sh = (book || ss_()).getSheetByName(name);
  if (!sh) throw new AppError('Sheet "' + name + '" tidak ditemukan. Jalankan setup() lagi.');
  return sh;
}

function readAll_(name, book) {
  const sh = sheet_(name, book);
  const cols = SCHEMA[name];
  const last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, cols.length).getValues()
    .filter(function (r) { return r[0] !== '' && r[0] !== null; })
    .map(function (r) { return rowToObj_(cols, r); });
}

function rowToObj_(cols, r) {
  const o = {};
  for (let i = 0; i < cols.length; i++) {
    let v = r[i];
    if (v instanceof Date) v = fmtDate_(v);
    o[cols[i]] = v;
  }
  return o;
}

function objToRow_(cols, o) {
  return cols.map(function (c) { return (o[c] === undefined || o[c] === null) ? '' : o[c]; });
}

function ensureRows_(sh, lastNeeded) {
  const max = sh.getMaxRows();
  if (lastNeeded > max) sh.insertRowsAfter(max, lastNeeded - max);
}

function applyTextFormat_(name, sh, startRow, numRows) {
  const cols = SCHEMA[name];
  (TEXT_COLS[name] || []).forEach(function (c) {
    sh.getRange(startRow, cols.indexOf(c) + 1, numRows, 1).setNumberFormat('@');
  });
}

function appendRows_(name, objs, book) {
  if (!objs || !objs.length) return;
  const sh = sheet_(name, book);
  const cols = SCHEMA[name];
  const start = sh.getLastRow() + 1;
  ensureRows_(sh, start + objs.length - 1);
  applyTextFormat_(name, sh, start, objs.length);
  sh.getRange(start, 1, objs.length, cols.length).setValues(objs.map(function (o) { return objToRow_(cols, o); }));
}

function findById_(name, id, book) {
  const sid = String(id);
  return readAll_(name, book).find(function (r) { return String(r[SCHEMA[name][0]]) === sid; }) || null;
}

function updateById_(name, id, patch, book) {
  const sh = sheet_(name, book);
  const cols = SCHEMA[name];
  const last = sh.getLastRow();
  if (last >= 2) {
    const ids = sh.getRange(2, 1, last - 1, 1).getValues();
    for (let i = 0; i < ids.length; i++) {
      if (String(ids[i][0]) === String(id)) {
        const range = sh.getRange(i + 2, 1, 1, cols.length);
        const cur = rowToObj_(cols, range.getValues()[0]);
        Object.assign(cur, patch);
        range.setValues([objToRow_(cols, cur)]);
        return cur;
      }
    }
  }
  throw new AppError('Data tidak ditemukan: ' + id);
}

/** Tulis ulang seluruh isi sheet (dipakai saat arsip / ganti satuan), lalu buang baris kosong berlebih. */
function rewriteSheet_(name, objs, book) {
  const sh = sheet_(name, book);
  const cols = SCHEMA[name];
  const last = sh.getLastRow();
  if (last > 1) sh.getRange(2, 1, last - 1, cols.length).clearContent();
  if (objs.length) {
    ensureRows_(sh, objs.length + 1);
    applyTextFormat_(name, sh, 2, objs.length);
    sh.getRange(2, 1, objs.length, cols.length).setValues(objs.map(function (o) { return objToRow_(cols, o); }));
  }
  const keep = Math.max(objs.length + 50, 100); // baris data yang disisakan
  const max = sh.getMaxRows();
  if (max > keep + 1) sh.deleteRows(keep + 2, max - keep - 1);
}

/** Kunci global supaya penulisan bersamaan (admin & kasir) tidak bentrok. */
function withLock_(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) throw new AppError('Server sedang sibuk, silakan coba lagi');
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

/** Nomor urut. daily=true → PREFIX-YYYYMMDD-0001 (reset tiap hari). Panggil di dalam withLock_. */
function nextSeq_(key, prefix, pad, daily) {
  const props = PropertiesService.getScriptProperties();
  const raw = props.getProperty('seq_' + key) || '';
  if (daily) {
    const day = Utilities.formatDate(new Date(), tz_(), 'yyyyMMdd');
    const parts = raw.split(':');
    const n = (parts[0] === day ? Number(parts[1]) : 0) + 1;
    props.setProperty('seq_' + key, day + ':' + n);
    return prefix + '-' + day + '-' + String(n).padStart(pad, '0');
  }
  const n = Number(raw || 0) + 1;
  props.setProperty('seq_' + key, String(n));
  return prefix + '-' + String(n).padStart(pad, '0');
}

/* ============================================================
 *  UTILITAS
 * ============================================================ */

function tz_() { return Session.getScriptTimeZone() || 'Asia/Jakarta'; }
function fmtDate_(d) { return Utilities.formatDate(d, tz_(), 'yyyy-MM-dd HH:mm:ss'); }
function now_() { return fmtDate_(new Date()); }
function today_() { return Utilities.formatDate(new Date(), tz_(), 'yyyy-MM-dd'); }
function periodeNow_() { return Utilities.formatDate(new Date(), tz_(), 'yyyy-MM'); }
function periodeOf_(tanggal) { return String(tanggal || '').slice(0, 7); }

function num_(v) {
  if (v === '' || v === null || v === undefined) return 0;
  const n = Number(v);
  return isFinite(n) ? n : 0;
}
function round_(v) { return Math.round(num_(v)); }
function round3_(v) { return Math.round(num_(v) * 1000) / 1000; }
function isTrue_(v) { return v === true || String(v).toUpperCase() === 'TRUE'; }
function uid_() { return Utilities.getUuid().replace(/-/g, '').slice(0, 12); }
function rpText_(n) { return 'Rp' + round_(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.'); }

function getSettings_() {
  const o = Object.assign({}, DEFAULT_SETTINGS);
  readAll_('Pengaturan').forEach(function (r) { o[r.key] = String(r.value); });
  return o;
}

function publicSettings_() {
  const s = getSettings_();
  return {
    nama_toko: s.nama_toko,
    alamat_toko: s.alamat_toko,
    telp_toko: s.telp_toko,
    footer_struk: s.footer_struk,
    lebar_struk: num_(s.lebar_struk) || 58,
    maks_diskon_kasir: num_(s.maks_diskon_kasir),
    izinkan_stok_minus: isTrue_(s.izinkan_stok_minus),
    kasir_boleh_beli: isTrue_(s.kasir_boleh_beli),
    pending_hari: num_(s.pending_hari) || 7,
    rekening: String(s.rekening_bank || '').split('\n').map(function (x) { return x.trim(); }).filter(String)
  };
}

/** Boleh lihat / buat transaksi pembelian & hutang supplier? */
function bolehBeli_(user, S) {
  return user.role === 'admin' || (S || publicSettings_()).kasir_boleh_beli;
}

/** Kasir tidak boleh melihat harga beli / HPP / laba. */
function strip_(o, user) {
  if (user && user.role !== 'admin') delete o.hpp;
  return o;
}

function normTrx_(t) {
  ['subtotal', 'diskon_item', 'diskon_nota', 'total', 'dibayar', 'sisa', 'hpp', 'ongkir'].forEach(function (k) { t[k] = num_(t[k]); });
  t.hutang = isTrue_(t.hutang);
  t.tanggal = String(t.tanggal);
  t.jatuh_tempo = String(t.jatuh_tempo || '');
  const sp = splitBayar_(t);
  t.bayar_tunai = sp.tunai;
  t.bayar_transfer = sp.transfer;
  t.rekening = String(t.rekening || '');
  return t;
}

function normDet_(x) {
  ['isi', 'qty', 'harga', 'diskon', 'subtotal', 'hpp'].forEach(function (k) { x[k] = num_(x[k]); });
  return x;
}

function normPay_(p) {
  p.jumlah = num_(p.jumlah);
  p.tanggal = String(p.tanggal);
  p.rekening = String(p.rekening || '');
  return p;
}

/** Rincian pembayaran awal sebuah nota: berapa tunai, berapa transfer. */
function splitBayar_(t) {
  if (t.bayar_tunai === '' && t.bayar_transfer === '' || t.bayar_tunai === undefined) {
    const v = num_(t.dibayar);
    return /transfer/i.test(String(t.metode)) && !/tunai/i.test(String(t.metode)) ? { tunai: 0, transfer: v } : { tunai: v, transfer: 0 };
  }
  return { tunai: num_(t.bayar_tunai), transfer: num_(t.bayar_transfer) };
}

function metodeLabel_(tunai, transfer) {
  if (tunai > 0 && transfer > 0) return 'Tunai+Transfer';
  if (transfer > 0) return 'Transfer';
  if (tunai > 0) return 'Tunai';
  return '-';
}

/** Metode cicilan: hanya Tunai / Transfer. Transfer wajib pilih rekening jika daftar rekening diisi. */
function metodeBayar_(d, S) {
  const metode = d.metode === 'Transfer' ? 'Transfer' : 'Tunai';
  const rekening = metode === 'Transfer' ? String(d.rekening || '').slice(0, 100) : '';
  if (metode === 'Transfer' && S.rekening.length && !rekening) throw new AppError('Pilih rekening tujuan transfer');
  return { metode: metode, rekening: rekening };
}
