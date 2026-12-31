/**
 * Uji backend end-to-end memakai mock Google Apps Script.
 * Jalankan: node dev/test-backend.js
 */
const assert = require('assert');
const { createGas } = require('./mock-gas');

const g = createGas();
let passed = 0;
function ok(cond, msg) { assert.ok(cond, msg); passed++; }
function call(token, action, data) {
  const r = g.post({ action, token, data });
  if (!r.ok) throw Object.assign(new Error(action + ': ' + r.error), { res: r });
  return r.data;
}
function fail(token, action, data, re) {
  const r = g.post({ action, token, data });
  ok(!r.ok, action + ' seharusnya gagal');
  if (re) ok(re.test(r.error), `pesan error "${r.error}" cocok ${re}`);
  return r;
}

// Mulai dari tanggal 10 bulan ini supaya tidak bergantung tanggal hari ini
const now = new Date();
g.setOffsetMs(0);
const d10 = new Date(now.getFullYear(), now.getMonth(), 10, 10, 0, 0);
g.setOffsetMs(d10.getTime() - Date.now());

g.run('setup');
g.run('setup'); // aman dijalankan ulang
const mainBook = g.book();
ok(mainBook.getSheetByName('Transaksi'), 'sheet Transaksi dibuat');
ok(!mainBook.getSheetByName('Sheet1'), 'Sheet1 dihapus');
ok(mainBook.getSheetByName('Users').getLastRow() === 2, 'admin default hanya satu (setup idempoten)');

// ---- login ----
fail('', 'login', { username: 'admin', password: 'salah' }, /salah/);
const adm = call('', 'login', { username: 'admin', password: 'admin123' });
const A = adm.token;
ok(adm.user.role === 'admin', 'login admin');
fail('tokenpalsu', 'dashboard', {}, /Sesi/);

// ---- pengguna kasir ----
call(A, 'userSimpan', { username: 'budi', nama: 'Budi Kasir', role: 'kasir', password: 'kasir123' });
fail(A, 'userSimpan', { username: 'budi', nama: 'x', role: 'kasir', password: 'kasir123' }, /sudah dipakai/);
const K = call('', 'login', { username: 'budi', password: 'kasir123' }).token;
fail(K, 'userList', {}, /Akses ditolak/);
fail(A, 'userSimpan', { id: adm.user.id, username: 'admin', nama: 'Admin', role: 'kasir' }, /akun sendiri/);

// ---- barang multi satuan ----
call(A, 'barangSimpan', {
  kode: '00123', nama: 'Indomie Goreng', kategori: 'Mie', harga_beli: 2500, stok_minimum: 24, stok_awal: 100,
  satuan: [{ satuan: 'pcs', isi: 1, harga_jual: 3500, barcode: '089686010947' }, { satuan: 'dus', isi: 40, harga_jual: 120000, barcode: '1089686010944' }]
});
call(A, 'barangSimpan', { nama: 'Gula Pasir', kategori: 'Sembako', harga_beli: 14000, stok_awal: 20.5, satuan: [{ satuan: 'kg', isi: 1, harga_jual: 16500 }] });
fail(A, 'barangSimpan', { nama: 'Dobel', satuan: [{ satuan: 'pcs', isi: 1, harga_jual: 1, barcode: '089686010947' }] }, /Barcode/);
fail(A, 'barangSimpan', { nama: 'Tanpa dasar', satuan: [{ satuan: 'dus', isi: 12, harga_jual: 1 }] }, /isi = 1/);
fail(K, 'barangSimpan', { nama: 'x', satuan: [{ satuan: 'pcs', isi: 1 }] }, /Akses ditolak/);

let barangA = call(A, 'barangList', {});
const mie = barangA.find(b => b.nama === 'Indomie Goreng');
const gula = barangA.find(b => b.nama === 'Gula Pasir');
ok(mie.kode === '00123', 'kode dengan nol di depan tetap utuh (kolom teks)');
ok(mie.satuan[1].barcode === '1089686010944', 'barcode panjang utuh');
ok(mie.harga_beli === 2500, 'admin melihat harga beli');
const barangK = call(K, 'barangList', {});
ok(barangK[0].harga_beli === undefined, 'kasir TIDAK menerima harga beli');
const pcs = mie.satuan.find(s => s.satuan === 'pcs'), dus = mie.satuan.find(s => s.satuan === 'dus');

