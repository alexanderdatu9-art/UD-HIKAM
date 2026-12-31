/**
 * ============================================================
 *  Setup.gs : instalasi database, trigger, backup, utilitas admin
 *  Jalankan fungsi setup() SEKALI dari editor Apps Script.
 * ============================================================
 */

function setup() {
  const props = PropertiesService.getScriptProperties();

  // 1. Folder di Google Drive
  const rootId = props.getProperty('ROOT_FOLDER_ID');
  const root = rootId ? DriveApp.getFolderById(rootId) : DriveApp.createFolder('Toko');
  props.setProperty('ROOT_FOLDER_ID', root.getId());
  getOrCreateSub_(root, 'Arsip', 'ARSIP_FOLDER_ID');
  getOrCreateSub_(root, 'Foto_Barang', 'FOTO_FOLDER_ID');
  getOrCreateSub_(root, 'Backup', 'BACKUP_FOLDER_ID');

  // 2. Spreadsheet utama
  let book;
  const mainId = props.getProperty('MAIN_ID');
  if (mainId) {
    book = SpreadsheetApp.openById(mainId);
  } else {
    book = SpreadsheetApp.create('Toko_Utama');
    DriveApp.getFileById(book.getId()).moveTo(root);
    props.setProperty('MAIN_ID', book.getId());
  }
  MAIN_BOOK_ = book;
  MAIN_SHEETS.forEach(function (n) { ensureSheet_(book, n); });
  removeDefaultSheets_(book);

  // 3. Akun admin pertama
  if (!readAll_('Users', book).length) {
    const salt = uid_();
    appendRows_('Users', [{
      id: nextSeq_('USR', 'USR', 3), username: 'admin', password_hash: hashPassword_('admin123', salt), salt: salt,
      nama: 'Administrator', role: 'admin', aktif: true, dibuat: now_()
    }], book);
  }

  // 4. Pengaturan default
  const ada = {};
  readAll_('Pengaturan', book).forEach(function (r) { ada[r.key] = true; });
  const baru = Object.keys(DEFAULT_SETTINGS).filter(function (k) { return !ada[k]; })
    .map(function (k) { return { key: k, value: DEFAULT_SETTINGS[k] }; });
  appendRows_('Pengaturan', baru, book);

  // 5. Trigger otomatis
  installTriggers_();

  Logger.log('✅ Setup selesai.');
  Logger.log('Spreadsheet utama: ' + book.getUrl());
  Logger.log('Folder Drive    : ' + root.getUrl());
  Logger.log('Login awal      : admin / admin123  (SEGERA ganti password!)');
}

function getOrCreateSub_(parent, name, propKey) {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty(propKey);
  if (id) {
    try { return DriveApp.getFolderById(id); } catch (e) { /* folder terhapus, buat ulang */ }
  }
  const it = parent.getFoldersByName(name);
  const f = it.hasNext() ? it.next() : parent.createFolder(name);
  props.setProperty(propKey, f.getId());
  return f;
}

function folder_(propKey) {
  const id = PropertiesService.getScriptProperties().getProperty(propKey);
  if (!id) throw new AppError('Folder belum di-setup. Jalankan setup().');
  return DriveApp.getFolderById(id);
}

/** Buat sheet (jika belum ada), tulis header, rapikan kolom/baris kosong, format kolom teks. */
function ensureSheet_(book, name) {
  const cols = SCHEMA[name];
  let sh = book.getSheetByName(name);
  if (!sh) sh = book.insertSheet(name);
  const maxC = sh.getMaxColumns();
  if (maxC < cols.length) sh.insertColumnsAfter(maxC, cols.length - maxC);
  if (maxC > cols.length) sh.deleteColumns(cols.length + 1, maxC - cols.length);
  sh.getRange(1, 1, 1, cols.length).setValues([cols]).setFontWeight('bold').setBackground('#e8eefc');
  sh.setFrozenRows(1);
  const maxR = sh.getMaxRows();
  if (sh.getLastRow() < 2 && maxR > 101) sh.deleteRows(102, maxR - 101);
  (TEXT_COLS[name] || []).forEach(function (c) {
    sh.getRange(2, cols.indexOf(c) + 1, sh.getMaxRows() - 1, 1).setNumberFormat('@');
  });
  return sh;
}

