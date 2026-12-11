/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import React, { useState, useEffect } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { testFirestoreConnection } from './lib/firebase';
import { ToastContainer, ToastMessage } from './components/common/Toast';

// Student Components
import { StudentLogin } from './components/student/StudentLogin';
import { StudentExamSelectionView } from './components/student/StudentExamSelectionView';
import { StudentExamView } from './components/student/StudentExamView';
import { StudentResultView } from './components/student/StudentResultView';

// Admin Components
import { AdminLogin } from './components/admin/AdminLogin';
import { AdminSidebar, AdminMenuTab } from './components/admin/AdminSidebar';
import { AdminHeader } from './components/admin/AdminHeader';
import { DashboardView } from './components/admin/DashboardView';
import { StudentView } from './components/admin/StudentView';
import { ClassView } from './components/admin/ClassView';
import { SubjectView } from './components/admin/SubjectView';
import { QuestionBankView } from './components/admin/QuestionBankView';
import { ExamManagerView } from './components/admin/ExamManagerView';
import { ExamMonitoringView } from './components/admin/ExamMonitoringView';
import { GradingView } from './components/admin/GradingView';
import { ReportsView } from './components/admin/ReportsView';
import { SecondaryAdminManagerView } from './components/admin/SecondaryAdminManagerView';
import { SettingsView } from './components/admin/SettingsView';
import { AboutView } from './components/admin/AboutView';

import { ShieldAlert } from 'lucide-react';
import { canAccessAdminTab, parseAdminTabFromLocation, extractErrorMessage } from './lib/adminAuth';

