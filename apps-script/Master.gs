/**
 * ============================================================
 *  Master.gs : login, pengguna, pengaturan, barang, satuan,
 *              foto (Google Drive), pelanggan & supplier
 * ============================================================
 */

/* ---------------- AUTH ---------------- */

function apiLogin(d) {
  const username = String(d.username || '').trim().toLowerCase();
  const password = String(d.password || '');
  if (!username || !password) throw new AppError('Username dan password wajib diisi');
  const cache = CacheService.getScriptCache();
  const failKey = 'fail_' + username;
  const fails = num_(cache.get(failKey));
  if (fails >= 5) throw new AppError('Terlalu banyak percobaan gagal. Coba lagi 5 menit lagi.');
  const u = readAll_('Users').find(function (x) { return String(x.username).toLowerCase() === username; });
  if (!u || !isTrue_(u.aktif) || hashPassword_(password, u.salt) !== u.password_hash) {
    cache.put(failKey, String(fails + 1), 300);
    throw new AppError('Username atau password salah');
  }
  cache.remove(failKey);
  return {
    token: createSession_(u),
    user: { id: u.id, username: u.username, nama: u.nama, role: u.role },
    settings: publicSettings_()
  };
}

function apiLogout(d, user) {
  CacheService.getScriptCache().remove('sess_' + user.token);
  return true;
}

function apiMe(d, user) {
  return { user: { id: user.id, username: user.username, nama: user.nama, role: user.role }, settings: publicSettings_() };
}

function apiGantiPassword(d, user) {
  const baru = String(d.password_baru || '');
  if (baru.length < 6) throw new AppError('Password baru minimal 6 karakter');
  return withLock_(function () {
    const u = findById_('Users', user.id);
    if (hashPassword_(String(d.password_lama || ''), u.salt) !== u.password_hash) throw new AppError('Password lama salah');
    const salt = uid_();
    updateById_('Users', u.id, { password_hash: hashPassword_(baru, salt), salt: salt });
    return true;
  });
}

/* ---------------- PENGGUNA (admin) ---------------- */

function apiUserList() {
  return readAll_('Users').map(function (u) {
    return { id: u.id, username: u.username, nama: u.nama, role: u.role, aktif: isTrue_(u.aktif), dibuat: u.dibuat };
  });
}

function apiUserSimpan(d, user) {
  const username = String(d.username || '').trim().toLowerCase();
  const nama = String(d.nama || '').trim();
  const role = d.role === 'admin' ? 'admin' : 'kasir';
  const aktif = d.aktif === undefined ? true : !!d.aktif;
  const password = String(d.password || '');
  if (!/^[a-z0-9._]{3,20}$/.test(username)) throw new AppError('Username 3-20 karakter: huruf kecil, angka, titik, garis bawah');
  if (!nama) throw new AppError('Nama wajib diisi');
  if (password && password.length < 6) throw new AppError('Password minimal 6 karakter');

  return withLock_(function () {
    const all = readAll_('Users');
    if (all.some(function (u) { return String(u.username).toLowerCase() === username && u.id !== d.id; })) {
      throw new AppError('Username sudah dipakai');
    }
    if (d.id) {
      const cur = all.find(function (u) { return u.id === d.id; });
      if (!cur) throw new AppError('Pengguna tidak ditemukan');
      if (cur.id === user.id && (!aktif || role !== 'admin')) throw new AppError('Tidak bisa menonaktifkan / menurunkan role akun sendiri');
      const patch = { username: username, nama: nama, role: role, aktif: aktif };
      if (password) {
        patch.salt = uid_();
        patch.password_hash = hashPassword_(password, patch.salt);
      }
      updateById_('Users', cur.id, patch);
      return { id: cur.id };
    }
    if (!password) throw new AppError('Password wajib diisi untuk pengguna baru');
    const salt = uid_();
    const id = nextSeq_('USR', 'USR', 3);
    appendRows_('Users', [{ id: id, username: username, password_hash: hashPassword_(password, salt), salt: salt, nama: nama, role: role, aktif: aktif, dibuat: now_() }]);
    return { id: id };
  });
}

/* ---------------- PENGATURAN (admin) ---------------- */

function apiPengaturanSimpan(d) {
  return withLock_(function () {
    const s = getSettings_();
    Object.keys(DEFAULT_SETTINGS).forEach(function (k) {
      if (d[k] !== undefined && d[k] !== null) s[k] = String(d[k]).slice(0, 500);
    });
    rewriteSheet_('Pengaturan', Object.keys(s).map(function (k) { return { key: k, value: s[k] }; }));
    return publicSettings_();
  });
}

/* ---------------- BARANG ---------------- */

