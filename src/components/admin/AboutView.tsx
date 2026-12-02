import React from 'react';
import {
  Info,
  Monitor,
  GraduationCap,
  FolderKanban,
  BookOpen,
  Laptop,
  ShieldCheck,
  Clock,
  Save,
  Activity,
  BarChart3,
  UserCheck,
  Calendar,
  Building2,
  Sparkles,
  CheckCircle2
} from 'lucide-react';

export const AboutView: React.FC = () => {
  const coreFeatures = [
    {
      title: 'Manajemen bank soal',
      description: 'Pengelolaan butir soal pilihan ganda, PGK, benar/salah, isian singkat, dan uraian beserta bobot nilai.',
      icon: <FolderKanban className="w-5 h-5 text-blue-700" />
    },
    {
      title: 'Pengelolaan mata pelajaran dan daftar ujian',
      description: 'Penataan mata pelajaran, paket ujian, token sesi, serta jadwal pelaksanaan ujian.',
      icon: <BookOpen className="w-5 h-5 text-blue-700" />
    },
    {
      title: 'Pelaksanaan ujian berbasis komputer (CBT)',
      description: 'Antarmuka pengerjaan ujian digital yang tertib, responsif, dan nyaman bagi peserta didik.',
      icon: <Laptop className="w-5 h-5 text-blue-700" />
    },
    {
      title: 'Sistem login khusus siswa dan admin',
      description: 'Pemisahan akses aman antara portal peserta ujian (siswa) dan panel pengelola (admin/guru).',
      icon: <ShieldCheck className="w-5 h-5 text-blue-700" />
    },
    {
      title: 'Pengaturan waktu pengerjaan ujian',
      description: 'Kontrol durasi, batas waktu sesi, serta hitung mundur otomatis selama ujian berlangsung.',
      icon: <Clock className="w-5 h-5 text-blue-700" />
    },
    {
      title: 'Penyimpanan jawaban siswa',
      description: 'Pencatatan dan penyimpanan jawaban peserta secara otomatis untuk menjaga keamanan data pengerjaan.',
      icon: <Save className="w-5 h-5 text-blue-700" />
    },
    {
      title: 'Monitoring aktivitas siswa selama ujian',
      description: 'Pemantauan progres pengerjaan, status koneksi, dan aktivitas siswa secara langsung.',
      icon: <Activity className="w-5 h-5 text-blue-700" />
    },
    {
      title: 'Pengelolaan hasil dan nilai ujian',
      description: 'Penilaian objektif otomatis, koreksi uraian oleh guru, serta rekapitulasi laporan hasil belajar.',
      icon: <BarChart3 className="w-5 h-5 text-blue-700" />
    }
  ];

  return (
    <div className="space-y-6">
      {/* Hero Banner Card */}
      <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-blue-950 via-blue-900 to-blue-800 text-white shadow-lg border border-blue-800/60">
        <div
          className="absolute -right-12 -top-12 w-64 h-64 rounded-full bg-blue-500/20 blur-2xl pointer-events-none"
          aria-hidden="true"
        />
        <div
          className="absolute -left-10 -bottom-14 w-52 h-52 rounded-full bg-sky-400/15 blur-2xl pointer-events-none"
          aria-hidden="true"
        />

        <div className="relative p-6 sm:p-8 lg:p-10 flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
          <div className="space-y-3 max-w-3xl">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/10 border border-white/20 text-sky-100 text-xs font-semibold backdrop-blur-xs">
              <Info className="w-3.5 h-3.5 text-amber-300" />
              <span>Tentang Aplikasi</span>
            </div>

            <h2 className="text-2xl sm:text-3xl font-black tracking-tight text-white">
              CBT SDN TANJUNGREJO 2
            </h2>

            <p className="text-sm sm:text-base font-medium italic text-sky-200">
              Computer Based Test – Sistem Ujian Berbasis Komputer
            </p>
          </div>

          <div className="shrink-0 flex items-center gap-3 self-start md:self-center">
            <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl bg-white/10 border border-white/20 backdrop-blur-xs flex items-center justify-center shadow-inner">
              <Monitor className="w-9 h-9 sm:w-11 sm:h-11 text-amber-300" />
            </div>
            <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-blue-700/60 border border-blue-500/40 flex items-center justify-center">
              <GraduationCap className="w-7 h-7 sm:w-8 sm:h-8 text-white" />
            </div>
          </div>
        </div>
      </section>

      {/* Main Content Grid: Application Description + Developer Card */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Deskripsi Aplikasi */}
        <section className="lg:col-span-7 bg-white rounded-3xl border border-slate-200 shadow-xs p-6 sm:p-7 space-y-5">
          <div className="flex items-center gap-3 pb-4 border-b border-slate-100">
            <div className="w-10 h-10 rounded-2xl bg-blue-50 border border-blue-100 flex items-center justify-center text-blue-800 shrink-0">
              <Laptop className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-extrabold text-slate-900">Deskripsi Aplikasi</h3>
              <p className="text-xs text-slate-500">Tujuan dan peran sistem evaluasi digital sekolah</p>
            </div>
          </div>

          <div className="space-y-4 text-sm sm:text-[15px] text-slate-700 leading-relaxed">
            <p>
              <strong className="text-slate-900">CBT SDN Tanjungrejo 2</strong> merupakan aplikasi ujian berbasis komputer yang dikembangkan untuk mendukung pelaksanaan evaluasi dan penilaian hasil belajar siswa secara digital di lingkungan SDN Tanjungrejo 2.
            </p>
            <p>
              Aplikasi ini dirancang untuk membantu guru dalam mengelola soal ujian, menyusun daftar ujian, mengatur jadwal dan pelaksanaan ujian, serta memantau aktivitas siswa selama mengerjakan ujian.
            </p>
            <p>
              Melalui aplikasi ini, siswa dapat mengikuti ujian secara digital dengan lebih praktis, tertib, dan efisien menggunakan komputer maupun perangkat yang tersedia.
            </p>
          </div>
        </section>

        {/* Right: Dikembangkan Oleh (Developer Profile Card) */}
        <section className="lg:col-span-5 bg-gradient-to-b from-slate-50 to-white rounded-3xl border border-blue-200/80 shadow-xs overflow-hidden">
          <div className="bg-blue-900 px-6 py-4 flex items-center justify-between">
            <div className="flex items-center gap-2.5 text-white">
              <Sparkles className="w-4 h-4 text-amber-300" />
              <h3 className="text-sm font-extrabold uppercase tracking-wider">Dikembangkan Oleh</h3>
            </div>
            <span className="px-2.5 py-0.5 rounded-md bg-white/15 text-sky-100 text-[11px] font-bold">
              2026
            </span>
          </div>

          <div className="p-6 space-y-5">
            {/* Creator Highlight */}
            <div className="flex items-center gap-4">
              <div className="w-14 h-14 rounded-2xl overflow-hidden border border-blue-200/90 bg-slate-100 shadow-md shrink-0">
                <img
                  src="/assets/aistudio/image_12f2ce30.png"
                  alt="Mas Kun"
                  className="w-full h-full object-cover object-top"
                />
              </div>
              <div className="min-w-0">
                <span className="text-[11px] font-bold uppercase tracking-wider text-blue-700 block">
                  Nama Pembuat
                </span>
                <p className="text-xl font-black text-slate-900 truncate">Mas Kun</p>
              </div>
            </div>

            {/* Metadata Details */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2 gap-3">
              <div className="p-3.5 rounded-2xl bg-white border border-slate-200/90 flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-800 flex items-center justify-center shrink-0">
                  <Calendar className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                    Tahun Pengembangan
                  </span>
                  <span className="text-sm font-extrabold text-slate-900">2026</span>
                </div>
              </div>

              <div className="p-3.5 rounded-2xl bg-white border border-slate-200/90 flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-800 flex items-center justify-center shrink-0">
                  <Building2 className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                    Instansi
                  </span>
                  <span className="text-sm font-extrabold text-slate-900 truncate block">
                    SDN Tanjungrejo 2
                  </span>
                </div>
              </div>
            </div>

            {/* Developer Description */}
            <div className="p-4 rounded-2xl bg-blue-50/80 border border-blue-200/70 text-xs sm:text-[13px] text-blue-950 leading-relaxed flex items-start gap-2.5">
              <UserCheck className="w-4 h-4 text-blue-700 shrink-0 mt-0.5" />
              <div className="space-y-3 min-w-0 font-medium break-words">
                <p>
                  Dikembangkan dan dimiliki secara pribadi oleh Mas Kun. Seluruh hak penggunaan dan distribusi aplikasi berada di bawah kendali pemilik. Dilarang menjual atau menyewakan aplikasi ini tanpa persetujuan pemilik.
                </p>
                <p>
                  Aplikasi ini dikembangkan untuk mendukung pelaksanaan ujian berbasis komputer (Computer Based Test/CBT), mempermudah guru dalam menyelenggarakan dan mengelola evaluasi pembelajaran, membantu proses penilaian secara lebih praktis dan efisien, serta memberikan kemudahan bagi siswa dalam mengikuti ujian secara digital.
                </p>
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* FITUR UTAMA APLIKASI */}
      <section className="bg-white rounded-3xl border border-slate-200 shadow-xs p-6 sm:p-7 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-slate-100">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-blue-900 text-white flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-5 h-5 text-amber-300" />
            </div>
            <div>
              <h3 className="text-base font-extrabold text-slate-900 uppercase tracking-wide">
                FITUR UTAMA APLIKASI
              </h3>
              <p className="text-xs text-slate-500">
                Kapabilitas terintegrasi untuk mendukung evaluasi pembelajaran di SDN Tanjungrejo 2
              </p>
            </div>
          </div>
          <span className="self-start sm:self-auto px-3 py-1 rounded-lg bg-blue-50 text-blue-900 border border-blue-200/70 text-xs font-bold">
            8 Modul Utama
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {coreFeatures.map((feature, index) => (
            <div
              key={index}
              className="p-4 rounded-2xl border border-slate-200/90 bg-slate-50/60 hover:bg-blue-50/40 hover:border-blue-200 transition-colors space-y-2.5"
            >
              <div className="flex items-center justify-between">
                <div className="w-9 h-9 rounded-xl bg-white border border-blue-100 shadow-2xs flex items-center justify-center">
                  {feature.icon}
                </div>
                <span className="text-[11px] font-mono font-bold text-slate-400">
                  {String(index + 1).padStart(2, '0')}
                </span>
              </div>
              <h4 className="text-sm font-bold text-slate-900 leading-snug">
                {feature.title}.
              </h4>
              <p className="text-xs text-slate-600 leading-relaxed">
                {feature.description}
              </p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};