function MainApp() {
  const { role, adminUser, studentSession, isLoading } = useAuth();
  const [authMode, setAuthMode] = useState<'STUDENT' | 'ADMIN'>(() =>
    parseAdminTabFromLocation() ? 'ADMIN' : 'STUDENT'
  );
  const [currentAdminTab, setCurrentAdminTab] = useState<AdminMenuTab>(
    () => parseAdminTabFromLocation() || 'dashboard'
  );
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);

  const handleSelectAdminTab = (tab: AdminMenuTab) => {
    setCurrentAdminTab(tab);
    if (typeof window !== 'undefined') {
      try {
        const url = new URL(window.location.href);
        if (tab === 'dashboard') {
          url.searchParams.delete('tab');
        } else {
          url.searchParams.set('tab', tab);
        }
        window.history.replaceState({}, '', url.pathname + url.search + url.hash);
      } catch {
        // ignore
      }
    }
  };

  useEffect(() => {
    const syncFromUrl = () => {
      const parsed = parseAdminTabFromLocation();
      if (parsed) {
        setCurrentAdminTab(parsed);
      }
    };
    window.addEventListener('popstate', syncFromUrl);
    window.addEventListener('hashchange', syncFromUrl);
    return () => {
      window.removeEventListener('popstate', syncFromUrl);
      window.removeEventListener('hashchange', syncFromUrl);
    };
  }, []);
  const [completedExamData, setCompletedExamData] = useState<any | null>(() => {
    try {
      const stored = sessionStorage.getItem('cbt_completed_exam') || localStorage.getItem('cbt_completed_exam');
      return stored ? JSON.parse(stored) : null;
    } catch {
      return null;
    }
  });

  const handleExamCompleted = (data: any) => {
    setCompletedExamData(data);
    try {
      if (data) {
        sessionStorage.setItem('cbt_completed_exam', JSON.stringify(data));
        localStorage.setItem('cbt_completed_exam', JSON.stringify(data));
      }
    } catch (e) {
      console.warn('Storage save error:', e);
    }
  };

  const handleFinishResult = () => {
    setCompletedExamData(null);
    try {
      sessionStorage.removeItem('cbt_completed_exam');
      localStorage.removeItem('cbt_completed_exam');
    } catch {
      // ignore
    }
  };

  // Global Toasts
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const addToast = (message: unknown, type: 'success' | 'error' | 'info' | 'warning' = 'success', title?: unknown) => {
    const id = Math.random().toString(36).substring(2, 9);
    const safeMessage = extractErrorMessage(message, 'Notifikasi sistem.');
    const safeTitle = title ? extractErrorMessage(title, '') : undefined;
    setToasts(prev => [...prev, { id, message: safeMessage, type, title: safeTitle || undefined }]);
    setTimeout(() => {
      setToasts(prev => prev.filter(t => t.id !== id));
    }, 4500);
  };

  const removeToast = (id: string) => {
    setToasts(prev => prev.filter(t => t.id !== id));
  };

  // Test connection on boot per SKILL.md
  useEffect(() => {
    testFirestoreConnection();
  }, []);

  // Clear completedExamData if not a student
  useEffect(() => {
    if (role !== 'STUDENT') {
      setCompletedExamData(null);
      try {
        sessionStorage.removeItem('cbt_completed_exam');
        localStorage.removeItem('cbt_completed_exam');
      } catch {
        // ignore
      }
    }
  }, [role]);

  if (isLoading) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-4">
        <div className="w-12 h-12 rounded-2xl bg-blue-900 border-4 border-blue-200 border-t-white animate-spin mb-4" />
        <h2 className="text-base font-bold text-slate-800">CBT SDN TANJUNGREJO 2</h2>
        <p className="text-xs text-slate-500 mt-1">Menghubungkan ke server basis data...</p>
      </div>
    );
  }

  // 1. STUDENT VIEW
  if (role === 'STUDENT') {
    if (completedExamData) {
      return (
        <div className="min-h-screen bg-slate-100 flex flex-col">
          <StudentResultView
            completionData={completedExamData}
            onFinish={handleFinishResult}
          />
          <ToastContainer toasts={toasts} onDismiss={removeToast} />
        </div>
      );
    }

    if (!studentSession?.exam) {
      return (
        <div className="min-h-screen bg-slate-50">
          <StudentExamSelectionView />
          <ToastContainer toasts={toasts} onDismiss={removeToast} />
        </div>
      );
    }

    return (
      <div className="min-h-screen bg-slate-100">
        <StudentExamView
          onExamCompleted={handleExamCompleted}
        />
        <ToastContainer toasts={toasts} onDismiss={removeToast} />
      </div>
    );
  }

  // 2. ADMIN VIEW
  if (role === 'ADMIN') {
    const hasTabAccess = canAccessAdminTab(adminUser, currentAdminTab);

    return (
      <div className="min-h-screen bg-slate-100 flex print:block print:bg-white print:min-h-0">
        {/* Sidebar */}
        <AdminSidebar
          currentTab={currentAdminTab}
          onSelectTab={handleSelectAdminTab}
          isOpenMobile={isMobileSidebarOpen}
          onCloseMobile={() => setIsMobileSidebarOpen(false)}
          onShowToast={addToast}
        />

        {/* Content Area */}
        <div className="flex-1 flex flex-col min-w-0 print:block">
          <AdminHeader
            currentTab={currentAdminTab}
            hasAccess={hasTabAccess}
            onOpenMobileSidebar={() => setIsMobileSidebarOpen(true)}
          />

          <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto print:p-0 print:max-w-none print:m-0">
            {!hasTabAccess ? (
              <div className="max-w-lg mx-auto mt-12 bg-white rounded-3xl border border-rose-200 shadow-sm p-8 text-center space-y-4">
                <div className="w-14 h-14 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center mx-auto border border-rose-200">
                  <ShieldAlert className="w-7 h-7" />
                </div>
                <h2 className="text-lg font-black text-slate-900">
                  Anda tidak memiliki akses ke halaman ini
                </h2>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Akun Admin Kedua hanya memiliki hak akses ke menu Dashboard, Memantau Siswa Ujian, Laporan, dan About.
                </p>
                <button
                  type="button"
                  onClick={() => handleSelectAdminTab('dashboard')}
                  className="px-5 py-2.5 rounded-xl bg-blue-900 hover:bg-blue-800 text-white text-xs font-bold transition-colors cursor-pointer"
                >
                  Kembali ke Dashboard
                </button>
              </div>
            ) : (
              <>
                {currentAdminTab === 'dashboard' && (
                  <DashboardView
                    onNavigate={handleSelectAdminTab}
                    onShowToast={addToast}
                  />
                )}
                {currentAdminTab === 'students' && (
                  <StudentView onShowToast={addToast} />
                )}
                {currentAdminTab === 'classes' && (
                  <ClassView onShowToast={addToast} />
                )}
                {currentAdminTab === 'subjects' && (
                  <SubjectView onShowToast={addToast} />
                )}
                {currentAdminTab === 'question-bank' && (
                  <QuestionBankView onShowToast={addToast} />
                )}
                {currentAdminTab === 'exams' && (
                  <ExamManagerView onShowToast={addToast} />
                )}
                {currentAdminTab === 'monitoring' && (
                  <ExamMonitoringView onShowToast={addToast} />
                )}
                {currentAdminTab === 'grading' && (
                  <GradingView onShowToast={addToast} />
                )}
                {currentAdminTab === 'reports' && (
                  <ReportsView onShowToast={addToast} />
                )}
                {currentAdminTab === 'secondary-admins' && (
                  <SecondaryAdminManagerView onShowToast={addToast} />
                )}
                {currentAdminTab === 'settings' && (
                  <SettingsView onShowToast={addToast} />
                )}
                {currentAdminTab === 'about' && (
                  <AboutView />
                )}
              </>
            )}
          </main>
        </div>

        <ToastContainer toasts={toasts} onDismiss={removeToast} />
      </div>
    );
  }

  // 3. UNAUTHENTICATED / LOGIN SCREEN
  return (
    <div className="min-h-screen bg-gradient-to-b from-slate-50 via-blue-50/40 to-slate-100">
      {authMode === 'STUDENT' ? (
        <StudentLogin onSwitchToAdmin={() => setAuthMode('ADMIN')} />
      ) : (
        <AdminLogin onSwitchToStudent={() => setAuthMode('STUDENT')} />
      )}
      <ToastContainer toasts={toasts} onDismiss={removeToast} />
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <MainApp />
    </AuthProvider>
  );
}
