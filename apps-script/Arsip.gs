/**
 * ============================================================
 *  Arsip.gs : tutup bulan (rekap + arsip ke spreadsheet bulanan),
 *             membaca arsip, laporan tahunan
 *
 *  Aturan arsip:
 *  - Transaksi + detail + pembayarannya selalu disimpan BERSAMA,
 *    di file arsip bulan transaksi itu dibuat (Arsip_YYYY-MM).
 *  - Transaksi yang masih HUTANG tidak diarsipkan; tetap di file
 *    utama sampai lunas, lalu ikut diarsip pada tutup bulan berikutnya.
 *  - Stok_Log diarsip menurut bulan tanggalnya.
 * ============================================================
 */

/** Dipanggil trigger otomatis tanggal 1 jam 01.00 */
function tutupBulanOtomatis() {
  const r = tutupBulan_(null);
  console.log(JSON.stringify(r));
}

function apiTutupBulan(d, user) {
  return tutupBulan_(user);
}

function tutupBulan_(user) {
  return withLock_(function () {
    const cur = periodeNow_();
    const trx = readAll_('Transaksi');
    const det = readAll_('Transaksi_Detail');
    const pay = readAll_('Pembayaran');
    const slog = readAll_('Stok_Log');

    // 1. Rekap untuk setiap bulan lampau yang belum direkap
    const belum = periodeBelumTutup_(trx, pay, slog);
    belum.forEach(function (p) {
      const c = computeRekap_(p, trx, det, pay);
      c.rekap.dibuat = now_();
      appendRows_('Rekap_Bulanan', [c.rekap]);
      appendRows_('Rekap_Barang_Bulanan', c.barang);
    });

    // 2. Pilih data yang dipindah
    const kirimAll = readAll_('Pengiriman');
    const belumDiantar = {};
    kirimAll.forEach(function (k) { if (k.status === 'MENUNGGU' || k.status === 'DIKIRIM') belumDiantar[k.transaksi_id] = true; });
    // Nota yang masih hutang ATAU belum selesai diantar tetap di file utama
    const pindahTrx = trx.filter(function (t) { return periodeOf_(t.tanggal) < cur && t.status !== 'HUTANG' && !belumDiantar[t.id]; });
    const perTrx = {};
    pindahTrx.forEach(function (t) { perTrx[t.id] = periodeOf_(t.tanggal); });
    const groups = {};
    function g(p) {
      if (!groups[p]) groups[p] = { Transaksi: [], Transaksi_Detail: [], Pembayaran: [], Stok_Log: [], Pengiriman: [] };
      return groups[p];
    }
    pindahTrx.forEach(function (t) { g(perTrx[t.id]).Transaksi.push(t); });
    det.forEach(function (x) { if (perTrx[x.transaksi_id]) g(perTrx[x.transaksi_id]).Transaksi_Detail.push(x); });
    pay.forEach(function (p) { if (perTrx[p.transaksi_id]) g(perTrx[p.transaksi_id]).Pembayaran.push(p); });
    kirimAll.forEach(function (k) { if (perTrx[k.transaksi_id]) g(perTrx[k.transaksi_id]).Pengiriman.push(k); });
    const pindahLog = slog.filter(function (l) { return periodeOf_(l.tanggal) < cur; });
    pindahLog.forEach(function (l) { g(periodeOf_(l.tanggal)).Stok_Log.push(l); });

    // 3. Tulis ke file arsip + verifikasi
    const hasil = [];
    Object.keys(groups).sort().forEach(function (p) {
      const book = getOrCreateArsip_(p);
      ARSIP_SHEETS.forEach(function (name) {
        const rows = groups[p][name];
        if (!rows.length) return;
        if (!book.getSheetByName(name)) ensureSheet_(book, name); // arsip lama dibuat sebelum sheet ini ada
        const sudah = idSet_(name, book);
        appendRows_(name, rows.filter(function (r) { return !sudah[String(r.id)]; }), book);
        const cek = idSet_(name, book);
        rows.forEach(function (r) {
          if (!cek[String(r.id)]) throw new Error('Verifikasi arsip gagal: ' + name + ' ' + r.id + ' (' + p + '). Data utama TIDAK dihapus.');
        });
      });
      updateArsipIndex_(p, book);
      cacheHapus_('arsip_' + p);
      hasil.push({ periode: p, transaksi: groups[p].Transaksi.length, stok_log: groups[p].Stok_Log.length });
    });

    // 4. Hapus data yang sudah aman di arsip dari file utama
    if (pindahTrx.length) {
      rewriteSheet_('Transaksi', trx.filter(function (t) { return !perTrx[t.id]; }));
      rewriteSheet_('Transaksi_Detail', det.filter(function (x) { return !perTrx[x.transaksi_id]; }));
      rewriteSheet_('Pembayaran', pay.filter(function (p) { return !perTrx[p.transaksi_id]; }));
      rewriteSheet_('Pengiriman', kirimAll.filter(function (k) { return !perTrx[k.transaksi_id]; }));
    }
    if (pindahLog.length) rewriteSheet_('Stok_Log', slog.filter(function (l) { return periodeOf_(l.tanggal) >= cur; }));

    return { direkap: belum, diarsip: hasil, oleh: user ? user.nama : 'otomatis' };
  });
}