// ---- foto ----
const img = Buffer.from('fakejpeg').toString('base64');
for (let i = 0; i < 3; i++) call(A, 'fotoUpload', { barang_id: mie.id, data: 'data:image/jpeg;base64,' + img });
fail(A, 'fotoUpload', { barang_id: mie.id, data: img }, /Maksimal 3/);
let f = call(A, 'barangList', {}).find(b => b.id === mie.id).foto_ids;
ok(f.length === 3, '3 foto tersimpan');
call(A, 'fotoHapus', { barang_id: mie.id, foto_id: f[0] });
ok(g.files[f[0]].trashed, 'foto lama dibuang ke sampah Drive');

// ---- edit barang: satuan & harga tetap, stok tidak berubah ----
call(A, 'barangSimpan', { id: mie.id, kode: '00123', nama: 'Indomie Goreng', kategori: 'Mie', harga_beli: 2500, stok_minimum: 24,
  satuan: mie.satuan.map(s => Object.assign({}, s, s.satuan === 'pcs' ? { harga_jual: 3500 } : {})) });
ok(call(A, 'barangList', {}).find(b => b.id === mie.id).stok === 100, 'edit barang tidak mengubah stok');

// ---- pelanggan ----
const plg = call(K, 'kontakSimpan', { tipe: 'Pelanggan', nama: 'Pak Andi', hp: '081234567890' });
ok(plg.hp === '081234567890', 'nomor HP dengan 0 di depan utuh');
fail(K, 'kontakSimpan', { tipe: 'Pelanggan', nama: 'pak andi' }, /sudah terdaftar/);
fail(K, 'kontakSimpan', { tipe: 'Supplier', nama: 'PT X' }, /Akses ditolak/);
const sup = call(A, 'kontakSimpan', { tipe: 'Supplier', nama: 'Agen Sembako Jaya', hp: '0811' });

// ---- transaksi jual lunas dengan kembalian ----
const t1 = call(K, 'transaksiSimpan', {
  jenis: 'JUAL', client_ref: 'ref-1',
  items: [{ barang_id: mie.id, satuan_id: pcs.id, qty: 10 }, { barang_id: mie.id, satuan_id: dus.id, qty: 1 }],
  dibayar: 200000
});
ok(t1.transaksi.total === 155000 && t1.kembalian === 45000 && t1.transaksi.status === 'LUNAS', 'jual lunas + kembalian');
ok(t1.transaksi.hpp === undefined, 'kasir tidak menerima HPP');
ok(/^TRX-\d{8}-0001$/.test(t1.transaksi.id), 'format nomor nota TRX-YYYYMMDD-0001');
const dup = call(K, 'transaksiSimpan', { jenis: 'JUAL', client_ref: 'ref-1', items: [{ barang_id: mie.id, satuan_id: pcs.id, qty: 10 }], dibayar: 0 });
ok(dup.transaksi.id === t1.transaksi.id, 'kirim ulang (client_ref sama) tidak membuat transaksi dobel');
ok(call(A, 'barangList', {}).find(b => b.id === mie.id).stok === 50, 'stok berkurang 10 pcs + 1 dus (40) = 50');

// ---- harga kasir tidak bisa diubah, diskon dibatasi ----
const t2 = call(K, 'transaksiSimpan', { jenis: 'JUAL', items: [{ barang_id: gula.id, satuan_id: gula.satuan[0].id, qty: 1, harga: 1 }], dibayar: 16500 });
ok(t2.transaksi.total === 16500, 'kasir tidak bisa override harga');
fail(K, 'transaksiSimpan', { jenis: 'JUAL', items: [{ barang_id: gula.id, satuan_id: gula.satuan[0].id, qty: 1 }], diskon_nota_tipe: '%', diskon_nota_nilai: 20, dibayar: 0 }, /batas kasir/);
const t3 = call(K, 'transaksiSimpan', { jenis: 'JUAL', items: [{ barang_id: gula.id, satuan_id: gula.satuan[0].id, qty: 2, diskon_tipe: 'Rp', diskon_nilai: 1000 }],
  diskon_nota_tipe: '%', diskon_nota_nilai: 5, dibayar: 30400 });
