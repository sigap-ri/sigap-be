import { randomBytes } from 'node:crypto';
import { type Database, openDatabase } from '../db/database';
import type { KategoriLaporan, UrgensiLaporan } from '../db/types';
import { WilayahService } from '../modules/wilayah/wilayah.service';
import { hashPassword } from '../security/passwords';

/** Satu kejadian contoh; tiap teks = satu laporan dari warga berbeda di titik yang sama. */
type Kejadian = [kategori: KategoriLaporan, urgensi: UrgensiLaporan, lat: number, lng: number, alamat: string, teks: string[]];

/** Jumlah warga yang mendukung tiap kejadian (pelapor + vote Benar): ambang marker di sigap-ai = 3. */
const PENDUKUNG = 3;

/** DATA CONTOH, bukan kejadian nyata. Awalan deskripsi ("Banjir: ") sama dengan yang ditulis aplikasi Android. */
const DATA: Record<string, { warga: string[]; kejadian: Kejadian[] }> = {
  'Jawa Tengah': {
    warga: ['Slamet Riyadi', 'Nur Khasanah', 'Ahmad Mustofa', 'Dwi Rahayu'],
    kejadian: [
      ['bencana', 'tinggi', -6.87357, 109.65748, 'Jeruksari, Tirto, Kab. Pekalongan', [
        'Banjir: rob masuk ke gang Desa Jeruksari sejak subuh, air setinggi betis dan motor tidak bisa lewat.',
        'Banjir: air rob di Jeruksari makin naik, sudah masuk ke beberapa rumah dekat musala.',
        'Banjir: rob di Jeruksari belum surut, air masih selutut dan warga mulai mengungsikan barang.',
      ]],
      ['bencana', 'darurat', -7.1082, 109.7316, 'Kayupuring, Petungkriyono, Kab. Pekalongan', [
        'Longsor: tebing di jalan Doro-Petungkriyono longsor, tanah dan batu menutup seluruh badan jalan.',
        'Longsor: jalan ke Petungkriyono tertutup longsoran tanah, mobil dan motor tidak bisa lewat sama sekali.',
      ]],
      ['infrastruktur', 'sedang', -6.97231, 109.6502, 'Kedungwuni Timur, Kab. Pekalongan', ['Jalan rusak/tertutup: lubang dalam di jalan raya dekat pasar Kedungwuni, tadi pagi ada motor yang oleng.']],
      ['kecelakaan', 'tinggi', -6.89141, 109.61745, 'Jl. Ahmad Yani, Wiradesa, Kab. Pekalongan', ['Kecelakaan: truk menabrak dua motor di jalur pantura Wiradesa, ada yang luka dan arah Pemalang macet.']],
      ['bencana', 'sedang', -7.0266, 109.5902, 'Jl. Sindoro, Kajen, Kab. Pekalongan', ['Pohon tumbang: pohon besar roboh dekat alun-alun Kajen, menutup satu lajur dan menimpa kabel.']],
    ],
  },
  'Jawa Barat': {
    warga: ['Asep Sunandar', 'Neng Lilis', 'Dadan Hermawan', 'Rina Marlina'],
    kejadian: [
      ['bencana', 'tinggi', -6.9866, 107.6246, 'Dayeuhkolot, Kab. Bandung', [
        'Banjir: luapan Citarum masuk ke jalan raya Dayeuhkolot, air sekitar 60 cm dan mobil kecil putar balik.',
        'Banjir: Dayeuhkolot tergenang luapan Citarum, air sudah masuk ke rumah warga di gang.',
      ]],
      ['bencana', 'darurat', -6.6958, 106.951, 'Cisarua, Kab. Bogor', ['Longsor: tebing di belakang rumah warga Cisarua longsor, satu dapur rusak dan penghuni sudah keluar.']],
      ['kecelakaan', 'tinggi', -6.24799, 106.995, 'Jl. KH Noer Ali, Bekasi Selatan', ['Kecelakaan: tabrakan beruntun tiga mobil di Kalimalang arah Jakarta, satu lajur tertutup.']],
      ['infrastruktur', 'sedang', -6.7116, 108.5467, 'Jl. Tuparev, Cirebon', ['Jalan rusak/tertutup: aspal di Jl. Tuparev ambles di lajur kiri, pengendara motor harus menghindar.']],
      ['bencana', 'sedang', -7.2167, 107.8848, 'Tarogong Kidul, Garut', ['Pohon tumbang: pohon roboh setelah hujan angin di Tarogong Kidul, jalan hanya bisa dilewati bergantian.']],
    ],
  },
  'Jawa Timur': {
    warga: ['Cak Arifin', 'Sulastri Ningsih', 'Bagus Wicaksono', 'Yuni Kartika'],
    kejadian: [
      ['bencana', 'tinggi', -7.5056, 112.7312, 'Tanggulangin, Sidoarjo', [
        'Banjir: permukiman di Tanggulangin tergenang setinggi lutut, sudah dua hari belum surut.',
        'Banjir: air di Tanggulangin masih selutut, anak sekolah diantar pakai perahu karet.',
      ]],
      ['bencana', 'sedang', -7.9672, 112.6242, 'Jl. Ijen, Kota Malang', ['Pohon tumbang: pohon besar di Jl. Ijen roboh kena angin, dua lajur ke arah utara tertutup.']],
      ['kecelakaan', 'tinggi', -8.1336, 114.3936, 'Ketapang, Banyuwangi', ['Kecelakaan: bus dan pikap tabrakan dekat Pelabuhan Ketapang, antrean kendaraan panjang.']],
      ['bencana', 'darurat', -7.7688, 112.1964, 'Pare, Kab. Kediri', ['Kebakaran: gudang kayu di Pare terbakar, api besar dan merembet ke bangunan sebelah.']],
      ['bencana', 'darurat', -8.21236, 113.89254, 'Garahan, Silo, Jember', ['Longsor: material longsor menutup separuh jalur Gumitir dekat Garahan, kendaraan jalan bergantian.']],
    ],
  },
  Aceh: {
    warga: ['Teuku Fadhil', 'Cut Meurah', 'Zulfikar Hasan', 'Nurul Aflah'],
    kejadian: [
      ['bencana', 'tinggi', 4.2839, 98.0608, 'Kota Kuala Simpang, Aceh Tamiang', [
        'Banjir: Sungai Tamiang meluap ke Kota Kuala Simpang, air di jalan utama sampai pinggang.',
        'Banjir: Kuala Simpang terendam luapan Sungai Tamiang, toko tutup dan listrik dimatikan.',
      ]],
      ['bencana', 'sedang', 5.5428, 95.3124, 'Jl. Teuku Umar, Banda Aceh', ['Pohon tumbang: pohon di Jl. Teuku Umar tumbang, satu lajur tertutup dan lalu lintas pelan.']],
      ['bencana', 'darurat', 4.623, 96.8489, 'Takengon, Aceh Tengah', ['Longsor: tanah longsor di jalan masuk Takengon arah Bireuen, kendaraan tertahan dua arah.']],
      ['kecelakaan', 'tinggi', 4.1437, 96.1274, 'Meulaboh, Aceh Barat', ['Kecelakaan: mobil pikap terbalik di Meulaboh, pengemudi luka dan sudah dibawa warga ke puskesmas.']],
      ['infrastruktur', 'sedang', 5.179, 97.1481, 'Lhokseumawe', ['Listrik padam: listrik mati di beberapa kampung di Lhokseumawe sejak sore, gardu sempat berbunyi keras.']],
    ],
  },
  'Sumatera Utara': {
    warga: ['Hotman Siregar', 'Rosmaida Sinaga', 'Irfan Lubis', 'Sri Wahyuni'],
    kejadian: [
      ['bencana', 'tinggi', 3.55544, 98.66125, 'Padang Bulan, Medan', [
        'Banjir: Padang Bulan tergenang setelah hujan deras, air sampai setengah ban mobil.',
        'Banjir: genangan di Padang Bulan makin tinggi, banyak motor mogok dekat simpang kampus.',
      ]],
      ['bencana', 'darurat', 3.2676, 98.5468, 'Sibolangit, Deli Serdang', ['Longsor: jalan Medan-Berastagi tertutup longsor di Sibolangit, kendaraan berhenti total.']],
      ['kecelakaan', 'tinggi', 3.6064, 98.49, 'Kota Binjai', ['Kecelakaan: truk dan motor tabrakan di Binjai, satu orang luka dan jalan ke Medan tersendat.']],
      ['bencana', 'darurat', 2.9817, 99.0804, 'Siantar Martoba, Pematangsiantar', ['Kebakaran: tiga rumah di Siantar Martoba terbakar, pemadam sudah di lokasi tapi api belum padam.']],
      ['infrastruktur', 'sedang', 1.737, 98.7846, 'Kota Sibolga', ['Jalan rusak/tertutup: badan jalan di Sibolga ambles sekitar dua meter, mobil hanya lewat satu sisi.']],
    ],
  },
  'Sumatera Barat': {
    warga: ['Rahmat Chaniago', 'Yulia Piliang', 'Hendra Koto', 'Fitri Tanjung'],
    kejadian: [
      ['bencana', 'tinggi', -0.9098, 100.3549, 'Jl. Khatib Sulaiman, Padang', [
        'Banjir: Jl. Khatib Sulaiman tergenang sekitar 50 cm, mobil kecil tidak berani lewat.',
        'Banjir: genangan di Khatib Sulaiman belum surut, air masuk ke halaman kantor dan toko.',
      ]],
      ['bencana', 'darurat', -0.4835, 100.3387, 'Lembah Anai, Tanah Datar', ['Longsor: tebing Lembah Anai longsor, jalan Padang-Bukittinggi tertutup batu besar.']],
      ['bencana', 'sedang', -0.3052, 100.3695, 'Kota Bukittinggi', ['Pohon tumbang: pohon tua roboh di Bukittinggi, menimpa satu mobil parkir dan menutup jalan.']],
      ['kecelakaan', 'tinggi', -0.2243, 100.6319, 'Kota Payakumbuh', ['Kecelakaan: dua mobil tabrakan di Payakumbuh, arus ke arah Lima Puluh Kota tersendat.']],
      ['infrastruktur', 'sedang', -0.6264, 100.1178, 'Kota Pariaman', ['Jalan rusak/tertutup: jalan pinggir pantai Pariaman tergerus ombak, separuh aspal sudah hilang.']],
    ],
  },
  Riau: {
    warga: ['Syahrial Anwar', 'Desi Ratnasari', 'Khairul Anam', 'Melati Putri'],
    kejadian: [
      ['bencana', 'tinggi', 0.4641, 101.4057, 'Jl. HR Soebrantas, Pekanbaru', [
        'Banjir: Jl. HR Soebrantas di Panam tergenang, air setinggi lutut dan macet panjang.',
        'Banjir: genangan di HR Soebrantas Panam masih selutut, banyak motor mogok di depan ruko.',
      ]],
      ['bencana', 'tinggi', 1.6753, 101.4394, 'Dumai Kota, Dumai', ['Banjir: air pasang masuk ke jalan di Dumai Kota, beberapa gang tidak bisa dilewati motor.']],
      ['kecelakaan', 'tinggi', 0.3854, 101.8581, 'Pangkalan Kerinci, Pelalawan', ['Kecelakaan: truk sawit terguling di Lintas Timur Pangkalan Kerinci, muatan tumpah ke jalan.']],
      ['bencana', 'darurat', 1.46853, 102.11116, 'Kota Bengkalis', ['Kebakaran: lahan kosong di pinggir Kota Bengkalis terbakar, asap tebal mengarah ke rumah warga.']],
      ['infrastruktur', 'sedang', 0.4334, 101.0082, 'Bangkinang, Kampar', ['Jalan rusak/tertutup: jalan di Bangkinang berlubang besar, tadi malam ada mobil pecah ban.']],
    ],
  },
  'Kepulauan Riau': {
    warga: ['Ridwan Syah', 'Aisyah Rahmi', 'Jefri Manurung', 'Novita Sari'],
    kejadian: [
      ['bencana', 'tinggi', 1.0655, 103.987, 'Batu Aji, Batam', [
        'Banjir: jalan depan perumahan Batu Aji terendam sekitar 40 cm, drainase meluap.',
        'Banjir: Batu Aji tergenang karena drainase meluap, air masuk ke teras rumah.',
      ]],
      ['kecelakaan', 'tinggi', 1.1303, 104.0049, 'Nagoya, Batam', ['Kecelakaan: mobil menabrak pembatas jalan di Nagoya, satu lajur ditutup sementara.']],
      ['bencana', 'sedang', 0.9237, 104.4461, 'Kota Tanjungpinang', ['Pohon tumbang: pohon besar tumbang di Tanjungpinang, kabel telepon ikut putus.']],
      ['bencana', 'sedang', 1.0003, 103.4285, 'Tanjung Balai Karimun', ['Angin kencang: angin kencang merusak atap belasan rumah di dekat pelabuhan Tanjung Balai Karimun.']],
      ['infrastruktur', 'sedang', 0.8501, 104.603, 'Kijang, Bintan', ['Listrik padam: listrik di Kijang mati sejak siang, lampu lalu lintas juga ikut padam.']],
    ],
  },
  Jambi: {
    warga: ['Mukhlis Effendi', 'Ratna Dewi', 'Andika Saputra', 'Siti Rohani'],
    kejadian: [
      ['bencana', 'tinggi', -1.6067, 103.5828, 'Telanaipura, Kota Jambi', [
        'Banjir: Batanghari meluap ke permukiman Telanaipura, air sudah setinggi lutut orang dewasa.',
        'Banjir: luapan Batanghari di Telanaipura makin naik, warga pinggir sungai mulai mengungsi.',
      ]],
      ['bencana', 'darurat', -2.0707, 101.3961, 'Kota Sungai Penuh', ['Longsor: longsor menutup jalan dari Sungai Penuh ke arah Tapan, belum ada alat berat di lokasi.']],
      ['kecelakaan', 'tinggi', -1.5161, 102.1188, 'Muara Bungo, Bungo', ['Kecelakaan: bus antarkota dan truk tabrakan di Muara Bungo, beberapa penumpang luka.']],
      ['infrastruktur', 'sedang', -2.3312, 102.6248, 'Sarolangun', ['Jalan rusak/tertutup: jembatan kecil di Sarolangun miring, hanya motor yang boleh lewat.']],
      ['bencana', 'darurat', -0.8265, 103.4612, 'Kuala Tungkal, Tanjung Jabung Barat', ['Kebakaran: rumah panggung di Kuala Tungkal terbakar, angin laut membuat api cepat membesar.']],
    ],
  },
  Bengkulu: {
    warga: ['Edi Sucipto', 'Lina Marlina', 'Robby Firmansyah', 'Yeni Oktavia'],
    kejadian: [
      ['bencana', 'tinggi', -3.7797, 102.2738, 'Rawa Makmur, Kota Bengkulu', [
        'Banjir: Rawa Makmur terendam luapan sungai, air di jalan kompleks setinggi paha.',
        'Banjir: air di Rawa Makmur belum turun, beberapa keluarga pindah ke masjid.',
      ]],
      ['bencana', 'darurat', -3.6479, 102.6661, 'Kepahiang', ['Longsor: tebing di Liku Sembilan arah Kepahiang longsor, jalan hanya bisa satu arah.']],
      ['kecelakaan', 'tinggi', -3.4676, 102.5305, 'Jl. Suprapto, Curup, Rejang Lebong', ['Kecelakaan: dua motor adu depan di Jl. Suprapto Curup, korban sudah ditolong warga.']],
      ['infrastruktur', 'sedang', -4.4633, 102.9151, 'Manna, Bengkulu Selatan', ['Jalan rusak/tertutup: aspal di Manna terkelupas dan berlubang, licin sekali waktu hujan.']],
      ['bencana', 'sedang', -3.4367, 102.2018, 'Arga Makmur, Bengkulu Utara', ['Pohon tumbang: pohon karet roboh melintang di jalan Arga Makmur, mobil belum bisa lewat.']],
    ],
  },
  'Sumatera Selatan': {
    warga: ['Kemas Yusuf', 'Nyimas Aulia', 'Febri Ardiansyah', 'Marlina Susanti'],
    kejadian: [
      ['bencana', 'tinggi', -2.9757, 104.726, 'Jl. Demang Lebar Daun, Palembang', [
        'Banjir: Jl. Demang Lebar Daun tergenang setelah hujan, air setinggi lutut dan macet dua arah.',
        'Banjir: genangan di Demang Lebar Daun masih selutut, mobil sedan banyak yang mogok.',
      ]],
      ['kecelakaan', 'tinggi', -3.2917, 102.8702, 'Kota Lubuklinggau', ['Kecelakaan: truk batu bara menyerempet motor di Lubuklinggau, pengendara luka di kaki.']],
      ['bencana', 'darurat', -3.7854, 103.5392, 'Lahat', ['Longsor: tanah longsor di pinggir jalan Lahat-Pagar Alam, separuh jalan tertutup.']],
      ['infrastruktur', 'sedang', -3.4383, 104.231, 'Kota Prabumulih', ['Jalan rusak/tertutup: jalan di Prabumulih berlubang dalam dan tergenang, truk jalan sangat pelan.']],
      ['bencana', 'darurat', -3.39045, 104.82941, 'Kayu Agung, Ogan Komering Ilir', ['Kebakaran: lahan gambut dekat Kayu Agung terbakar, asap sampai ke jalan raya.']],
    ],
  },
  'Kepulauan Bangka Belitung': {
    warga: ['Hendri Gunawan', 'Dian Purnama', 'Fauzan Akbar', 'Meilani Chandra'],
    kejadian: [
      ['bencana', 'tinggi', -2.1113, 106.0774, 'Gerunggang, Pangkalpinang', [
        'Banjir: kolong di Gerunggang meluap ke jalan, air sekitar 50 cm dan motor putar balik.',
        'Banjir: Gerunggang masih terendam luapan kolong, air masuk ke rumah paling bawah.',
      ]],
      ['bencana', 'sedang', -1.8477, 106.1192, 'Sungailiat, Bangka', ['Pohon tumbang: pohon besar tumbang di Sungailiat, menutup jalan ke arah pantai.']],
      ['bencana', 'sedang', -2.0672, 105.1651, 'Muntok, Bangka Barat', ['Angin kencang: atap beberapa rumah di Muntok terbang kena angin kencang, belum ada laporan korban.']],
      ['kecelakaan', 'tinggi', -2.7423, 107.6545, 'Tanjung Pandan, Belitung', ['Kecelakaan: mobil travel dan motor tabrakan di Tanjung Pandan, jalan ke bandara tersendat.']],
      ['infrastruktur', 'sedang', -3.0107, 106.4549, 'Toboali, Bangka Selatan', ['Jalan rusak/tertutup: gorong-gorong di Toboali jebol, jalan berlubang lebar di tengah.']],
    ],
  },
  Lampung: {
    warga: ['Wayan Sudarma', 'Eka Prasetyawati', 'Rudi Hartawan', 'Intan Permata'],
    kejadian: [
      ['bencana', 'tinggi', -5.3628, 105.2297, 'Rajabasa, Bandar Lampung', [
        'Banjir: Rajabasa tergenang setinggi lutut, air masuk ke kos mahasiswa dekat terminal.',
        'Banjir: Rajabasa masih tergenang selutut, jalan dekat terminal tidak bisa dilewati motor.',
      ]],
      ['bencana', 'darurat', -5.0367, 104.0824, 'Liwa, Lampung Barat', ['Longsor: jalan Liwa-Krui longsor di tikungan, badan jalan tinggal satu lajur.']],
      ['kecelakaan', 'tinggi', -5.7366, 105.594, 'Kalianda, Lampung Selatan', ['Kecelakaan: truk dan minibus tabrakan di Jalinsum Kalianda, arah Bakauheni macet panjang.']],
      ['bencana', 'sedang', -5.1147, 105.3082, 'Kota Metro', ['Pohon tumbang: pohon pelindung di Kota Metro roboh, menimpa pagar sekolah dan menutup trotoar.']],
      ['infrastruktur', 'sedang', -4.8218, 104.8813, 'Kotabumi, Lampung Utara', ['Jalan rusak/tertutup: jalan dekat stasiun Kotabumi rusak parah, lubangnya tidak kelihatan kalau malam.']],
    ],
  },
};

