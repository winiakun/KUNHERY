import React, { useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { canAccessAdminTab, isPrimaryAdmin, extractErrorMessage, toSafeText } from '../../lib/adminAuth';
import {
  LayoutDashboard,
  Users,
  Building2,
  BookOpen,
  FolderKanban,
  FileSpreadsheet,
  CheckSquare,
  BarChart3,
  Settings,
  LogOut,
  GraduationCap,
  X,
  Monitor,
  Info,
  KeyRound,
  UserCog
} from 'lucide-react';

export type AdminMenuTab =
  | 'dashboard'
  | 'students'
  | 'classes'
  | 'subjects'
  | 'question-bank'
  | 'exams'
  | 'monitoring'
  | 'grading'
  | 'reports'
  | 'secondary-admins'
  | 'settings'
  | 'about';

interface AdminSidebarProps {
  currentTab: AdminMenuTab;
  onSelectTab: (tab: AdminMenuTab) => void;
  isOpenMobile: boolean;
  onCloseMobile: () => void;
  pendingEssayCount?: number;
  onShowToast?: (msg: string, type?: 'success' | 'error' | 'info' | 'warning') => void;
}

export const AdminSidebar: React.FC<AdminSidebarProps> = ({
  currentTab,
  onSelectTab,
  isOpenMobile,
  onCloseMobile,
  pendingEssayCount = 0,
  onShowToast
}) => {
  const { logoutAdmin, adminUser, changeAdminPassword } = useAuth();
  const primaryAdmin = isPrimaryAdmin(adminUser);

  const [showPasswordModal, setShowPasswordModal] = useState(false);
  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [isSavingPassword, setIsSavingPassword] = useState(false);

  const allMenuItems: { id: AdminMenuTab; label: string; icon: React.ReactNode; badge?: number }[] = [
    { id: 'dashboard', label: 'Dashboard', icon: <LayoutDashboard className="w-5 h-5" /> },
    { id: 'students', label: 'Data Siswa', icon: <Users className="w-5 h-5" /> },
    { id: 'classes', label: 'Data Kelas', icon: <Building2 className="w-5 h-5" /> },
    { id: 'subjects', label: 'Mata Pelajaran', icon: <BookOpen className="w-5 h-5" /> },
    { id: 'question-bank', label: 'Bank Soal', icon: <FolderKanban className="w-5 h-5" /> },
    { id: 'exams', label: 'Daftar Ujian', icon: <FileSpreadsheet className="w-5 h-5" /> },
    { id: 'monitoring', label: 'Memantau Siswa Ujian', icon: <Monitor className="w-5 h-5" /> },
    {
      id: 'grading',
      label: 'Hasil dan Nilai',
      icon: <CheckSquare className="w-5 h-5" />,
      badge: pendingEssayCount > 0 ? pendingEssayCount : undefined
    },
    { id: 'reports', label: 'Laporan', icon: <BarChart3 className="w-5 h-5" /> },
    { id: 'secondary-admins', label: 'Manajemen Admin Kedua', icon: <UserCog className="w-5 h-5" /> },
    { id: 'settings', label: 'Pengaturan', icon: <Settings className="w-5 h-5" /> },
    { id: 'about', label: 'About', icon: <Info className="w-5 h-5" /> }
  ];

  const menuItems = allMenuItems.filter(item => canAccessAdminTab(adminUser, item.id));

  const handleNavClick = (tab: AdminMenuTab) => {
    onSelectTab(tab);
    onCloseMobile();
  };

  const handleOpenPasswordModal = () => {
    setOldPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setPasswordError(null);
    setShowPasswordModal(true);
  };

  const handleSubmitOwnPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordError(null);

    if (!oldPassword || !newPassword) {
      setPasswordError('Password lama dan password baru wajib diisi.');
      return;
    }
    if (newPassword.length < 8) {
      setPasswordError('Password baru minimal 8 karakter.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('Konfirmasi password baru tidak cocok.');
      return;
    }

    setIsSavingPassword(true);
    const res = await changeAdminPassword(oldPassword, newPassword);
    setIsSavingPassword(false);

    if (res.success) {
      setShowPasswordModal(false);
      onShowToast?.('Password akun Anda berhasil diperbarui.', 'success');
    } else {
      setPasswordError(extractErrorMessage(res.error, 'Gagal mengubah password.'));
    }
  };

  return (
    <>
      {/* Mobile Backdrop */}
      {isOpenMobile && (
        <div
          onClick={onCloseMobile}
          className="fixed inset-0 z-40 bg-slate-900/50 backdrop-blur-xs lg:hidden print:hidden"
        />
      )}

      {/* Sidebar Container */}
      <aside
        className={`fixed top-0 bottom-0 left-0 z-50 w-64 bg-slate-900 text-slate-300 flex flex-col transition-transform duration-200 lg:static lg:translate-x-0 print:hidden ${
          isOpenMobile ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {/* Brand Header */}
        <div className="p-5 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-blue-700 text-amber-300 flex items-center justify-center font-bold shadow-md shrink-0">
              <GraduationCap className="w-6 h-6" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-black text-white leading-tight truncate">CBT E-UJIAN</h2>
              <p className="text-[11px] font-semibold text-blue-400 truncate">SDN TANJUNGREJO 2</p>
            </div>
          </div>
          <button
            onClick={onCloseMobile}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 lg:hidden"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Navigation Items */}
        <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
          {menuItems.map(item => {
            const isActive = currentTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavClick(item.id)}
                className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors cursor-pointer ${
                  isActive
                    ? 'bg-blue-600 text-white font-semibold shadow-sm'
                    : 'text-slate-400 hover:text-white hover:bg-slate-800/70'
                }`}
              >
                <div className="flex items-center gap-3">
                  <span className={isActive ? 'text-white' : 'text-slate-400'}>{item.icon}</span>
                  <span>{item.label}</span>
                </div>
                {item.badge !== undefined && (
                  <span
                    className={`px-2 py-0.5 text-xs font-bold rounded-full ${
                      isActive ? 'bg-white text-blue-900' : 'bg-amber-400 text-slate-950'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* User Card & Logout */}
        <div className="p-4 border-t border-slate-800 bg-slate-950/60 space-y-2">
          <div className="flex items-center justify-between mb-1 px-1 gap-2">
            <div className="min-w-0">
              <p className="text-xs font-bold text-white truncate">{toSafeText(adminUser?.displayName, 'Administrator')}</p>
              <p className="text-[11px] text-slate-400 truncate">@{toSafeText(adminUser?.username, 'admin')}</p>
            </div>
            <span
              className={`text-[10px] font-bold px-2 py-0.5 rounded-md border shrink-0 ${
                primaryAdmin
                  ? 'bg-blue-900/60 text-blue-300 border-blue-800'
                  : 'bg-amber-900/50 text-amber-300 border-amber-700/70'
              }`}
            >
              {primaryAdmin ? 'ADMIN UTAMA' : 'ADMIN KEDUA'}
            </span>
          </div>

          {!primaryAdmin && (
            <button
              type="button"
              onClick={handleOpenPasswordModal}
              className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl text-xs font-bold text-slate-200 hover:text-white hover:bg-slate-800 border border-slate-700 transition-colors cursor-pointer"
            >
              <KeyRound className="w-3.5 h-3.5 text-amber-400" />
              <span>Ubah Password</span>
            </button>
          )}

          <button
            type="button"
            onClick={logoutAdmin}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl text-xs font-bold text-rose-400 hover:text-rose-300 hover:bg-rose-950/40 border border-rose-900/40 transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Keluar / Logout</span>
          </button>
        </div>
      </aside>

      {/* Self-service Change Password Modal for Admin Kedua */}
      {showPasswordModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-md w-full shadow-2xl border border-slate-200 overflow-hidden">
            <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <KeyRound className="w-5 h-5 text-amber-400" />
                <div>
                  <h3 className="text-sm font-extrabold">Ubah Password Akun</h3>
                  <p className="text-[11px] text-slate-300">@{toSafeText(adminUser?.username, 'admin')}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowPasswordModal(false)}
                className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitOwnPassword} className="p-6 space-y-4">
              {passwordError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium">
                  {extractErrorMessage(passwordError, 'Gagal mengubah password.')}
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                  Password Lama *
                </label>
                <input
                  type="password"
                  value={oldPassword}
                  onChange={e => setOldPassword(e.target.value)}
                  placeholder="••••••••"
                  required
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-sm font-mono focus:outline-none focus:ring-4 focus:ring-blue-100"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                  Password Baru (Minimal 8 Karakter) *
                </label>
                <input
                  type="password"
                  value={newPassword}
                  onChange={e => setNewPassword(e.target.value)}
                  placeholder="Minimal 8 karakter"
                  required
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-sm font-mono focus:outline-none focus:ring-4 focus:ring-blue-100"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                  Konfirmasi Password Baru *
                </label>
                <input
                  type="password"
                  value={confirmPassword}
                  onChange={e => setConfirmPassword(e.target.value)}
                  placeholder="Ulangi password baru"
                  required
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-sm font-mono focus:outline-none focus:ring-4 focus:ring-blue-100"
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowPasswordModal(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-slate-700 text-xs font-bold hover:bg-slate-50 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={isSavingPassword}
                  className="px-5 py-2 rounded-xl bg-blue-900 hover:bg-blue-800 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  {isSavingPassword ? 'Menyimpan...' : 'Simpan Password'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
};