/** Hapus sheet bawaan ("Sheet1"/"Lembar1") yang kosong. */
function removeDefaultSheets_(book) {
  book.getSheets().forEach(function (sh) {
    if (!SCHEMA[sh.getName()] && sh.getLastRow() === 0 && book.getSheets().length > 1) book.deleteSheet(sh);
  });
}

function installTriggers_() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (['tutupBulanOtomatis', 'backupMingguan'].indexOf(t.getHandlerFunction()) >= 0) ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('tutupBulanOtomatis').timeBased().onMonthDay(1).atHour(1).create();
  ScriptApp.newTrigger('backupMingguan').timeBased().onWeekDay(ScriptApp.WeekDay.SUNDAY).atHour(2).create();
}

/** Salin spreadsheet utama ke folder Backup tiap minggu, simpan 8 backup terakhir. */
function backupMingguan() {
  const folder = folder_('BACKUP_FOLDER_ID');
  const file = DriveApp.getFileById(ss_().getId());
  file.makeCopy('Backup_Toko_Utama_' + today_(), folder);
  const list = [];
  const it = folder.getFiles();
  while (it.hasNext()) list.push(it.next());
  list.sort(function (a, b) { return b.getDateCreated() - a.getDateCreated(); });
  list.slice(8).forEach(function (f) { f.setTrashed(true); });
}

/**
 * RESET / ROLLBACK DATA — jalankan dari editor Apps Script.
 * DIHAPUS : barang, satuan, transaksi, pembayaran, pengiriman, keranjang pending, stok log,
 *           pelanggan, supplier, rekap, file arsip bulanan, foto barang. Nomor urut mulai dari 1 lagi.
 * TETAP   : akun pengguna (Users) dan Pengaturan (nama toko, rekening, dll).
 * PENGAMAN: spreadsheet utama disalin dulu ke folder Backup; file arsip & foto masuk Sampah Drive (bisa dipulihkan 30 hari).
 */
function resetDataKecualiUser() {
  const TETAP = ['Users', 'Pengaturan'];
  const hasil = withLock_(function () {
    const book = ss_();
    MAIN_SHEETS.forEach(function (n) { if (!book.getSheetByName(n)) ensureSheet_(book, n); });

    // 1. Backup dulu
    const backup = DriveApp.getFileById(book.getId())
      .makeCopy('Backup_SEBELUM_RESET_' + now_().replace(/[: ]/g, '-'), folder_('BACKUP_FOLDER_ID'));

    // 2. File arsip bulanan → Sampah Drive
    let arsip = 0;
    readAll_('Arsip_Index').forEach(function (r) {
      try { DriveApp.getFileById(String(r.file_id)).setTrashed(true); arsip++; } catch (e) { /* sudah tidak ada */ }
      cacheHapus_('arsip_' + r.periode);
    });

    // 3. Foto barang → Sampah Drive
    let foto = 0;
    const it = folder_('FOTO_FOLDER_ID').getFiles();
    while (it.hasNext()) { it.next().setTrashed(true); foto++; }

    // 4. Kosongkan semua sheet kecuali Users & Pengaturan
    MAIN_SHEETS.forEach(function (n) { if (TETAP.indexOf(n) < 0) rewriteSheet_(n, []); });

    // 5. Nomor urut mulai dari awal (kecuali nomor pengguna)
    const props = PropertiesService.getScriptProperties();
    Object.keys(props.getProperties()).forEach(function (k) {
      if (k.indexOf('seq_') === 0 && k !== 'seq_USR') props.deleteProperty(k);
    });
    return { backup: backup.getName(), arsip: arsip, foto: foto };
  });
  Logger.log('✅ Reset selesai. Akun pengguna & pengaturan tetap.');
  Logger.log('Backup sebelum reset : ' + hasil.backup + ' (folder Toko/Backup)');
  Logger.log('File arsip ke Sampah : ' + hasil.arsip);
  Logger.log('Foto ke Sampah       : ' + hasil.foto);
  return hasil;
}

/** DARURAT: lupa password admin. Jalankan dari editor → password user "admin" jadi admin123. */
function resetPasswordAdmin() {
  const u = readAll_('Users').find(function (x) { return String(x.username).toLowerCase() === 'admin'; });
  if (!u) throw new Error('User "admin" tidak ditemukan');
  const salt = uid_();
  updateById_('Users', u.id, { password_hash: hashPassword_('admin123', salt), salt: salt, aktif: true, role: 'admin' });
  Logger.log('Password admin direset ke: admin123');
}
