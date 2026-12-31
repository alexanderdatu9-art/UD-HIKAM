/**
 * ============================================================
 *  Transaksi.gs : POS jual/beli, pembatalan, riwayat,
 *                 hutang/piutang & cicilan, dashboard
 * ============================================================
 */

/** Muat sheet Barang ke memori untuk update stok massal. */
function loadBarangCtx_() {
  const sh = sheet_('Barang');
  const cols = SCHEMA.Barang;
  const last = sh.getLastRow();
  const vals = last > 1 ? sh.getRange(2, 1, last - 1, cols.length).getValues() : [];
  const rowOf = {};
  vals.forEach(function (r, i) { if (r[0] !== '') rowOf[String(r[0])] = i; });
  return { sh: sh, cols: cols, vals: vals, rowOf: rowOf, iStok: cols.indexOf('stok'), iHB: cols.indexOf('harga_beli') };
}

function saveBarangCols_(ctx, colNames) {
  if (!ctx.vals.length) return;
  colNames.forEach(function (c) {
    const i = ctx.cols.indexOf(c);
    ctx.sh.getRange(2, i + 1, ctx.vals.length, 1).setValues(ctx.vals.map(function (r) { return [r[i]]; }));
  });
}

function diskonNominal_(tipe, nilai, dasar) {
  const v = tipe === '%' ? round_(dasar * Math.min(100, Math.max(0, num_(nilai))) / 100) : round_(nilai);
  return Math.min(Math.max(0, v), dasar);
}

/* ---------------- SIMPAN TRANSAKSI ---------------- */

/**
 * d = { jenis:'JUAL'|'BELI', pihak_id, pihak_nama, items:[{barang_id, satuan_id, qty, harga, diskon_tipe, diskon_nilai}],
 *       diskon_nota_tipe, diskon_nota_nilai, dibayar, metode, jatuh_tempo, keterangan, client_ref }
 */
