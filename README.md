# CBT / E-UJIAN SDN TANJUNGREJO 2
### Sistem Ujian Berbasis Komputer (Computer Based Test)

Aplikasi Ujian Berbasis Komputer (CBT / E-Ujian) modern, responsif, dan aman yang dibangun khusus untuk **SDN Tanjungrejo 2, Kota Malang, Jawa Timur**. Sistem ini mengintegrasikan frontend React + TypeScript, backend API tepercaya, dan basis data Cloud Firestore.

---

## 1. Identitas Sistem & Kredensial Masuk

- **Nama Sekolah**: SDN Tanjungrejo 2
- **NPSN**: 20533816
- **Alamat**: Jl. Mergan Lori No. 2, Tanjungrejo, Kec. Sukun, Kota Malang, Jawa Timur 65147
- **Role Pengguna**:
  1. **ADMIN / GURU**: Mengelola bank soal, rombel kelas, siswa, jadwal ujian, koreksi uraian, dan laporan nilai.
  2. **SISWA**: Mengikuti ujian menggunakan Nomor Induk Siswa (NIS) dan Token Ujian.

### Metode Autentikasi Admin
Aplikasi menyediakan dua jalur login resmi:
1. **Masuk dengan Akun Google (Resmi Firebase Authentication)**:
   - Menggunakan akun Google terdaftar: `kunheryppg2023@gmail.com` atau domain `@sdntanjungrejo2.sch.id`.
   - Terintegrasi langsung dengan Firebase Auth (`auth.currentUser`) dan terverifikasi di Firestore Security Rules `isAdmin()`.
2. **Masuk dengan Username & Password Bawaan**:
   - **Username**: `admin`
   - **Password Bawaan**: `12345678`
   - Diverifikasi melalui backend server tepercaya (`/api/auth/admin-login`) dengan hashing sha256 + salt.

> ⚠️ **PERINGATAN KEAMANAN**:
> Password bawaan `12345678` wajib segera diganti melalui menu **Pengaturan > Keamanan & Ubah Password Admin** sebelum aplikasi digunakan untuk kegiatan ujian resmi sekolah!

---

## 2. Solusi & Perbaikan Masalah Permission ("Missing or insufficient permissions")

### Penyebab Sebenarnya (Root Cause):
1. **Tidak Adanya Sesi Firebase Auth pada Login Username Manual**:
   - Sebelumnya, form login admin hanya memverifikasi username/password ke backend server tanpa mengautentikasi client ke Firebase Authentication (`auth.currentUser` tetap bernilai `null`).
   - Akibatnya, saat dashboard admin dibuka, komponen frontend mencoba melakukan `onSnapshot` langsung ke koleksi yang diproteksi aturan `isAdmin()` (seperti `questions` dan `auditLogs`).
   - Karena `request.auth == null` di sisi browser, Cloud Firestore Security Rules secara tepat menolak pembacaan dengan error *"Missing or insufficient permissions"*.
2. **Provider Email/Password Belum Aktif di Firebase Console**:
   - Proyek Firebase secara default hanya mengaktifkan Google Sign-In. Permintaan login password via Identity Toolkit ditolak dengan kode `PASSWORD_LOGIN_DISABLED`.
3. **Pemeriksaan Role Berpotensi Melingkar**:
   - Aturan `users/{userId}` sebelumnya membutuhkan `isAdmin()`, sementara pemeriksaan `isAdmin()` membaca dokumen pengguna itu sendiri.

### Solusi yang Diterapkan:
1. **Dukungan Penuh Google Sign-In Resmi**:
   - Menambahkan tombol *"Masuk dengan Akun Google (Resmi)"* menggunakan `signInWithPopup(auth, googleAuthProvider)`.
   - Mengaitkan akun `kunheryppg2023@gmail.com` secara otomatis dengan koleksi `/admins/{uid}` dan `/users/{uid}`.
2. **Perbaikan Firestore Security Rules Tanpa Melingkar**:
   - Memperbarui `firestore.rules` agar pengguna terautentikasi dapat membaca dan membuat profil dirinya sendiri (`request.auth.uid == userId`) tanpa bergantung pada fungsi `isAdmin()`.
   - Menambahkan verifikasi role berlapis: email Google pemilik, pengecekan `admins/{uid}`, dan `users/{uid}.data.role == 'ADMIN'`.
3. **Penyedia API Server Tepercaya (Fallback Graceful)**:
   - Jika admin masuk melalui metode username/password `admin`/`12345678`, komponen dashboard dan bank soal secara otomatis mengambil data terproteksi melalui endpoint server `/api/admin/questions` dan `/api/admin/audit-logs` tanpa memicu penolakan izin Firestore.
4. **Pencegahan Crash Aplikasi**:
   - Mengubah penanganan error `onSnapshot` agar mencatat log diagnosis yang aman tanpa melempar pengecualian (*unhandled exception*) yang merusak tampilan React.

---

## 3. Langkah Mengaktifkan Login Email/Password di Firebase Console (Opsional)

Jika sekolah ingin menggunakan login email/password bawaan Firebase:
1. Buka [Firebase Console](https://console.firebase.google.com/).
2. Pilih proyek Anda: **coherent-blend-mzbz0**.
3. Di menu sebelah kiri, buka **Build > Authentication > Sign-in method**.
4. Klik **Add new provider**, pilih **Email/Password**.
5. Aktifkan toggle **Email/Password (Allow users to sign in using their email address and password)**, lalu klik **Save**.

---

## 4. Fitur Utama Aplikasi

- **Siswa (Peserta SD)**: Login NIS & Token, tata tertib, ukuran huruf dinamis (A/A+/A++), timer hitung mundur server-synchronized, palet navigasi warna, autosave debounce, auto-submit saat 00:00, dan cetak skor.
- **Admin**: Dashboard statistik real-time, manajemen rombel (tingkat 1-6), mata pelajaran, bank soal (PG, B/S, Uraian), penjadwalan ujian & generator token sesi, koreksi manual soal uraian, laporan cetak resmi kop surat, dan ekspor CSV anti *formula injection*.
