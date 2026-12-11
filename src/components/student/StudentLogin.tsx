import React, { useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { extractErrorMessage } from '../../lib/adminAuth';
import { GraduationCap, Lock, Eye, EyeOff, User, ArrowRight, ShieldCheck, BookOpen } from 'lucide-react';

interface StudentLoginProps {
  onSwitchToAdmin: () => void;
}

export const StudentLogin: React.FC<StudentLoginProps> = ({ onSwitchToAdmin }) => {
  const { loginStudent } = useAuth();
  const [nis, setNis] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const cleanNis = nis.trim();
    const cleanPassword = password.trim();

    if (!cleanNis) {
      setError('Silakan masukkan Nomor Induk Siswa (NIS) Anda');
      return;
    }

    if (!cleanPassword) {
      setError('Silakan masukkan Password Anda');
      return;
    }

    setIsLoading(true);
    try {
      const res = await loginStudent(cleanNis, cleanPassword);
      if (!res?.success) {
        setError(extractErrorMessage(res?.error, 'NIS atau Password salah. Periksa kembali data Anda.'));
      }
      // On success, AuthContext sets role='STUDENT', which automatically
      // redirects to "Konfirmasi Persiapan Ujian" in App.tsx
    } catch (err: any) {
      setError(extractErrorMessage(err, 'Gagal terhubung ke server. Silakan coba beberapa saat lagi.'));
    } finally {
      setIsLoading(false);
    }
  };


  return (
    <div className="min-h-screen flex items-center justify-center py-8 px-4">
      <div className="max-w-md w-full">
        {/* Card Header & Brand */}
        <div className="text-center mb-8">
          <div className="flex items-center justify-center gap-3.5 sm:gap-4 mb-4">
            <div className="flex items-center justify-center w-[62px] h-[62px] sm:w-[72px] sm:h-[72px] rounded-2xl sm:rounded-3xl bg-blue-900 text-white shadow-lg shadow-blue-900/20 border-2 sm:border-4 border-white shrink-0">
              <GraduationCap className="w-8 h-8 sm:w-9 sm:h-9 text-amber-300" />
            </div>
            <img
              src="/assets/aistudio/Desain_tanpa_judul_ebf3ef1a.png"
              alt="Logo Resmi SDN Tanjungrejo 2 Kota Malang"
              className="h-[62px] sm:h-[72px] w-auto object-contain shrink-0 drop-shadow-sm"
            />
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
            CBT / E-UJIAN
          </h1>
          <p className="text-base font-semibold text-blue-900 mt-1">
            SDN TANJUNGREJO 2 KOTA MALANG
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Sistem Ujian Berbasis Komputer • Bersih, Jujur, dan Berprestasi
          </p>
        </div>

        {/* Login Box */}
        <div className="bg-white rounded-3xl shadow-xl shadow-slate-200/50 border border-slate-100 p-6 sm:p-8">
          <div className="flex items-center justify-between pb-5 mb-6 border-b border-slate-100">
            <div>
              <h2 className="text-lg font-bold text-slate-900">Masuk Ujian Siswa</h2>
              <p className="text-xs text-slate-500">Masukkan NIS dan Password Anda</p>
            </div>
            <span className="px-3 py-1 text-xs font-semibold rounded-full bg-blue-50 text-blue-700 border border-blue-200">
              Siswa SD
            </span>
          </div>

          {error && (
            <div className="mb-6 p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-sm flex items-start gap-3 animate-in fade-in">
              <span className="font-bold text-rose-600">!</span>
              <p className="leading-relaxed font-medium">
                {extractErrorMessage(error, 'Terjadi kesalahan saat masuk.')}
              </p>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-5">
            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">
                Nomor Induk Siswa (NIS)
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400">
                  <User className="w-5 h-5" />
                </div>
                <input
                  type="text"
                  value={nis}
                  onChange={(e) => setNis(e.target.value)}
                  placeholder="Contoh: 2024001"
                  disabled={isLoading}
                  className="w-full pl-11 pr-4 py-3.5 text-base font-medium rounded-2xl border border-slate-200 bg-slate-50 focus:bg-white focus:outline-none focus:ring-4 focus:ring-blue-100 focus:border-blue-700 transition-all placeholder:text-slate-400 font-mono disabled:opacity-50"
                  autoFocus
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">
                Password
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400">
                  <Lock className="w-5 h-5" />
                </div>
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Masukkan Password Anda"
                  disabled={isLoading}
                  className="w-full pl-11 pr-12 py-3.5 text-base font-medium rounded-2xl border border-slate-200 bg-slate-50 focus:bg-white focus:outline-none focus:ring-4 focus:ring-blue-100 focus:border-blue-700 transition-all placeholder:text-slate-400 font-mono disabled:opacity-50"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-slate-400 hover:text-slate-600 cursor-pointer transition-colors"
                  tabIndex={-1}
                  disabled={isLoading}
                  title={showPassword ? 'Sembunyikan password' : 'Tampilkan password'}
                >
                  {showPassword ? (
                    <EyeOff className="w-5 h-5 text-slate-500" />
                  ) : (
                    <Eye className="w-5 h-5" />
                  )}
                </button>
              </div>
              <p className="text-[11px] text-slate-500 mt-2 flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                Password didapatkan dari Guru atau Pengawas Ujian
              </p>
            </div>

            <button
              type="submit"
              disabled={isLoading}
              className="w-full py-4 px-6 rounded-2xl bg-blue-900 hover:bg-blue-800 active:bg-blue-950 text-white font-bold text-base shadow-lg shadow-blue-900/25 transition-all flex items-center justify-center gap-2 group cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {isLoading ? (
                <>
                  <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  <span>Memeriksa data...</span>
                </>
              ) : (
                <>
                  <span>Mulai / Lanjutkan Ujian</span>
                  <ArrowRight className="w-5 h-5 group-hover:translate-x-1 transition-transform" />
                </>
              )}
            </button>
          </form>
        </div>

        {/* Footer switch to admin */}
        <div className="mt-8 text-center">
          <button
            type="button"
            onClick={onSwitchToAdmin}
            className="text-xs font-semibold text-slate-500 hover:text-blue-900 transition-colors inline-flex items-center gap-1.5 cursor-pointer"
          >
            <BookOpen className="w-4 h-4 text-slate-400" />
            <span>Apakah Anda Guru atau Administrator? <strong>Masuk di sini</strong></span>
          </button>
        </div>

        {/* Footer Copyright */}
        <footer className="mt-10 pt-2 pb-2 text-center select-none space-y-1">
          <p className="text-xs font-medium text-slate-400 tracking-wide">
            © 2026 SDN Tanjungrejo 2 Kota Malang
          </p>
          <p className="text-[11px] font-normal text-slate-400/80 tracking-wider">
            Designed &amp; Developed by Mas Kun Hery
          </p>
        </footer>
      </div>
    </div>
  );
};