function apiTransaksiSimpan(d, user) {
  const jenis = d.jenis === 'BELI' ? 'BELI' : 'JUAL';
  const S = publicSettings_();
  const isAdmin = user.role === 'admin';
  if (jenis === 'BELI' && !bolehBeli_(user, S)) throw new AppError('Akses ditolak: pembelian hanya untuk admin');
  if (!Array.isArray(d.items) || !d.items.length) throw new AppError('Keranjang masih kosong');
  if (d.items.length > 200) throw new AppError('Maksimal 200 baris barang per transaksi');

  // Cegah transaksi dobel jika tombol simpan terkirim 2x (koneksi lambat)
  const cache = CacheService.getScriptCache();
  const refKey = d.client_ref ? 'ref_' + String(d.client_ref).slice(0, 60) : '';
  if (refKey && cache.get(refKey)) return apiTransaksiDetail({ id: cache.get(refKey) }, user);

  return withLock_(function () {
    if (refKey && cache.get(refKey)) return apiTransaksiDetail({ id: cache.get(refKey) }, user);

    const ctx = loadBarangCtx_();
    const satMap = {};
    readAll_('Barang_Satuan').forEach(function (s) { satMap[s.id] = s; });
    const now = now_();
    const items = [];
    const butuh = {};
    let bruto = 0, diskonItem = 0, subtotal = 0, hpp = 0;

    d.items.forEach(function (it) {
      const ri = ctx.rowOf[it.barang_id];
      if (ri === undefined) throw new AppError('Barang tidak ditemukan (' + it.barang_id + ')');
      const b = rowToObj_(ctx.cols, ctx.vals[ri]);
      if (!isTrue_(b.aktif)) throw new AppError(b.nama + ' sudah nonaktif');
      const s = satMap[it.satuan_id];
      if (!s || s.barang_id !== b.id) throw new AppError('Satuan untuk ' + b.nama + ' tidak valid, muat ulang data barang');
      const qty = round3_(it.qty);
      if (!(qty > 0)) throw new AppError('Jumlah ' + b.nama + ' harus lebih dari 0');
      const isi = num_(s.isi);
      let harga;
      if (jenis === 'JUAL') {
        const override = isAdmin && it.harga !== undefined && it.harga !== null && it.harga !== '';
        harga = override ? round_(it.harga) : round_(s.harga_jual);
      } else {
        harga = round_(it.harga);
      }
      if (harga < 0) throw new AppError('Harga ' + b.nama + ' tidak valid');
      const kotor = round_(harga * qty);
      const disk = diskonNominal_(it.diskon_tipe, it.diskon_nilai, kotor);
      const sub = kotor - disk;
      const qDasar = round3_(qty * isi);
      const h = jenis === 'JUAL' ? round_(num_(b.harga_beli) * qDasar) : sub;
      bruto += kotor; diskonItem += disk; subtotal += sub; hpp += h;
      butuh[b.id] = round3_((butuh[b.id] || 0) + qDasar);
      items.push({ b: b, s: s, qty: qty, isi: isi, harga: harga, disk: disk, sub: sub, h: h, qDasar: qDasar });
    });

    const diskonNota = diskonNominal_(d.diskon_nota_tipe, d.diskon_nota_nilai, subtotal);
    // Pengantaran (hanya penjualan): ongkir ditambahkan ke total, tidak kena diskon
    let kirim = null;
    if (jenis === 'JUAL' && d.kirim) {
      kirim = {
        nama: String(d.kirim.nama || '').trim().slice(0, 100), hp: String(d.kirim.hp || '').trim().slice(0, 30),
        alamat: String(d.kirim.alamat || '').trim().slice(0, 500), jadwal: String(d.kirim.jadwal || '').slice(0, 10) || today_(),
        ongkir: Math.max(0, round_(d.kirim.ongkir)), catatan: String(d.kirim.catatan || '').trim().slice(0, 300)
      };
      if (!kirim.alamat) throw new AppError('Alamat pengantaran wajib diisi');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(kirim.jadwal)) throw new AppError('Tanggal antar tidak valid');
    }
    const ongkir = kirim ? kirim.ongkir : 0;
    const total = subtotal - diskonNota + ongkir;

    if (jenis === 'JUAL' && !isAdmin && bruto > 0) {
      const maks = bruto * S.maks_diskon_kasir / 100;
      if (diskonItem + diskonNota > maks + 0.5) throw new AppError('Total diskon melebihi batas kasir (' + S.maks_diskon_kasir + '% = ' + rpText_(maks) + ')');
    }

    if (jenis === 'JUAL' && !S.izinkan_stok_minus) {
      Object.keys(butuh).forEach(function (id) {
        const r = ctx.vals[ctx.rowOf[id]];
        const stok = num_(r[ctx.iStok]);
        if (stok < butuh[id] - 1e-9) {
          throw new AppError('Stok ' + r[ctx.cols.indexOf('nama')] + ' tidak cukup (sisa ' + stok + ' ' + r[ctx.cols.indexOf('satuan_dasar')] + ')');
        }
      });
    }

    let pihakId = String(d.pihak_id || '');
    let pihakNama = String(d.pihak_nama || '').trim();
    if (pihakId) {
      const k = findById_(jenis === 'JUAL' ? 'Pelanggan' : 'Supplier', pihakId);
      if (!k) throw new AppError('Pelanggan/supplier tidak ditemukan');
      pihakNama = String(k.nama);
    }
    if (!pihakNama) pihakNama = jenis === 'JUAL' ? 'Umum' : '-';

    // Pembayaran: tunai, transfer, atau gabungan keduanya. Kembalian hanya dari uang tunai.
    let tunaiIn, transferIn;
    if (d.bayar_tunai !== undefined || d.bayar_transfer !== undefined) {
      tunaiIn = Math.max(0, round_(d.bayar_tunai));
      transferIn = Math.max(0, round_(d.bayar_transfer));
    } else {
      const v = Math.max(0, round_(d.dibayar));
      const tr = d.metode === 'Transfer';
      tunaiIn = tr ? 0 : v;
      transferIn = tr ? Math.min(v, total) : 0;
    }
    if (transferIn > total) throw new AppError('Jumlah transfer melebihi total belanja (' + rpText_(total) + ')');
    const rekening = transferIn > 0 ? String(d.rekening || '').slice(0, 100) : '';
    if (transferIn > 0 && S.rekening.length && !rekening) throw new AppError('Pilih rekening tujuan transfer');
    const bayarTunai = Math.min(tunaiIn, total - transferIn);
    const kembalian = tunaiIn - bayarTunai;
    const dibayar = bayarTunai + transferIn;
    const sisa = total - dibayar;
    const isHutang = sisa > 0;
    if (isHutang && !pihakId) {
      throw new AppError('Transaksi belum lunas: pilih ' + (jenis === 'JUAL' ? 'pelanggan' : 'supplier') + ' supaya hutangnya tercatat');
    }
    const metode = metodeLabel_(bayarTunai, transferIn);

    const id = nextSeq_(jenis, jenis === 'JUAL' ? 'TRX' : 'BLI', 4, true);
    const trx = {
      id: id, tanggal: now, jenis: jenis, pihak_id: pihakId, pihak_nama: pihakNama, subtotal: subtotal, diskon_item: diskonItem,
      diskon_nota: diskonNota, total: total, dibayar: dibayar, sisa: sisa, status: isHutang ? 'HUTANG' : 'LUNAS', hutang: isHutang,
      metode: metode, jatuh_tempo: isHutang ? String(d.jatuh_tempo || '').slice(0, 10) : '', keterangan: String(d.keterangan || '').slice(0, 500),
      hpp: hpp, user_id: user.id, user_nama: user.nama, batal_oleh: '', batal_alasan: '',
      bayar_tunai: bayarTunai, bayar_transfer: transferIn, rekening: rekening, ongkir: ongkir
    };
    const detail = items.map(function (x, i) {
      return {
        id: id + '-' + (i + 1), transaksi_id: id, tanggal: now, jenis: jenis, barang_id: x.b.id, nama_barang: x.b.nama,
        satuan: x.s.satuan, isi: x.isi, qty: x.qty, harga: x.harga, diskon: x.disk, subtotal: x.sub, hpp: x.h
      };
    });

    // Update stok (+ harga beli terakhir untuk pembelian)
    const logs = [];
    items.forEach(function (x) {
      const r = ctx.vals[ctx.rowOf[x.b.id]];
      const delta = jenis === 'JUAL' ? -x.qDasar : x.qDasar;
      r[ctx.iStok] = round3_(num_(r[ctx.iStok]) + delta);
      if (jenis === 'BELI') {
        if (x.qDasar > 0) r[ctx.iHB] = Math.round(x.sub / x.qDasar * 100) / 100;
        logs.push(logRow_(x.b, delta, r[ctx.iStok], 'BELI', id, pihakNama, user));
      }
    });

    appendRows_('Transaksi', [trx]);
    appendRows_('Transaksi_Detail', detail);
    saveBarangCols_(ctx, jenis === 'BELI' ? ['stok', 'harga_beli'] : ['stok']);
    const pembayaran = [];
    if (isHutang) {
      [['Tunai', bayarTunai, ''], ['Transfer', transferIn, rekening]].forEach(function (b) {
        if (b[1] <= 0) return;
        pembayaran.push({
          id: nextSeq_('PAY', 'PAY', 4, true), transaksi_id: id, tanggal: now, jenis: jenis, pihak_nama: pihakNama, jumlah: b[1],
          metode: b[0], keterangan: 'Pembayaran awal (DP)', user_id: user.id, user_nama: user.nama, rekening: b[2]
        });
      });
      appendRows_('Pembayaran', pembayaran);
    }
    appendRows_('Stok_Log', logs);
    if (d.pending_id) hapusPending_(String(d.pending_id)); // keranjang pending yang sudah dibayar
    let pengiriman = null;
    if (kirim) {
      pengiriman = {
        id: nextSeq_('KRM', 'KRM', 4, true), transaksi_id: id, tanggal: now, jadwal: kirim.jadwal, nama: kirim.nama || pihakNama,
        hp: kirim.hp, alamat: kirim.alamat, catatan: kirim.catatan, barang: ringkasBarang_(detail), ongkir: ongkir, status: 'MENUNGGU',
        sopir: '', waktu_kirim: '', waktu_selesai: '', penerima: '', catatan_selesai: '', user_id: user.id, user_nama: user.nama
      };
      appendRows_('Pengiriman', [pengiriman]);
    }
    if (refKey) cache.put(refKey, id, 900);

    return {
      transaksi: strip_(trx, user),
      detail: detail.map(function (x) { return strip_(x, user); }),
      pembayaran: pembayaran,
      kembalian: kembalian,
      pengiriman: pengiriman,
      arsip: false
    };
  });
}

