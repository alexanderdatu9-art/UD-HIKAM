/**
 * ============================================================
 *  Pengiriman.gs : pengantaran barang ke pelanggan
 *  Status: MENUNGGU (perlu diantar) → DIKIRIM (dalam perjalanan)
 *          → SELESAI (diterima)  |  BATAL
 * ============================================================
 */

function ringkasBarang_(detail) {
  return detail.map(function (x) {
    return round3_(x.qty) + ' ' + x.satuan + ' ' + x.nama_barang;
  }).join(', ').slice(0, 1000);
}

function normKirim_(k) {
  k.ongkir = num_(k.ongkir);
  ['tanggal', 'jadwal', 'hp', 'waktu_kirim', 'waktu_selesai', 'nama', 'alamat', 'catatan', 'barang', 'sopir', 'penerima', 'catatan_selesai']
    .forEach(function (f) { k[f] = String(k[f] == null ? '' : k[f]); });
  return k;
}

/** Semua pengiriman di file utama (yang belum selesai + yang selesai tapi belum diarsip), plus info tagihan notanya. */
function apiPengirimanList(d, user) {
  const trx = {};
  readAll_('Transaksi').forEach(function (t) { trx[t.id] = normTrx_(t); });
  const kontakHp = {};
  readAll_('Pelanggan').forEach(function (k) { kontakHp[k.id] = String(k.hp || ''); });
  return readAll_('Pengiriman').map(function (k) {
    k = normKirim_(k);
    const t = trx[k.transaksi_id];
    if (t) {
      k.total = t.total;
      k.sisa = t.sisa;
      k.status_bayar = t.status;
      k.pihak_id = t.pihak_id;
      if (!k.hp && t.pihak_id) k.hp = kontakHp[t.pihak_id] || '';
    }
    return k;
  }).sort(function (a, b) { return a.jadwal < b.jadwal ? -1 : a.jadwal > b.jadwal ? 1 : (a.id < b.id ? -1 : 1); });
}

/**
 * d = { id, aksi, ... }
 *  aksi 'berangkat' : MENUNGGU → DIKIRIM   { sopir }
 *  aksi 'selesai'   : → SELESAI            { penerima, catatan }
 *  aksi 'gagal'     : DIKIRIM → MENUNGGU   { catatan, jadwal? }  (misal rumah kosong, dijadwal ulang)
 *  aksi 'ubah'      : ganti jadwal / alamat / hp / nama / catatan (selama belum selesai)
 *  aksi 'batal'     : admin, pengantaran dibatalkan (misal pelanggan ambil sendiri)
 */
function apiPengirimanUpdate(d, user) {
  const aksi = String(d.aksi || '');
  return withLock_(function () {
    const k = findById_('Pengiriman', d.id);
    if (!k) throw new AppError('Data pengiriman tidak ditemukan (mungkin sudah diarsip)');
    const aktif = k.status === 'MENUNGGU' || k.status === 'DIKIRIM';
    const now = now_();
    let patch;
    if (aksi === 'berangkat') {
      if (k.status !== 'MENUNGGU') throw new AppError('Pengiriman ini sudah ' + k.status);
      patch = { status: 'DIKIRIM', sopir: String(d.sopir || '').trim().slice(0, 60), waktu_kirim: now };
    } else if (aksi === 'selesai') {
      if (!aktif) throw new AppError('Pengiriman ini sudah ' + k.status);
      patch = {
        status: 'SELESAI', waktu_selesai: now, penerima: String(d.penerima || '').trim().slice(0, 100),
        catatan_selesai: String(d.catatan || '').trim().slice(0, 300)
      };
      if (!k.waktu_kirim) patch.waktu_kirim = now;
      if (d.sopir !== undefined && !k.sopir) patch.sopir = String(d.sopir || '').trim().slice(0, 60);
    } else if (aksi === 'gagal') {
      if (k.status !== 'DIKIRIM') throw new AppError('Hanya pengiriman yang sedang di perjalanan');
      const alasan = String(d.catatan || '').trim();
      if (!alasan) throw new AppError('Isi alasan gagal antar');
      patch = {
        status: 'MENUNGGU', waktu_kirim: '',
        catatan: (String(k.catatan || '') + ' | Gagal antar ' + now.slice(0, 16) + ': ' + alasan).replace(/^ \| /, '').slice(0, 500)
      };
      if (d.jadwal) patch.jadwal = String(d.jadwal).slice(0, 10);
    } else if (aksi === 'ubah') {
      if (!aktif) throw new AppError('Pengiriman ini sudah ' + k.status);
      patch = {};
      ['nama', 'hp', 'alamat', 'catatan', 'jadwal'].forEach(function (f) {
        if (d[f] !== undefined) patch[f] = String(d[f]).trim().slice(0, f === 'alamat' || f === 'catatan' ? 500 : 100);
      });
      if (patch.alamat === '') throw new AppError('Alamat tidak boleh kosong');
      if (patch.jadwal !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(patch.jadwal)) throw new AppError('Tanggal antar tidak valid');
    } else if (aksi === 'batal') {
      if (user.role !== 'admin') throw new AppError('Hanya admin yang bisa membatalkan pengantaran');
      if (!aktif) throw new AppError('Pengiriman ini sudah ' + k.status);
      patch = { status: 'BATAL', waktu_selesai: now, catatan_selesai: String(d.catatan || 'Dibatalkan').slice(0, 300) };
    } else {
      throw new AppError('Aksi pengiriman tidak dikenal');
    }
    Object.keys(patch).forEach(function (f) { if (f === 'nama' || f === 'sopir') patch[f] = patch[f] || k[f]; });
    return normKirim_(updateById_('Pengiriman', k.id, patch));
  });
}