ok(t3.transaksi.subtotal === 32000 && t3.transaksi.diskon_nota === 1600 && t3.transaksi.total === 30400, 'diskon item + diskon nota % dihitung benar');

// ---- stok tidak cukup ----
fail(K, 'transaksiSimpan', { jenis: 'JUAL', items: [{ barang_id: gula.id, satuan_id: gula.satuan[0].id, qty: 999 }], dibayar: 0 }, /tidak cukup/);

// ---- hutang ----
fail(K, 'transaksiSimpan', { jenis: 'JUAL', items: [{ barang_id: mie.id, satuan_id: pcs.id, qty: 1 }], dibayar: 0 }, /pilih pelanggan/);
const h1 = call(K, 'transaksiSimpan', { jenis: 'JUAL', pihak_id: plg.id, items: [{ barang_id: mie.id, satuan_id: dus.id, qty: 1 }], dibayar: 50000,
  jatuh_tempo: '2099-01-01', keterangan: 'Ambil dulu, sisanya minggu depan' });
ok(h1.transaksi.status === 'HUTANG' && h1.transaksi.sisa === 70000, 'bayar sebagian → hutang 70.000');
ok(h1.pembayaran.length === 1 && h1.pembayaran[0].jumlah === 50000, 'DP tercatat di Pembayaran');
const h2 = call(K, 'transaksiSimpan', { jenis: 'JUAL', pihak_id: plg.id, items: [{ barang_id: mie.id, satuan_id: pcs.id, qty: 2 }], dibayar: 0 });
ok(h2.transaksi.sisa === 7000, 'dibayar 0 → hutang penuh');
let hl = call(K, 'hutangList', { jenis: 'JUAL' });
ok(hl.transaksi.length === 2 && hl.kontak[plg.id].hp === '081234567890', 'daftar piutang');
fail(K, 'hutangBayar', { transaksi_id: h1.transaksi.id, jumlah: 999999 }, /melebihi/);
call(K, 'hutangBayar', { transaksi_id: h1.transaksi.id, jumlah: 20000, keterangan: 'cicilan 1', client_ref: 'p1' });
fail(K, 'hutangBayar', { transaksi_id: h1.transaksi.id, jumlah: 20000, client_ref: 'p1' }, /sudah tersimpan/);
const al = call(K, 'hutangBayarPihak', { jenis: 'JUAL', pihak_id: plg.id, jumlah: 52000, keterangan: 'lunasi semua' });
ok(al.alokasi.length === 2 && al.alokasi[0].jumlah === 50000 && al.alokasi[1].jumlah === 2000, 'bayar gabungan dialokasikan ke nota terlama');
const det = call(K, 'transaksiDetail', { id: h1.transaksi.id });
ok(det.transaksi.status === 'LUNAS' && det.pembayaran.length === 3, 'nota lunas + 3 riwayat pembayaran');
ok(call(K, 'hutangList', { jenis: 'JUAL' }).transaksi[0].sisa === 5000, 'nota kedua sisa 5.000');

// ---- pembelian ----
fail(K, 'transaksiSimpan', { jenis: 'BELI', items: [] }, /Akses ditolak/);
const b1 = call(A, 'transaksiSimpan', { jenis: 'BELI', pihak_id: sup.id, items: [{ barang_id: mie.id, satuan_id: dus.id, qty: 2, harga: 104000 }], dibayar: 100000 });
ok(b1.transaksi.status === 'HUTANG' && b1.transaksi.sisa === 108000, 'pembelian sebagian → hutang ke supplier');
barangA = call(A, 'barangList', {});
const mie2 = barangA.find(b => b.id === mie.id);
ok(mie2.harga_beli === 2600, 'harga beli diperbarui dari pembelian terakhir (104.000 / 40)');
ok(mie2.stok === 50 - 40 - 2 + 80, 'stok bertambah 2 dus = 80 pcs');
ok(call(A, 'hutangList', { jenis: 'BELI' }).transaksi.length === 1, 'hutang supplier terdaftar');