/* ---------------- KERANJANG PENDING (ditahan, belum dibayar) ----------------
 * Stok TIDAK dikurangi. Isi keranjang disimpan sebagai JSON.
 * Dihapus otomatis saat dibayar, atau setelah N hari (Pengaturan → pending_hari).
 */

function hapusPending_(id) {
  const all = readAll_('Keranjang_Pending');
  const sisa = all.filter(function (r) { return String(r.id) !== String(id); });
  if (sisa.length !== all.length) rewriteSheet_('Keranjang_Pending', sisa);
}

function apiPendingList(d, user) {
  const hari = publicSettings_().pending_hari;
  const batas = fmtDate_(new Date(Date.now() - hari * 86400000));
  let rows = readAll_('Keranjang_Pending');
  if (rows.some(function (r) { return String(r.diubah) < batas; })) {
    withLock_(function () {
      rewriteSheet_('Keranjang_Pending', readAll_('Keranjang_Pending').filter(function (r) { return String(r.diubah) >= batas; }));
    });
    rows = rows.filter(function (r) { return String(r.diubah) >= batas; });
  }
  return rows.map(function (r) {
    let cart = null;
    try { cart = JSON.parse(String(r.data)); } catch (e) { /* data rusak: tetap tampil supaya bisa dihapus */ }
    return {
      id: String(r.id), label: String(r.label), pelanggan_nama: String(r.pelanggan_nama || ''), total: num_(r.total),
      user_id: String(r.user_id), user_nama: String(r.user_nama), dibuat: String(r.dibuat), diubah: String(r.diubah),
      cart: cart, milik: String(r.user_id) === String(user.id)
    };
  }).sort(function (a, b) { return a.diubah < b.diubah ? 1 : -1; });
}