/** Bulan lampau yang punya data di file utama tapi belum punya baris Rekap_Bulanan. */
function periodeBelumTutup_(trx, pay, slog) {
  const cur = periodeNow_();
  const sudah = {};
  readAll_('Rekap_Bulanan').forEach(function (r) { sudah[String(r.periode)] = true; });
  const set = {};
  [trx, pay, slog].forEach(function (list) {
    list.forEach(function (x) {
      const p = periodeOf_(x.tanggal);
      if (p && p < cur && !sudah[p]) set[p] = true;
    });
  });
  return Object.keys(set).sort();
}

function idSet_(name, book) {
  const sh = sheet_(name, book);
  const last = sh.getLastRow();
  const o = {};
  if (last < 2) return o;
  sh.getRange(2, 1, last - 1, 1).getValues().forEach(function (r) { if (r[0] !== '') o[String(r[0])] = true; });
  return o;
}

/** Hitung rekap satu bulan dari data yang ada di file utama. */
function computeRekap_(periode, trx, det, pay) {
  const r = {
    periode: periode, omzet: 0, diskon: 0, hpp: 0, laba: 0, jumlah_jual: 0, pembelian: 0, jumlah_beli: 0,
    ongkir: 0, kas_masuk: 0, kas_keluar: 0, piutang_akhir: 0, hutang_akhir: 0, masuk_tunai: 0, masuk_transfer: 0, keluar_tunai: 0, keluar_transfer: 0
  };
  const batal = {};
  const jualOk = {};
  trx.forEach(function (t) {
    if (t.status === 'BATAL') { batal[t.id] = true; return; }
    if (t.status === 'HUTANG') {
      if (t.jenis === 'JUAL') r.piutang_akhir += num_(t.sisa); else r.hutang_akhir += num_(t.sisa);
    }
    if (periodeOf_(t.tanggal) !== periode) return;
    if (t.jenis === 'JUAL') {
      jualOk[t.id] = true;
      r.omzet += num_(t.total);
      r.diskon += num_(t.diskon_item) + num_(t.diskon_nota);
      r.ongkir += num_(t.ongkir);
      r.hpp += num_(t.hpp);
      r.jumlah_jual++;
      if (!isTrue_(t.hutang)) {
        const sp = splitBayar_(t);
        r.kas_masuk += num_(t.dibayar); r.masuk_tunai += sp.tunai; r.masuk_transfer += sp.transfer;
      }
    } else {
      r.pembelian += num_(t.total);
      r.jumlah_beli++;
      if (!isTrue_(t.hutang)) {
        const sp = splitBayar_(t);
        r.kas_keluar += num_(t.dibayar); r.keluar_tunai += sp.tunai; r.keluar_transfer += sp.transfer;
      }
    }
  });
  pay.forEach(function (p) {
    if (periodeOf_(p.tanggal) !== periode || batal[p.transaksi_id]) return;
    const tr = p.metode === 'Transfer';
    if (p.jenis === 'JUAL') { r.kas_masuk += num_(p.jumlah); r[tr ? 'masuk_transfer' : 'masuk_tunai'] += num_(p.jumlah); }
    else { r.kas_keluar += num_(p.jumlah); r[tr ? 'keluar_transfer' : 'keluar_tunai'] += num_(p.jumlah); }
  });
  r.laba = r.omzet - r.hpp;

  const pb = {};
  det.forEach(function (x) {
    if (!jualOk[x.transaksi_id]) return;
    const k = x.barang_id;
    if (!pb[k]) pb[k] = { periode: periode, barang_id: k, nama_barang: x.nama_barang, qty_dasar: 0, omzet: 0, hpp: 0, laba: 0 };
    pb[k].qty_dasar = round3_(pb[k].qty_dasar + num_(x.qty) * num_(x.isi));
    pb[k].omzet += num_(x.subtotal);
    pb[k].hpp += num_(x.hpp);
  });
  const barang = Object.keys(pb).map(function (k) { pb[k].laba = pb[k].omzet - pb[k].hpp; return pb[k]; });
  return { rekap: r, barang: barang };
}