function fotoIds_(b) {
  return String(b.foto_ids || '').split(',').map(function (x) { return x.trim(); }).filter(String);
}

function apiBarangList(d, user) {
  const isAdmin = user.role === 'admin';
  const bySat = {};
  readAll_('Barang_Satuan').forEach(function (s) {
    (bySat[s.barang_id] = bySat[s.barang_id] || []).push({
      id: s.id, satuan: String(s.satuan), isi: num_(s.isi), harga_jual: num_(s.harga_jual), barcode: String(s.barcode || '')
    });
  });
  return readAll_('Barang')
    .filter(function (b) { return isTrue_(b.aktif) || (isAdmin && d.semua); })
    .map(function (b) {
      const o = {
        id: b.id, kode: String(b.kode || ''), nama: String(b.nama), kategori: String(b.kategori || ''),
        satuan_dasar: String(b.satuan_dasar), stok: num_(b.stok), stok_minimum: num_(b.stok_minimum),
        foto_ids: fotoIds_(b), aktif: isTrue_(b.aktif),
        satuan: (bySat[b.id] || []).sort(function (a, c) { return a.isi - c.isi; })
      };
      if (isAdmin) o.harga_beli = num_(b.harga_beli);
      return o;
    });
}

function apiBarangSimpan(d, user) {
  const nama = String(d.nama || '').trim();
  if (!nama) throw new AppError('Nama barang wajib diisi');
  const satuan = (d.satuan || []).map(function (s) {
    return { id: s.id || '', satuan: String(s.satuan || '').trim(), isi: num_(s.isi), harga_jual: Math.max(0, num_(s.harga_jual)), barcode: String(s.barcode || '').trim() };
  }).filter(function (s) { return s.satuan; });
  if (!satuan.length) throw new AppError('Minimal harus ada satu satuan');
  if (satuan.some(function (s) { return !(s.isi > 0); })) throw new AppError('Isi setiap satuan harus lebih dari 0');
  const dasar = satuan.find(function (s) { return s.isi === 1; });
  if (!dasar) throw new AppError('Harus ada satuan dasar dengan isi = 1');
  const namaSat = {};
  satuan.forEach(function (s) {
    const k = s.satuan.toLowerCase();
    if (namaSat[k]) throw new AppError('Nama satuan "' + s.satuan + '" dobel');
    namaSat[k] = 1;
  });

  return withLock_(function () {
    const all = readAll_('Barang');
    const allSat = readAll_('Barang_Satuan');
    const kode = String(d.kode || '').trim();
    if (kode && all.some(function (b) { return String(b.kode) === kode && b.id !== d.id; })) throw new AppError('Kode barang "' + kode + '" sudah dipakai');

    const bcLain = {};
    allSat.forEach(function (s) { if (s.barang_id !== d.id && s.barcode !== '') bcLain[String(s.barcode)] = true; });
    const seen = {};
    satuan.forEach(function (s) {
      if (!s.barcode) return;
      if (bcLain[s.barcode] || seen[s.barcode]) throw new AppError('Barcode ' + s.barcode + ' sudah dipakai barang/satuan lain');
      seen[s.barcode] = true;
    });

    const now = now_();
    const base = {
      kode: kode, nama: nama, kategori: String(d.kategori || '').trim(), satuan_dasar: dasar.satuan,
      harga_beli: Math.max(0, num_(d.harga_beli)), stok_minimum: Math.max(0, num_(d.stok_minimum)),
      aktif: d.aktif === undefined ? true : !!d.aktif, diubah: now
    };
    let barang;
    if (d.id) {
      barang = updateById_('Barang', d.id, base);
    } else {
      const stok = Math.max(0, round3_(d.stok_awal));
      barang = Object.assign({ id: nextSeq_('BRG', 'BRG', 4), stok: stok, foto_ids: '', dibuat: now }, base);
      appendRows_('Barang', [barang]);
      if (stok > 0) appendRows_('Stok_Log', [logRow_(barang, stok, stok, 'STOK_AWAL', barang.id, 'Stok awal', user)]);
    }
    const lain = allSat.filter(function (s) { return s.barang_id !== barang.id; });
    const milik = satuan.map(function (s) {
      return { id: s.id || 'SAT-' + uid_(), barang_id: barang.id, satuan: s.satuan, isi: s.isi, harga_jual: s.harga_jual, barcode: s.barcode };
    });
    rewriteSheet_('Barang_Satuan', lain.concat(milik));
    return { id: barang.id };
  });
}