/** Akun contoh tidak bisa dipakai masuk: password-nya acak dan tidak disimpan. */
async function akunContoh(db: Database, nama: string): Promise<string> {
  const email = `${nama.toLowerCase().replaceAll(' ', '.')}@seed.example.com`;
  const ada = await db.selectFrom('users').select('id').where('email', '=', email).executeTakeFirst();
  if (ada) return ada.id;
  const password_hash = await hashPassword(randomBytes(24).toString('base64url'));
  return (await db.insertInto('users').values({ nama, email, password_hash, created_at: new Date() }).returning('id').executeTakeFirstOrThrow()).id;
}

async function isiWilayah(db: Database, wilayahId: number, { warga, kejadian }: (typeof DATA)[string]): Promise<number> {
  const id: string[] = [];
  for (const nama of warga) id.push(await akunContoh(db, nama));
  const orang = (i: number) => id[i % id.length] ?? '';
  await db.insertInto('user_wilayah_pantauan').values({ user_id: orang(0), wilayah_id: wilayahId }).onConflict((oc) => oc.doNothing()).execute();
  let laporan = 0;
  for (const [i, [kategori, urgensi, lat, lng, alamat, teks]] of kejadian.entries()) {
    for (const [j, deskripsi] of teks.entries()) {
      const pendukung = j === 0 ? Array.from({ length: Math.max(0, PENDUKUNG - teks.length) }, (_, v) => orang(i + teks.length + v)) : [];
      const { id: report_id } = await db
        .insertInto('reports')
        .values({
          user_id: orang(i + j),
          wilayah_id: wilayahId,
          kategori,
          urgensi,
          deskripsi,
          alamat,
          lat: lat + j * 0.0004, // ~45 m antar pelapor
          lng,
          accuracy_m: 12,
          benar_count: pendukung.length,
          created_at: new Date(Date.now() - (90 - i * 15 - j * 5) * 60_000),
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      if (pendukung.length) await db.insertInto('report_votes').values(pendukung.map((user_id) => ({ report_id, user_id, value: 1 as const, updated_at: new Date() }))).execute();
      laporan += 1;
    }
  }
  return laporan;
}

/**
 * `npm run seed:contoh -- "Jawa Tengah" Lampung` — isi laporan CONTOH (5 kejadian per wilayah) ke `DATABASE_URL`, untuk
 * demo dan mengetes siklus AI. Yang dibuat hanya laporan; kejadiannya dibentuk siklus AI. Kejadian kedaluwarsa setelah
 * 3 hari, jalankan lagi untuk mengisi ulang. Semua akun berakhiran `@seed.example.com`: hapus sebelum dipakai warga.
 */
async function main(): Promise<void> {
  const url = process.env.DATABASE_URL;
  const pilihan = process.argv.slice(2);
  if (!url || pilihan.length === 0 || pilihan.some((n) => !DATA[n])) throw new Error(`Pakai: npm run seed:contoh -- <wilayah...> (DATABASE_URL di .env). Pilihan: ${Object.keys(DATA).join(', ')}`);
  const handle = await openDatabase(url, 1);
  try {
    await handle.db.transaction().execute(async (tx) => {
      const wilayah = new WilayahService(tx);
      for (const nama of pilihan) {
        const data = DATA[nama];
        if (!data) continue;
        const ids = new Set<number>();
        for (const [, , lat, lng, alamat] of data.kejadian) {
          const w = await wilayah.resolve(lat, lng);
          if (w.nama !== nama) throw new Error(`${alamat} masuk ${w.nama}, bukan ${nama}`);
          ids.add(w.wilayah_id);
        }
        const [wilayahId = 0] = ids;
        console.log(`${nama}: ${await isiWilayah(tx, wilayahId, data)} laporan untuk ${data.kejadian.length} kejadian`);
      }
    });
  } finally {
    await handle.close();
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