/** d = { id?, label, pelanggan_nama, total, cart } — id diisi jika menahan ulang keranjang yang berasal dari pending */
function apiPendingSimpan(d, user) {
  if (!d.cart || !Array.isArray(d.cart.items) || !d.cart.items.length) throw new AppError('Keranjang masih kosong');
  const data = JSON.stringify(d.cart);
  if (data.length > 45000) throw new AppError('Keranjang terlalu besar untuk ditahan');
  const row = {
    label: String(d.label || '').trim().slice(0, 100) || 'Keranjang', pelanggan_nama: String(d.pelanggan_nama || '').slice(0, 100),
    total: round_(d.total), data: data, user_id: user.id, user_nama: user.nama, diubah: now_()
  };
  return withLock_(function () {
    if (d.id && findById_('Keranjang_Pending', d.id)) {
      updateById_('Keranjang_Pending', d.id, row);
      return { id: String(d.id) };
    }
    row.id = nextSeq_('PND', 'PND', 4, true);
    row.dibuat = row.diubah;
    appendRows_('Keranjang_Pending', [row]);
    return { id: row.id };
  });
}

function apiPendingHapus(d, user) {
  return withLock_(function () {
    const r = findById_('Keranjang_Pending', d.id);
    if (!r) return true;
    if (user.role !== 'admin' && String(r.user_id) !== String(user.id)) throw new AppError('Kasir hanya bisa menghapus keranjang pending miliknya sendiri');
    hapusPending_(r.id);
    return true;
  });
}

/* ---------------- RIWAYAT ---------------- */

/** Transaksi satu bulan (gabungan file arsip + file utama). Frontend memanggil ini per bulan secara paralel. */
function apiTransaksiList(d, user) {
  const per = String(d.periode || periodeNow_());
  if (!/^\d{4}-\d{2}$/.test(per)) throw new AppError('Format periode harus YYYY-MM');
  const cur = periodeNow_();
  if (user.role !== 'admin' && per !== cur) throw new AppError('Kasir hanya bisa melihat transaksi bulan ini');
  const map = {};
  let dariArsip = false;
  if (per < cur) {
    const arsip = readArsipTrx_(per);
    if (arsip) {
      dariArsip = true;
      arsip.forEach(function (t) { map[t.id] = t; });
    }
  }
  readAll_('Transaksi').forEach(function (t) { if (periodeOf_(t.tanggal) === per) map[t.id] = t; });
  const bolehBeli = bolehBeli_(user);
  const rows = Object.keys(map).map(function (k) { return normTrx_(map[k]); })
    .filter(function (t) { return bolehBeli || t.jenis === 'JUAL'; })
    .sort(function (a, b) { return a.tanggal < b.tanggal ? 1 : -1; })
    .map(function (t) { return strip_(t, user); });
  return { periode: per, arsip: dariArsip, transaksi: rows };
}