/* ---------------- FILE ARSIP ---------------- */

function arsipIndex_(periode) {
  return readAll_('Arsip_Index').find(function (r) { return String(r.periode) === periode; }) || null;
}

function openArsip_(periode) {
  const idx = arsipIndex_(periode);
  if (!idx) return null;
  try { return SpreadsheetApp.openById(String(idx.file_id)); } catch (e) { throw new AppError('File arsip ' + periode + ' tidak bisa dibuka: ' + e.message); }
}

function getOrCreateArsip_(periode) {
  const ada = openArsip_(periode);
  if (ada) return ada;
  const tahun = periode.slice(0, 4);
  const arsipRoot = folder_('ARSIP_FOLDER_ID');
  const it = arsipRoot.getFoldersByName(tahun);
  const folderTahun = it.hasNext() ? it.next() : arsipRoot.createFolder(tahun);
  const book = SpreadsheetApp.create('Arsip_' + periode);
  DriveApp.getFileById(book.getId()).moveTo(folderTahun);
  ARSIP_SHEETS.forEach(function (n) { ensureSheet_(book, n); });
  removeDefaultSheets_(book);
  appendRows_('Arsip_Index', [{ periode: periode, file_id: book.getId(), url: book.getUrl(), jumlah_transaksi: 0, diperbarui: now_() }]);
  return book;
}

function updateArsipIndex_(periode, book) {
  const sh = sheet_('Transaksi', book);
  updateById_('Arsip_Index', periode, { jumlah_transaksi: Math.max(0, sh.getLastRow() - 1), diperbarui: now_() });
}

/** Header transaksi dari file arsip, di-cache 6 jam (data arsip tidak berubah). */
function readArsipTrx_(periode) {
  const key = 'arsip_' + periode;
  const cached = cacheGetBig_(key);
  if (cached) return cached;
  const book = openArsip_(periode);
  if (!book) return null;
  const rows = readAll_('Transaksi', book);
  cachePutBig_(key, rows);
  return rows;
}

function apiArsipList() {
  return readAll_('Arsip_Index').map(function (r) {
    return { periode: String(r.periode), url: String(r.url), jumlah_transaksi: num_(r.jumlah_transaksi), diperbarui: String(r.diperbarui) };
  }).sort(function (a, b) { return a.periode < b.periode ? 1 : -1; });
}

/* ---------------- LAPORAN ---------------- */

