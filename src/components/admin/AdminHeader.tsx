import React from 'react';
import { useAuth } from '../../context/AuthContext';
import { isPrimaryAdmin, toSafeText } from '../../lib/adminAuth';
import { Menu, Building } from 'lucide-react';
import { AdminMenuTab } from './AdminSidebar';

interface AdminHeaderProps {
  currentTab: AdminMenuTab;
  hasAccess?: boolean;
  onOpenMobileSidebar: () => void;
}

const tabTitles: Record<AdminMenuTab, { title: string; subtitle: string }> = {
  dashboard: { title: 'Dashboard Utama', subtitle: 'Ringkasan aktivitas, statistik, dan ujian berlangsung' },
  students: { title: 'Data Siswa', subtitle: 'Manajemen data peserta didik, NIS, dan status kelas' },
  classes: { title: 'Data Kelas', subtitle: 'Daftar rombel, jenjang tingkat 1-6, dan tahun ajaran' },
  subjects: { title: 'Mata Pelajaran', subtitle: 'Daftar mata pelajaran kurikulum SDN Tanjungrejo 2' },
  'question-bank': { title: 'Bank Soal', subtitle: 'Koleksi soal pilihan ganda, benar/salah, dan uraian' },
  exams: { title: 'Daftar Ujian', subtitle: 'Penjadwalan ujian, alokasi waktu, dan manajemen token sesi' },
  monitoring: { title: 'Memantau Siswa Ujian', subtitle: 'Pantauan langsung aktivitas pengerjaan ujian siswa secara real-time' },
  grading: { title: 'Hasil dan Nilai', subtitle: 'Rekapitulasi pengerjaan siswa & koreksi manual soal uraian' },
  reports: { title: 'Laporan Rekapitulasi', subtitle: 'Analisis ketuntasan, statistik KKM, ekspor CSV & cetak' },
  'secondary-admins': { title: 'Manajemen Admin Kedua', subtitle: 'Buat, kelola, nonaktifkan, atau hapus akun Admin Kedua dengan hak akses terbatas' },
  settings: { title: 'Pengaturan Sistem', subtitle: 'Identitas sekolah, ganti password admin, dan log audit' },
  about: { title: 'About (Tentang Aplikasi)', subtitle: 'Informasi aplikasi CBT SDN Tanjungrejo 2 dan pengembang sistem' }
};

export const AdminHeader: React.FC<AdminHeaderProps> = ({
  currentTab,
  hasAccess = true,
  onOpenMobileSidebar
}) => {
  const { adminUser } = useAuth();
  const primaryAdmin = isPrimaryAdmin(adminUser);
  const meta = !hasAccess
    ? { title: 'Akses Ditolak', subtitle: 'Halaman ini dibatasi khusus untuk Admin Utama' }
    : tabTitles[currentTab] || { title: 'Dashboard', subtitle: '' };

  return (
    <header className="bg-white border-b border-slate-200 sticky top-0 z-30 print:hidden">
      {/* Main Header Bar */}
      <div className="px-4 sm:px-6 py-4 flex items-center justify-between gap-4">
        {/* Left: Hamburger & Title */}
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onOpenMobileSidebar}
            className="p-2 rounded-xl text-slate-500 hover:text-slate-800 hover:bg-slate-100 lg:hidden cursor-pointer"
            aria-label="Buka Menu"
          >
            <Menu className="w-6 h-6" />
          </button>
          <div>
            <h1 className="text-lg sm:text-xl font-black text-slate-900 tracking-tight">{meta.title}</h1>
            <p className="text-xs text-slate-500 hidden sm:block">{meta.subtitle}</p>
          </div>
        </div>

        {/* Right Info: School badge */}
        <div className="flex items-center gap-3">
          <div className="hidden md:flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-100 text-slate-700 text-xs font-medium border border-slate-200">
            <Building className="w-3.5 h-3.5 text-blue-700" />
            <span>SDN Tanjungrejo 2 Kota Malang</span>
            <span className="text-slate-300">•</span>
            <span className="font-semibold text-blue-900">T.A. 2024/2025</span>
          </div>

          <span
            className={`hidden sm:inline-flex items-center px-2.5 py-1 rounded-lg text-[11px] font-bold border ${
              primaryAdmin
                ? 'bg-blue-50 text-blue-900 border-blue-200'
                : 'bg-amber-50 text-amber-900 border-amber-200'
            }`}
          >
            {primaryAdmin ? 'Admin Utama' : 'Admin Kedua'}
          </span>

          <div className="w-9 h-9 rounded-xl bg-blue-900 text-white font-bold flex items-center justify-center text-xs shadow-xs">
            {(toSafeText(adminUser?.displayName, 'A').trim() || 'A').charAt(0).toUpperCase()}
          </div>
        </div>
      </div>
    </header>
  );
};