function apiTransaksiDetail(d, user) {
  const id = String(d.id || '');
  let book = null;
  let t = findById_('Transaksi', id);
  if (!t) {
    const m = id.match(/^[A-Z]+-(\d{4})(\d{2})\d{2}-/);
    book = m ? openArsip_(m[1] + '-' + m[2]) : null;
    t = book ? findById_('Transaksi', id, book) : null;
    if (!t) throw new AppError('Transaksi ' + id + ' tidak ditemukan');
  }
  if (t.jenis === 'BELI' && !bolehBeli_(user)) throw new AppError('Akses ditolak');
  const detail = readAll_('Transaksi_Detail', book).filter(function (x) { return x.transaksi_id === id; })
    .map(function (x) { return strip_(normDet_(x), user); });
  const pembayaran = readAll_('Pembayaran', book).filter(function (p) { return p.transaksi_id === id; }).map(normPay_);
  const pengiriman = hasSheet_('Pengiriman', book)
    ? (readAll_('Pengiriman', book).filter(function (k) { return k.transaksi_id === id; }).map(normKirim_)[0] || null) : null;
  return { transaksi: strip_(normTrx_(t), user), detail: detail, pembayaran: pembayaran, pengiriman: pengiriman, arsip: !!book };
}

/* ---------------- PEMBATALAN (admin) ---------------- */

function apiTransaksiBatal(d, user) {
  const alasan = String(d.alasan || '').trim();
  if (!alasan) throw new AppError('Alasan pembatalan wajib diisi');
  return withLock_(function () {
    const t = findById_('Transaksi', d.id);
    if (!t) throw new AppError('Transaksi sudah diarsipkan, tidak bisa dibatalkan');
    if (t.status === 'BATAL') throw new AppError('Transaksi sudah dibatalkan');
    if (periodeOf_(t.tanggal) !== periodeNow_()) {
      throw new AppError('Hanya transaksi bulan berjalan yang bisa dibatalkan. Untuk koreksi, buat transaksi penyesuaian.');
    }
    const detail = readAll_('Transaksi_Detail').filter(function (x) { return x.transaksi_id === t.id; });
    const ctx = loadBarangCtx_();
    const logs = [];
    detail.forEach(function (x) {
      const ri = ctx.rowOf[x.barang_id];
      if (ri === undefined) return;
      const qDasar = round3_(num_(x.qty) * num_(x.isi));
      const delta = t.jenis === 'JUAL' ? qDasar : -qDasar;
      const r = ctx.vals[ri];
      r[ctx.iStok] = round3_(num_(r[ctx.iStok]) + delta);
      logs.push(logRow_({ id: x.barang_id, nama: x.nama_barang }, delta, r[ctx.iStok], 'BATAL', t.id, alasan, user));
    });
    saveBarangCols_(ctx, ['stok']);
    appendRows_('Stok_Log', logs);
    const upd = updateById_('Transaksi', t.id, { status: 'BATAL', sisa: 0, batal_oleh: user.nama, batal_alasan: alasan.slice(0, 300) });
    readAll_('Pengiriman').filter(function (k) { return k.transaksi_id === t.id && k.status !== 'SELESAI'; }).forEach(function (k) {
      updateById_('Pengiriman', k.id, { status: 'BATAL', catatan_selesai: 'Transaksi dibatalkan: ' + alasan.slice(0, 200) });
    });
    return { transaksi: strip_(normTrx_(upd), user) };
  });
}

/* ---------------- HUTANG & PIUTANG ---------------- */

/** jenis JUAL = piutang pelanggan, BELI = hutang toko ke supplier */
function apiHutangList(d, user) {
  const jenis = d.jenis === 'BELI' ? 'BELI' : 'JUAL';
  if (jenis === 'BELI' && !bolehBeli_(user)) throw new AppError('Akses ditolak');
  const rows = readAll_('Transaksi')
    .filter(function (t) { return t.status === 'HUTANG' && t.jenis === jenis; })
    .map(function (t) { return strip_(normTrx_(t), user); })
    .sort(function (a, b) { return a.tanggal < b.tanggal ? -1 : 1; });
  const kontak = {};
  readAll_(jenis === 'JUAL' ? 'Pelanggan' : 'Supplier').forEach(function (k) { kontak[k.id] = { nama: String(k.nama), hp: String(k.hp || '') }; });
  return { transaksi: rows, kontak: kontak };
}