// ---- batal ----
fail(K, 'transaksiBatal', { id: t2.transaksi.id, alasan: 'x' }, /Akses ditolak/);
const stokGula = barangA.find(b => b.id === gula.id).stok;
call(A, 'transaksiBatal', { id: t2.transaksi.id, alasan: 'salah input' });
ok(call(A, 'barangList', {}).find(b => b.id === gula.id).stok === stokGula + 1, 'batal mengembalikan stok');

// ---- opname ----
call(A, 'stokOpname', { barang_id: gula.id, stok_baru: 15, keterangan: 'hitung fisik' });
ok(call(A, 'barangList', {}).find(b => b.id === gula.id).stok === 15, 'stok opname');

// ---- tunai / transfer ----
const set = call(A, 'pengaturanSimpan', { rekening_bank: 'BRI 1234567890 a.n. UD. HIKAM\nBCA 0987654321 a.n. UD. HIKAM' });
ok(set.rekening.length === 2 && set.nama_toko === 'UD. HIKAM', 'daftar rekening & nama toko UD. HIKAM');
const gl = call(A, 'barangList', {}).find(b => b.id === gula.id);
fail(K, 'transaksiSimpan', { jenis: 'JUAL', items: [{ barang_id: gula.id, satuan_id: gl.satuan[0].id, qty: 1 }], bayar_tunai: 0, bayar_transfer: 16500 }, /rekening/);
fail(K, 'transaksiSimpan', { jenis: 'JUAL', items: [{ barang_id: gula.id, satuan_id: gl.satuan[0].id, qty: 1 }], bayar_transfer: 20000, rekening: 'BRI' }, /melebihi total/);
const tf = call(K, 'transaksiSimpan', { jenis: 'JUAL', items: [{ barang_id: gula.id, satuan_id: gl.satuan[0].id, qty: 2 }],
  bayar_tunai: 20000, bayar_transfer: 25000, rekening: set.rekening[0] });
ok(tf.transaksi.metode === 'Tunai+Transfer' && tf.transaksi.bayar_tunai === 8000 && tf.kembalian === 12000 && tf.transaksi.status === 'LUNAS',
  'bayar gabungan: transfer 25rb + tunai 8rb dipakai, kembalian 12rb dari tunai');
const plg2 = call(K, 'kontakSimpan', { tipe: 'Pelanggan', nama: 'Pak Rudi Springbed' });
const dp = call(K, 'transaksiSimpan', { jenis: 'JUAL', pihak_id: plg2.id, items: [{ barang_id: gula.id, satuan_id: gl.satuan[0].id, qty: 1 }],
  bayar_tunai: 5000, bayar_transfer: 6000, rekening: set.rekening[1] });
ok(dp.pembayaran.length === 2 && dp.pembayaran[1].metode === 'Transfer' && dp.pembayaran[1].rekening === set.rekening[1], 'DP gabungan → 2 baris pembayaran (tunai & transfer)');
fail(K, 'hutangBayar', { transaksi_id: dp.transaksi.id, jumlah: 1000, metode: 'Transfer' }, /rekening/);
call(K, 'hutangBayar', { transaksi_id: dp.transaksi.id, jumlah: 5500, metode: 'Transfer', rekening: set.rekening[0] });
const dHari = call(A, 'dashboard', {}).hari;
ok(dHari.transfer === 25000 + 6000 + 5500 && dHari.tunai === dHari.kas_masuk - dHari.transfer, 'dashboard memisah kas tunai & transfer');
const sisaDp = call(A, 'transaksiDetail', { id: dp.transaksi.id });
ok(sisaDp.transaksi.status === 'LUNAS' && sisaDp.pembayaran.length === 3, 'nota DP lunas via transfer');