function logRow_(barang, perubahan, stokAkhir, sumber, refId, ket, user) {
  return {
    id: 'SL-' + uid_(), tanggal: now_(), barang_id: barang.id, nama_barang: barang.nama, perubahan: round3_(perubahan),
    stok_akhir: round3_(stokAkhir), sumber: sumber, ref_id: refId || '', keterangan: ket || '', user_id: user ? user.id : 'SYSTEM'
  };
}

function apiStokOpname(d, user) {
  const baru = round3_(d.stok_baru);
  if (baru < 0) throw new AppError('Stok tidak boleh minus');
  return withLock_(function () {
    const b = findById_('Barang', d.barang_id);
    if (!b) throw new AppError('Barang tidak ditemukan');
    const selisih = baru - num_(b.stok);
    updateById_('Barang', b.id, { stok: baru, diubah: now_() });
    appendRows_('Stok_Log', [logRow_(b, selisih, baru, 'OPNAME', '', String(d.keterangan || 'Stok opname'), user)]);
    return { stok: baru, selisih: selisih };
  });
}

/* ---------------- FOTO BARANG (Google Drive) ---------------- */

function apiFotoUpload(d) {
  if (!d.data) throw new AppError('Data foto kosong');
  const bytes = Utilities.base64Decode(String(d.data).replace(/^data:[^,]+,/, ''));
  if (bytes.length > 3 * 1024 * 1024) throw new AppError('Foto terlalu besar (maks 3 MB)');
  return withLock_(function () {
    const b = findById_('Barang', d.barang_id);
    if (!b) throw new AppError('Barang tidak ditemukan');
    const ids = fotoIds_(b);
    if (ids.length >= 3) throw new AppError('Maksimal 3 foto per barang');
    const blob = Utilities.newBlob(bytes, d.mime || 'image/jpeg', b.id + '_' + Date.now() + '.jpg');
    const file = folder_('FOTO_FOLDER_ID').createFile(blob);
    try {
      file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    } catch (e) {
      file.setTrashed(true);
      throw new AppError('Google Drive menolak membagikan foto secara publik: ' + e.message);
    }
    ids.push(file.getId());
    updateById_('Barang', b.id, { foto_ids: ids.join(','), diubah: now_() });
    return { foto_ids: ids };
  });
}

function apiFotoHapus(d) {
  return withLock_(function () {
    const b = findById_('Barang', d.barang_id);
    if (!b) throw new AppError('Barang tidak ditemukan');
    const ids = fotoIds_(b).filter(function (x) { return x !== d.foto_id; });
    updateById_('Barang', b.id, { foto_ids: ids.join(','), diubah: now_() });
    try { DriveApp.getFileById(d.foto_id).setTrashed(true); } catch (e) { /* file sudah tidak ada */ }
    return { foto_ids: ids };
  });
}

/* ---------------- PELANGGAN & SUPPLIER ---------------- */

function kontakSheet_(tipe, user) {
  const t = tipe === 'Supplier' ? 'Supplier' : 'Pelanggan';
  if (t === 'Supplier' && !bolehBeli_(user)) throw new AppError('Akses ditolak');
  return t;
}

function apiKontakList(d, user) {
  const t = kontakSheet_(d.tipe, user);
  return readAll_(t).filter(function (k) { return isTrue_(k.aktif) || d.semua; }).map(function (k) {
    return { id: k.id, nama: String(k.nama), hp: String(k.hp || ''), alamat: String(k.alamat || ''), catatan: String(k.catatan || ''), aktif: isTrue_(k.aktif) };
  });
}

function apiKontakSimpan(d, user) {
  const t = kontakSheet_(d.tipe, user);
  const nama = String(d.nama || '').trim();
  if (!nama) throw new AppError('Nama wajib diisi');
  const data = {
    nama: nama, hp: String(d.hp || '').trim(), alamat: String(d.alamat || '').trim(), catatan: String(d.catatan || '').trim(),
    aktif: d.aktif === undefined ? true : !!d.aktif
  };
  return withLock_(function () {
    const all = readAll_(t);
    if (all.some(function (k) { return String(k.nama).toLowerCase() === nama.toLowerCase() && k.id !== d.id; })) {
      throw new AppError('Nama "' + nama + '" sudah terdaftar. Gunakan nama yang berbeda (misal tambah alamat).');
    }
    if (d.id) {
      if (user.role !== 'admin' && data.aktif === false) throw new AppError('Hanya admin yang bisa menonaktifkan kontak');
      return updateById_(t, d.id, data);
    }
    const row = Object.assign({ id: nextSeq_(t === 'Pelanggan' ? 'PLG' : 'SUP', t === 'Pelanggan' ? 'PLG' : 'SUP', 4), dibuat: now_() }, data);
    appendRows_(t, [row]);
    return row;
  });
}
