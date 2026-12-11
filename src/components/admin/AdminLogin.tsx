import React, { useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { extractErrorMessage } from '../../lib/adminAuth';
import {
  Lock,
  User,
  ArrowLeft,
  KeyRound,
  AlertCircle
} from 'lucide-react';

interface AdminLoginProps {
  onSwitchToStudent: () => void;
}

export const AdminLogin: React.FC<AdminLoginProps> = ({ onSwitchToStudent }) => {
  const { loginAdmin } = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const cleanUser = username.trim();
    const cleanPass = password.trim();

    if (!cleanUser || !cleanPass) {
      setError('Username dan Password wajib diisi');
      return;
    }

    setIsLoading(true);
    try {
      const res = await loginAdmin(cleanUser, cleanPass);
      if (!res?.success) {
        setError(
          extractErrorMessage(
            res?.error,
            'Login gagal. Periksa kembali username dan password.'
          )
        );
      }
    } catch (err) {
      setError(
        extractErrorMessage(
          err,
          'Terjadi gangguan saat menghubungi layanan autentikasi.'
        )
      );
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-[85vh] flex items-center justify-center py-10 px-4">
      <div className="max-w-md w-full">
        {/* Header */}
        <div className="text-center mb-8">
          <div className="inline-flex items-center justify-center w-18 h-18 rounded-3xl bg-white shadow-xl mb-4 border-4 border-white overflow-hidden p-1">
            <img
              src="/assets/aistudio/Desain_tanpa_judul__1__da8268fd.png"
              alt="Logo Portal Guru & Admin"
              className="w-full h-full object-contain"
            />
          </div>
          <h1 className="text-2xl font-black text-slate-900 tracking-tight">
            PORTAL GURU & ADMIN
          </h1>
          <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider mt-1">
            SDN TANJUNGREJO 2 KOTA MALANG
          </p>
        </div>

        {/* Card */}
        <div className="bg-white rounded-3xl shadow-xl shadow-slate-200/50 border border-slate-100 p-6 sm:p-8">
          <div className="flex items-center justify-between pb-4 mb-6 border-b border-slate-100">
            <div>
              <h2 className="text-base font-bold text-slate-900">Autentikasi Pengelola</h2>
              <p className="text-xs text-slate-500">Masukkan Username dan Password Anda</p>
            </div>
            <span className="px-2.5 py-1 text-xs font-bold rounded-lg bg-amber-50 text-amber-900 border border-amber-200">
              Admin / Guru
            </span>
          </div>

          {error && (
            <div className="mb-6 p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2.5 animate-in fade-in">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <p className="leading-relaxed font-medium">
                {extractErrorMessage(error, 'Login gagal. Periksa kembali username dan password.')}
              </p>
            </div>
          )}

          {/* Username & Password Login */}
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                Username
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400">
                  <User className="w-4 h-4" />
                </div>
                <input
                  type="text"
                  value={username}
                  onChange={e => setUsername(e.target.value)}
                  placeholder="Masukkan username admin"
                  disabled={isLoading}
                  className="w-full pl-10 pr-4 py-2.5 text-sm font-medium rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:outline-none focus:ring-4 focus:ring-blue-100 focus:border-blue-700 transition-all disabled:opacity-50"
                  required
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                Password
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400">
                  <Lock className="w-4 h-4" />
                </div>
                <input
                  type="password"
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  placeholder="Masukkan password admin"
                  disabled={isLoading}
                  className="w-full pl-10 pr-4 py-2.5 text-sm font-medium rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:outline-none focus:ring-4 focus:ring-blue-100 focus:border-blue-700 transition-all font-mono disabled:opacity-50"
                  required
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={isLoading}
              className="w-full py-3 px-6 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-sm shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              {isLoading ? (
                <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
              ) : (
                <>
                  <KeyRound className="w-4 h-4 text-amber-400" />
                  <span>Masuk dengan Username & Password</span>
                </>
              )}
            </button>
          </form>
        </div>

        {/* Back to student login */}
        <div className="mt-6 text-center">
          <button
            type="button"
            onClick={onSwitchToStudent}
            className="text-xs font-semibold text-slate-600 hover:text-blue-900 transition-colors inline-flex items-center gap-1.5 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Kembali ke Halaman Login Siswa</span>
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