// ---- pengantaran ----
const gl2 = call(A, 'barangList', {}).find(b => b.id === gula.id);
fail(K, 'transaksiSimpan', { jenis: 'JUAL', items: [{ barang_id: gula.id, satuan_id: gl2.satuan[0].id, qty: 1 }], bayar_tunai: 66500,
  kirim: { nama: 'Bu Tini', alamat: '' } }, /Alamat/);
const kr = call(K, 'transaksiSimpan', { jenis: 'JUAL', items: [{ barang_id: gula.id, satuan_id: gl2.satuan[0].id, qty: 1 }], bayar_tunai: 66500,
  kirim: { nama: 'Bu Tini', hp: '081311112222', alamat: 'Jl. Melati No. 5, RT 02', ongkir: 50000, catatan: 'Lantai 2' } });
ok(kr.transaksi.total === 66500 && kr.transaksi.ongkir === 50000 && kr.transaksi.status === 'LUNAS', 'ongkir ditambahkan ke total (16.500 + 50.000)');
ok(kr.pengiriman && kr.pengiriman.status === 'MENUNGGU' && /Gula/.test(kr.pengiriman.barang), 'pengiriman dibuat dengan status MENUNGGU + ringkasan barang');
let kl = call(K, 'pengirimanList', {});
ok(kl.length === 1 && kl[0].sisa === 0 && kl[0].total === 66500, 'daftar pengiriman + info tagihan');
fail(K, 'pengirimanUpdate', { id: kr.pengiriman.id, aksi: 'gagal', catatan: 'x' }, /perjalanan/);
call(K, 'pengirimanUpdate', { id: kr.pengiriman.id, aksi: 'berangkat', sopir: 'Mas Joko' });
call(K, 'pengirimanUpdate', { id: kr.pengiriman.id, aksi: 'gagal', catatan: 'Rumah kosong' });
kl = call(K, 'pengirimanList', {});
ok(kl[0].status === 'MENUNGGU' && /Rumah kosong/.test(kl[0].catatan) && kl[0].sopir === 'Mas Joko', 'gagal antar → kembali MENUNGGU, alasan dicatat');
call(K, 'pengirimanUpdate', { id: kr.pengiriman.id, aksi: 'ubah', jadwal: '2099-12-31', alamat: 'Jl. Melati No. 5A' });
fail(K, 'pengirimanUpdate', { id: kr.pengiriman.id, aksi: 'batal' }, /admin/);
const dk = call(K, 'transaksiDetail', { id: kr.transaksi.id });
ok(dk.pengiriman && dk.pengiriman.alamat === 'Jl. Melati No. 5A' && dk.pengiriman.jadwal === '2099-12-31', 'detail transaksi memuat data pengiriman');
ok(call(A, 'dashboard', {}).pengiriman.menunggu === 1, 'dashboard menghitung pengiriman menunggu');
const kr2 = call(A, 'transaksiSimpan', { jenis: 'JUAL', items: [{ barang_id: gula.id, satuan_id: gl2.satuan[0].id, qty: 1 }], bayar_tunai: 16500,
  kirim: { nama: 'Salah input', alamat: 'x', ongkir: 0 } });
call(A, 'transaksiBatal', { id: kr2.transaksi.id, alasan: 'salah' });
ok(call(A, 'pengirimanList', {}).find(k => k.transaksi_id === kr2.transaksi.id).status === 'BATAL', 'batal transaksi ikut membatalkan pengiriman');

// ---- dashboard ----
const dbA = call(A, 'dashboard', {});
ok(dbA.hari.jumlah === 7 && dbA.hari.laba !== undefined, 'dashboard admin (7 nota jual tidak batal)');
ok(dbA.hari.kas_masuk === 155000 + 30400 + 122000 + 33000 + 16500 + 66500, 'kas masuk hari ini = tunai + DP + cicilan, tanpa nota batal');
const dbK = call(K, 'dashboard', {});
ok(dbK.hari.laba === undefined && dbK.hutang === undefined, 'dashboard kasir tanpa laba & hutang supplier');