function bayarSatu_(t, jumlah, mb, ket, user) {
  const p = {
    id: nextSeq_('PAY', 'PAY', 4, true), transaksi_id: t.id, tanggal: now_(), jenis: t.jenis, pihak_nama: t.pihak_nama,
    jumlah: jumlah, metode: mb.metode, keterangan: ket, user_id: user.id, user_nama: user.nama, rekening: mb.rekening
  };
  appendRows_('Pembayaran', [p]);
  const dibayar = num_(t.dibayar) + jumlah;
  const sisa = Math.max(0, num_(t.total) - dibayar);
  const upd = updateById_('Transaksi', t.id, { dibayar: dibayar, sisa: sisa, status: sisa > 0 ? 'HUTANG' : 'LUNAS' });
  return { pembayaran: p, transaksi: upd };
}

function apiHutangBayar(d, user) {
  const jumlah = round_(d.jumlah);
  if (jumlah <= 0) throw new AppError('Jumlah pembayaran harus lebih dari 0');
  const cache = CacheService.getScriptCache();
  const refKey = d.client_ref ? 'refp_' + String(d.client_ref).slice(0, 60) : '';
  if (refKey && cache.get(refKey)) throw new AppError('Pembayaran ini sudah tersimpan');
  const mb = metodeBayar_(d, publicSettings_());
  return withLock_(function () {
    const t = findById_('Transaksi', d.transaksi_id);
    if (!t) throw new AppError('Transaksi tidak ditemukan');
    if (t.jenis === 'BELI' && !bolehBeli_(user)) throw new AppError('Akses ditolak');
    if (t.status !== 'HUTANG') throw new AppError('Transaksi ini sudah ' + t.status);
    if (jumlah > num_(t.sisa)) throw new AppError('Jumlah melebihi sisa hutang (' + rpText_(t.sisa) + ')');
    const r = bayarSatu_(t, jumlah, mb, String(d.keterangan || '').slice(0, 300), user);
    if (refKey) cache.put(refKey, '1', 900);
    return { pembayaran: normPay_(r.pembayaran), transaksi: strip_(normTrx_(r.transaksi), user) };
  });
}

/** Bayar sekaligus untuk satu pelanggan/supplier: dialokasikan ke nota paling lama dulu. */
function apiHutangBayarPihak(d, user) {
  const jenis = d.jenis === 'BELI' ? 'BELI' : 'JUAL';
  if (jenis === 'BELI' && !bolehBeli_(user)) throw new AppError('Akses ditolak');
  let sisaBayar = round_(d.jumlah);
  if (sisaBayar <= 0) throw new AppError('Jumlah pembayaran harus lebih dari 0');
  const cache = CacheService.getScriptCache();
  const refKey = d.client_ref ? 'refp_' + String(d.client_ref).slice(0, 60) : '';
  if (refKey && cache.get(refKey)) throw new AppError('Pembayaran ini sudah tersimpan');
  const mb = metodeBayar_(d, publicSettings_());
  return withLock_(function () {
    const list = readAll_('Transaksi')
      .filter(function (t) { return t.status === 'HUTANG' && t.jenis === jenis && String(t.pihak_id) === String(d.pihak_id); })
      .sort(function (a, b) { return a.tanggal < b.tanggal ? -1 : 1; });
    const totalSisa = list.reduce(function (s, t) { return s + num_(t.sisa); }, 0);
    if (!list.length) throw new AppError('Tidak ada hutang untuk kontak ini');
    if (sisaBayar > totalSisa) throw new AppError('Jumlah melebihi total hutang (' + rpText_(totalSisa) + ')');
    const ket = (String(d.keterangan || '').trim() + ' (bayar gabungan)').trim().slice(0, 300);
    const alokasi = [];
    for (let i = 0; i < list.length && sisaBayar > 0; i++) {
      const j = Math.min(sisaBayar, num_(list[i].sisa));
      const r = bayarSatu_(list[i], j, mb, ket, user);
      alokasi.push({ transaksi_id: list[i].id, jumlah: j, lunas: r.transaksi.status === 'LUNAS' });
      sisaBayar -= j;
    }
    if (refKey) cache.put(refKey, '1', 900);
    return { alokasi: alokasi };
  });
}