function apiLaporanTahunan(d) {
  const tahun = String(d.tahun || periodeNow_().slice(0, 4));
  const semuaRekap = readAll_('Rekap_Bulanan');
  const bulan = semuaRekap.filter(function (r) { return String(r.periode).slice(0, 4) === tahun; });
  const sudah = {};
  bulan.forEach(function (r) { sudah[String(r.periode)] = true; });
  const barangRows = readAll_('Rekap_Barang_Bulanan').filter(function (r) { return String(r.periode).slice(0, 4) === tahun; });

  // Bulan yang belum ditutup (termasuk bulan berjalan) dihitung langsung dari file utama
  const trx = readAll_('Transaksi');
  const det = readAll_('Transaksi_Detail');
  const pay = readAll_('Pembayaran');
  const live = {};
  trx.concat(pay).forEach(function (x) {
    const p = periodeOf_(x.tanggal);
    if (p.slice(0, 4) === tahun && !sudah[p]) live[p] = true;
  });
  Object.keys(live).forEach(function (p) {
    const c = computeRekap_(p, trx, det, pay);
    c.rekap.live = true;
    bulan.push(c.rekap);
    Array.prototype.push.apply(barangRows, c.barang);
  });

  const numKeys = ['omzet', 'diskon', 'hpp', 'laba', 'jumlah_jual', 'pembelian', 'jumlah_beli', 'kas_masuk', 'kas_keluar', 'piutang_akhir', 'hutang_akhir', 'masuk_tunai', 'masuk_transfer', 'keluar_tunai', 'keluar_transfer', 'ongkir'];
  const bulanOut = bulan.map(function (r) {
    const o = { periode: String(r.periode), live: !!r.live };
    numKeys.forEach(function (k) { o[k] = num_(r[k]); });
    return o;
  }).sort(function (a, b) { return a.periode < b.periode ? -1 : 1; });

  const agg = {};
  barangRows.forEach(function (r) {
    const k = r.barang_id;
    if (!agg[k]) agg[k] = { barang_id: k, nama_barang: String(r.nama_barang), qty_dasar: 0, omzet: 0, hpp: 0, laba: 0 };
    agg[k].qty_dasar = round3_(agg[k].qty_dasar + num_(r.qty_dasar));
    agg[k].omzet += num_(r.omzet);
    agg[k].hpp += num_(r.hpp);
    agg[k].laba += num_(r.laba);
  });
  const barangOut = Object.keys(agg).map(function (k) { return agg[k]; })
    .sort(function (a, b) { return b.omzet - a.omzet; }).slice(0, 100);

  const tahunSet = {};
  tahunSet[periodeNow_().slice(0, 4)] = true;
  semuaRekap.forEach(function (r) { tahunSet[String(r.periode).slice(0, 4)] = true; });

  return { tahun: tahun, bulan: bulanOut, barang: barangOut, tahun_tersedia: Object.keys(tahunSet).sort().reverse() };
}

/* ---------------- CACHE BESAR (dipecah per 50KB) ---------------- */

function cachePutBig_(key, obj) {
  try {
    const s = JSON.stringify(obj);
    const size = 50000;
    const n = Math.ceil(s.length / size);
    if (n > 80) return;
    const m = {};
    for (let i = 0; i < n; i++) m[key + '_' + i] = s.substr(i * size, size);
    m[key + '_n'] = String(n);
    CacheService.getScriptCache().putAll(m, 21600);
  } catch (e) { /* cache hanya optimasi */ }
}

function cacheGetBig_(key) {
  try {
    const c = CacheService.getScriptCache();
    const n = num_(c.get(key + '_n'));
    if (!n) return null;
    const keys = [];
    for (let i = 0; i < n; i++) keys.push(key + '_' + i);
    const m = c.getAll(keys);
    let s = '';
    for (let i = 0; i < keys.length; i++) {
      if (m[keys[i]] == null) return null;
      s += m[keys[i]];
    }
    return JSON.parse(s);
  } catch (e) {
    return null;
  }
}

function cacheHapus_(key) {
  try { CacheService.getScriptCache().remove(key + '_n'); } catch (e) { /* abaikan */ }
}