// ---- tutup bulan ----
const list1 = call(A, 'transaksiList', {});
const jumlahBulanIni = list1.transaksi.length;
ok(jumlahBulanIni === 10, 'riwayat bulan ini 10 transaksi (termasuk batal & beli), dapat ' + jumlahBulanIni);
const per1 = list1.periode;
// lompat ke bulan depan tanggal 1 jam 01.00
const nextMonth = new Date(d10.getFullYear(), d10.getMonth() + 1, 1, 1, 0, 0);
g.setOffsetMs(nextMonth.getTime() - Date.now());
const dbNext = call(A, 'dashboard', {});
ok(dbNext.belum_tutup.length === 1 && dbNext.belum_tutup[0] === per1, 'peringatan bulan lalu belum ditutup');
g.run('tutupBulanOtomatis');
const arsipList = call(A, 'arsipList', {});
ok(arsipList.length === 1 && arsipList[0].periode === per1, 'file arsip bulanan dibuat');
const tMain = readMain('Transaksi');
ok(tMain.length === 3 && tMain.filter(t => t.status === 'HUTANG').length === 2 && tMain.some(t => t.id === kr.transaksi.id),
  'nota HUTANG + nota yang belum selesai diantar tetap di file utama');
ok(readMain('Pengiriman').length === 1, 'pengiriman batal ikut diarsip, yang aktif tetap');
ok(readMain('Stok_Log').length === 0, 'Stok_Log bulan lalu ikut diarsip');
ok(readMain('Transaksi_Detail').length === 3, 'detail nota yang belum selesai tetap di file utama');
const arsipBook = g.ctx.SpreadsheetApp.openById(g.props.MAIN_ID === undefined ? '' : findArsipId(per1));
ok(arsipBook.getSheetByName('Transaksi').getLastRow() - 1 === 7, 'arsip berisi 7 transaksi lunas/batal');
g.run('tutupBulanOtomatis'); // dijalankan ulang tidak menggandakan
ok(arsipBook.getSheetByName('Transaksi').getLastRow() - 1 === 7, 'tutup bulan idempoten');
ok(call(A, 'dashboard', {}).belum_tutup.length === 0, 'tidak ada peringatan setelah ditutup');

// ---- riwayat gabungan arsip + utama ----
const lPrev = call(A, 'transaksiList', { periode: per1 });
ok(lPrev.transaksi.length === 10 && lPrev.arsip, 'riwayat bulan lalu = arsip (7) + nota di file utama (3)');
const lPrev2 = call(A, 'transaksiList', { periode: per1 });
ok(lPrev2.transaksi.length === 10, 'dari cache tetap 10');
fail(K, 'transaksiList', { periode: per1 }, /Kasir hanya/);
const dArsip = call(A, 'transaksiDetail', { id: t1.transaksi.id });
ok(dArsip.arsip && dArsip.detail.length === 2, 'detail transaksi dibaca dari file arsip');
fail(A, 'transaksiBatal', { id: h2.transaksi.id, alasan: 'x' }, /bulan berjalan/);

// ---- lunasi hutang lama di bulan baru, lalu tutup bulan berikutnya ----
call(K, 'hutangBayar', { transaksi_id: h2.transaksi.id, jumlah: 5000 });
call(A, 'hutangBayar', { transaksi_id: b1.transaksi.id, jumlah: 108000 });
const t4 = call(K, 'transaksiSimpan', { jenis: 'JUAL', items: [{ barang_id: mie.id, satuan_id: pcs.id, qty: 1 }], dibayar: 3500 });
// laporan: bulan lalu dari rekap, bulan ini live
const thn = nextMonth.getFullYear() + '';
const lap = call(A, 'laporanTahunan', { tahun: thn });
const cur = lap.bulan.find(b => b.live);
ok(cur && cur.omzet === 3500 && cur.kas_masuk === 3500 + 5000 && cur.kas_keluar === 108000, 'rekap live bulan ini: omzet, kas masuk (incl. cicilan), kas keluar');
if (per1.slice(0, 4) === thn) {
  const prev = lap.bulan.find(b => b.periode === per1);
  ok(prev && !prev.live && prev.omzet === 155000 + 30400 + 120000 + 7000 + 33000 + 16500 + 66500, 'rekap bulan lalu tersimpan (batal tidak dihitung)');
  ok(prev.ongkir === 50000, 'rekap ongkir (nota batal tidak dihitung)');
  ok(prev.kas_masuk === 155000 + 30400 + 50000 + 20000 + 52000 + 33000 + 16500 + 66500, 'kas masuk bulan lalu: tunai + DP + cicilan, tanpa nota batal');
  ok(prev.masuk_transfer === 36500 && prev.masuk_tunai === prev.kas_masuk - 36500, 'rekap memisah tunai & transfer');
}
const top = lap.barang[0];
ok(top && top.nama_barang === 'Indomie Goreng', 'barang terlaris');