/* ---------------- DASHBOARD ---------------- */

function apiDashboard(d, user) {
  const isAdmin = user.role === 'admin';
  const S = publicSettings_();
  const bolehBeli = bolehBeli_(user, S);
  const today = today_();
  const per = periodeNow_();
  const trx = readAll_('Transaksi').map(normTrx_);
  const pay = readAll_('Pembayaran');
  const batal = {};
  trx.forEach(function (t) { if (t.status === 'BATAL') batal[t.id] = true; });

  const hari = { jumlah: 0, omzet: 0, laba: 0, kas_masuk: 0, tunai: 0, transfer: 0 };
  const bulan = { jumlah: 0, omzet: 0, laba: 0 };
  const piutang = { total: 0, nota: 0, jatuh_tempo: 0, pelanggan: {} };
  const hutang = { total: 0, nota: 0, jatuh_tempo: 0 };

  trx.forEach(function (t) {
    if (t.status === 'HUTANG') {
      const tgt = t.jenis === 'JUAL' ? piutang : hutang;
      tgt.total += t.sisa;
      tgt.nota++;
      if (t.jatuh_tempo && t.jatuh_tempo < today) tgt.jatuh_tempo++;
      if (t.jenis === 'JUAL') piutang.pelanggan[t.pihak_id] = true;
    }
    if (t.jenis !== 'JUAL' || t.status === 'BATAL') return;
    if (t.tanggal.slice(0, 10) === today) {
      hari.jumlah++; hari.omzet += t.total; hari.laba += t.total - t.hpp;
      if (!t.hutang) { hari.kas_masuk += t.dibayar; hari.tunai += t.bayar_tunai; hari.transfer += t.bayar_transfer; }
    }
    if (periodeOf_(t.tanggal) === per) {
      bulan.jumlah++; bulan.omzet += t.total; bulan.laba += t.total - t.hpp;
    }
  });
  pay.forEach(function (p) {
    if (p.jenis === 'JUAL' && String(p.tanggal).slice(0, 10) === today && !batal[p.transaksi_id]) {
      hari.kas_masuk += num_(p.jumlah);
      if (p.metode === 'Transfer') hari.transfer += num_(p.jumlah); else hari.tunai += num_(p.jumlah);
    }
  });
  piutang.pelanggan = Object.keys(piutang.pelanggan).length;

  const stokMenipis = readAll_('Barang')
    .filter(function (b) { return isTrue_(b.aktif) && num_(b.stok) <= num_(b.stok_minimum); })
    .map(function (b) { return { id: b.id, nama: String(b.nama), stok: num_(b.stok), stok_minimum: num_(b.stok_minimum), satuan_dasar: String(b.satuan_dasar) }; })
    .sort(function (a, b) { return a.stok - b.stok; })
    .slice(0, 30);

  const terakhir = trx.filter(function (t) { return bolehBeli || t.jenis === 'JUAL'; })
    .sort(function (a, b) { return a.tanggal < b.tanggal ? 1 : -1; })
    .slice(0, 8)
    .map(function (t) { return strip_(t, user); });

  const res = { hari: hari, bulan: bulan, piutang: piutang, stok_menipis: stokMenipis, terakhir: terakhir };
  if (bolehBeli) res.hutang = hutang;
  if (!isAdmin) { delete hari.laba; delete bulan.laba; }
  const kirim = { menunggu: 0, dikirim: 0, hari_ini: 0, terlambat: 0 };
  readAll_('Pengiriman').forEach(function (k) {
    if (k.status === 'MENUNGGU') kirim.menunggu++;
    if (k.status === 'DIKIRIM') kirim.dikirim++;
    if (k.status === 'MENUNGGU' || k.status === 'DIKIRIM') {
      if (String(k.jadwal) === today) kirim.hari_ini++;
      if (String(k.jadwal) < today) kirim.terlambat++;
    }
  });
  res.pengiriman = kirim;
  if (isAdmin) res.belum_tutup = periodeBelumTutup_(trx, pay, readAll_('Stok_Log'));
  return res;
}