const m2 = new Date(nextMonth.getFullYear(), nextMonth.getMonth() + 1, 1, 1, 0, 0);
g.setOffsetMs(m2.getTime() - Date.now());
g.run('tutupBulanOtomatis');
ok(readMain('Transaksi').length === 1, 'nota yang belum diantar masih menunggu');
call(K, 'pengirimanUpdate', { id: kr.pengiriman.id, aksi: 'selesai', penerima: 'Bu Tini' });
g.run('tutupBulanOtomatis');
ok(readMain('Transaksi').length === 0 && readMain('Pengiriman').length === 0, 'setelah lunas & diterima, nota lama ikut diarsip');
const dkA = call(A, 'transaksiDetail', { id: kr.transaksi.id });
ok(dkA.arsip && dkA.pengiriman.status === 'SELESAI' && dkA.pengiriman.penerima === 'Bu Tini', 'data pengiriman ikut pindah ke arsip');
const arsip2 = call(A, 'arsipList', {});
ok(arsip2.length === 2, 'arsip bulan kedua dibuat');
const arsipBook1 = g.ctx.SpreadsheetApp.openById(findArsipId(per1));
ok(arsipBook1.getSheetByName('Transaksi').getLastRow() - 1 === 10, 'nota hutang lama masuk ke arsip bulan asalnya');
const dH2 = call(A, 'transaksiDetail', { id: h2.transaksi.id });
ok(dH2.arsip && dH2.pembayaran.length === 2, 'riwayat pembayaran ikut pindah bersama notanya');
const lap2 = call(A, 'laporanTahunan', { tahun: thn });
ok(lap2.bulan.every(b => !b.live), 'semua bulan sudah dari rekap');

// ---- keranjang pending ----
const glP = call(A, 'barangList', {}).find(b => b.id === gula.id);
const cartP = { items: [{ barang_id: gula.id, satuan_id: glP.satuan[0].id, qty: 2, harga: null }], diskon_tipe: 'Rp', diskon_nilai: 0 };
fail(K, 'pendingSimpan', { label: 'x', cart: { items: [] } }, /kosong/);
const pK = call(K, 'pendingSimpan', { label: 'Bu Sari - balik sore', pelanggan_nama: 'Bu Sari', total: 33000, cart: cartP });
const pA = call(A, 'pendingSimpan', { label: 'Pak Budi', total: 16500, cart: cartP });
let pl = call(K, 'pendingList', {});
ok(pl.length === 2 && pl.find(x => x.id === pK.id).milik && !pl.find(x => x.id === pA.id).milik, 'daftar pending terlihat semua user + penanda milik sendiri');
ok(pl.find(x => x.id === pK.id).cart.items[0].qty === 2, 'isi keranjang tersimpan utuh');
call(K, 'pendingSimpan', { id: pK.id, label: 'Bu Sari (ubah)', total: 49500, cart: Object.assign({}, cartP, { items: [Object.assign({}, cartP.items[0], { qty: 3 })] }) });
pl = call(K, 'pendingList', {});
ok(pl.length === 2 && pl.find(x => x.id === pK.id).label === 'Bu Sari (ubah)', 'menahan ulang memperbarui pending yang sama (tidak dobel)');
const stokSebelum = call(A, 'barangList', {}).find(b => b.id === gula.id).stok;
ok(stokSebelum === glP.stok, 'pending tidak mengurangi stok');
fail(K, 'pendingHapus', { id: pA.id }, /miliknya sendiri/);
call(K, 'transaksiSimpan', { jenis: 'JUAL', pending_id: pK.id, items: [{ barang_id: gula.id, satuan_id: glP.satuan[0].id, qty: 3 }], bayar_tunai: 49500 });
pl = call(K, 'pendingList', {});
ok(pl.length === 1 && pl[0].id === pA.id, 'pending terhapus otomatis setelah dibayar');
g.shiftDays(8);
ok(call(A, 'pendingList', {}).length === 0, 'pending lebih dari 7 hari dihapus otomatis');
const pB = call(A, 'pendingSimpan', { label: 'tes hapus', total: 1, cart: cartP });
call(A, 'pendingHapus', { id: pB.id });
ok(call(A, 'pendingList', {}).length === 0, 'admin bisa menghapus pending');

// ---- rapikan baris kosong ----
ok(mainBook.getSheetByName('Transaksi').getMaxRows() <= 101, 'sheet utama dirapikan (baris kosong dibuang)');

// ---- ganti password & nonaktif ----
call(K, 'gantiPassword', { password_lama: 'kasir123', password_baru: 'baru1234' });
fail('', 'login', { username: 'budi', password: 'kasir123' });
const users = call(A, 'userList', {});
const budi = users.find(u => u.username === 'budi');
call(A, 'userSimpan', { id: budi.id, username: 'budi', nama: 'Budi', role: 'kasir', aktif: false });
fail(K, 'dashboard', {}, /tidak aktif/);

// ---- reset data kecuali user ----
const jmlUser = readMain('Users').length;
const namaToko = call(A, 'me', {}).settings.nama_toko;
const fotoAda = Object.values(g.files).filter(f => /^img_/.test(f.id) && !f.trashed).length;
const arsipIds = g.ctx.readAll_('Arsip_Index', mainBook).map(r => r.file_id);
const r = g.run('resetDataKecualiUser');
ok(readMain('Users').length === jmlUser, 'akun pengguna tetap');
ok(call(A, 'me', {}).settings.nama_toko === namaToko, 'pengaturan tetap');
ok(['Barang', 'Barang_Satuan', 'Transaksi', 'Transaksi_Detail', 'Pembayaran', 'Pengiriman', 'Keranjang_Pending', 'Stok_Log',
  'Pelanggan', 'Supplier', 'Arsip_Index', 'Rekap_Bulanan', 'Rekap_Barang_Bulanan'].every(n => readMain(n).length === 0), 'semua data lain kosong');
ok(arsipIds.length === 2 && arsipIds.every(id => g.files[id].trashed) && r.arsip === 2, 'file arsip dibuang ke Sampah Drive');
ok(r.foto === fotoAda && Object.values(g.files).filter(f => /^img_/.test(f.id) && !f.trashed).length === 0, 'foto barang dibuang ke Sampah Drive');
ok(Object.values(g.files).some(f => /^Backup_SEBELUM_RESET_/.test(f.name)), 'backup dibuat sebelum reset');
ok(call(A, 'barangList', {}).length === 0 && call(A, 'transaksiList', {}).transaksi.length === 0, 'aplikasi tetap jalan dengan data kosong');
const bBaru = call(A, 'barangSimpan', { nama: 'Barang pertama', satuan: [{ satuan: 'unit', isi: 1, harga_jual: 1000 }] });
ok(bBaru.id === 'BRG-0001', 'nomor urut barang mulai dari BRG-0001 lagi');
call(A, 'userSimpan', { username: 'baru', nama: 'Baru', role: 'kasir', password: 'baru123' });
ok(call(A, 'userList', {}).find(u => u.username === 'baru').id === 'USR-' + String(jmlUser + 1).padStart(3, '0'), 'nomor urut pengguna tidak di-reset');
ok(call(A, 'laporanTahunan', {}).bulan.length === 0, 'laporan kosong');

console.log(`\n✅ ${passed} pemeriksaan lulus`);

function readMain(name) { return g.ctx.readAll_(name, mainBook); }
function findArsipId(per) { return g.ctx.readAll_('Arsip_Index', mainBook).find(r => r.periode === per).file_id; }
