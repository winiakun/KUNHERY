import React, { useState, useEffect } from 'react';
import {
  collection,
  onSnapshot,
  addDoc,
  updateDoc,
  deleteDoc,
  doc
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import type { SchoolClass, Student } from '../../types';
import { Plus, Edit2, Trash2, Building2, Users, CheckCircle, XCircle } from 'lucide-react';
import { ConfirmModal } from '../common/ConfirmModal';
import { extractErrorMessage, toSafeText } from '../../lib/adminAuth';

interface ClassViewProps {
  onShowToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const ClassView: React.FC<ClassViewProps> = ({ onShowToast }) => {
  const [classes, setClasses] = useState<SchoolClass[]>([]);
  const [students, setStudents] = useState<Student[]>([]);

  // Modals
  const [showAddEditModal, setShowAddEditModal] = useState(false);
  const [editingClass, setEditingClass] = useState<SchoolClass | null>(null);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [classToDelete, setClassToDelete] = useState<SchoolClass | null>(null);

  // Form State
  const [formName, setFormName] = useState('');
  const [formGradeLevel, setFormGradeLevel] = useState<number>(6);
  const [formAcademicYear, setFormAcademicYear] = useState('2024/2025');
  const [formIsActive, setFormIsActive] = useState(true);

  useEffect(() => {
    const unsubClasses = onSnapshot(
      collection(db, 'classes'),
      snap => {
        const list: SchoolClass[] = [];
        snap.forEach(d => {
          list.push({ id: d.id, ...d.data() } as SchoolClass);
        });
        list.sort((a, b) => a.gradeLevel - b.gradeLevel || a.name.localeCompare(b.name));
        setClasses(list);
      },
      err => handleFirestoreError(err, OperationType.GET, 'classes')
    );

    const unsubStudents = onSnapshot(
      collection(db, 'students'),
      snap => {
        const list: Student[] = [];
        snap.forEach(d => {
          const data = d.data();
          if (data.isDeleted === true) return;
          list.push({ id: d.id, ...data } as Student);
        });
        setStudents(list);
      },
      err => handleFirestoreError(err, OperationType.GET, 'students')
    );

    return () => {
      unsubClasses();
      unsubStudents();
    };
  }, []);

  const openAddModal = () => {
    setEditingClass(null);
    setFormName('');
    setFormGradeLevel(6);
    setFormAcademicYear('2024/2025');
    setFormIsActive(true);
    setShowAddEditModal(true);
  };

  const openEditModal = (cls: SchoolClass) => {
    setEditingClass(cls);
    setFormName(cls.name);
    setFormGradeLevel(cls.gradeLevel);
    setFormAcademicYear(cls.academicYear || '2024/2025');
    setFormIsActive(cls.isActive);
    setShowAddEditModal(true);
  };

  const handleSaveClass = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formName.trim()) {
      onShowToast('Nama kelas wajib diisi', 'error');
      return;
    }

    try {
      if (editingClass) {
        await updateDoc(doc(db, 'classes', editingClass.id), {
          name: formName.trim(),
          gradeLevel: Number(formGradeLevel),
          academicYear: formAcademicYear.trim(),
          isActive: formIsActive
        });
        onShowToast('Data kelas berhasil diperbarui', 'success');
      } else {
        await addDoc(collection(db, 'classes'), {
          name: formName.trim(),
          gradeLevel: Number(formGradeLevel),
          academicYear: formAcademicYear.trim(),
          isActive: formIsActive,
          createdAt: new Date().toISOString()
        });
        onShowToast('Kelas baru berhasil ditambahkan', 'success');
      }
      setShowAddEditModal(false);
    } catch (err: any) {
      onShowToast('Gagal menyimpan kelas: ' + extractErrorMessage(err, 'Terjadi kesalahan.'), 'error');
    }
  };

  const handleDeleteClass = async () => {
    if (!classToDelete) return;
    try {
      await deleteDoc(doc(db, 'classes', classToDelete.id));
      onShowToast(`Kelas ${toSafeText(classToDelete.name, '')} berhasil dihapus`, 'success');
      setShowDeleteModal(false);
      setClassToDelete(null);
    } catch (err: any) {
      onShowToast('Gagal menghapus kelas: ' + extractErrorMessage(err, 'Terjadi kesalahan.'), 'error');
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-base font-extrabold text-slate-900">Manajemen Rombongan Belajar</h3>
          <p className="text-xs text-slate-500">Daftar kelas aktif jenjang tingkat 1 sampai 6 di SDN Tanjungrejo 2</p>
        </div>
        <button
          type="button"
          onClick={openAddModal}
          className="px-4 py-2.5 rounded-xl bg-blue-900 hover:bg-blue-800 text-white font-bold text-xs shadow-md shadow-blue-900/20 transition-all flex items-center gap-2 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>Tambah Kelas</span>
        </button>
      </div>

      {/* Grid of Class Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {classes.length === 0 ? (
          <div className="col-span-full py-12 text-center bg-white rounded-3xl border border-slate-200 text-slate-400 text-sm">
            Belum ada kelas yang dibuat. Silakan tambahkan kelas pertama Anda.
          </div>
        ) : (
          classes.map(cls => {
            const studentCount = students.filter(s => s.classId === cls.id).length;
            return (
              <div
                key={cls.id}
                className="p-5 rounded-3xl bg-white border border-slate-200 shadow-xs hover:border-blue-300 hover:shadow-md transition-all flex flex-col justify-between gap-4"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-blue-50 text-blue-900 border border-blue-200/60 uppercase">
                      Tingkat {toSafeText(cls.gradeLevel, '-')}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 text-[11px] font-bold ${
                        cls.isActive ? 'text-emerald-700' : 'text-slate-400'
                      }`}
                    >
                      {cls.isActive ? <CheckCircle className="w-3.5 h-3.5" /> : <XCircle className="w-3.5 h-3.5" />}
                      <span>{cls.isActive ? 'Aktif' : 'Nonaktif'}</span>
                    </span>
                  </div>

                  <h4 className="text-xl font-black text-slate-900">{toSafeText(cls.name, 'Kelas')}</h4>
                  <p className="text-xs text-slate-500">Tahun Ajaran: {toSafeText(cls.academicYear, '2024/2025')}</p>
                </div>

                <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-600 flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5 text-blue-800" />
                    <span>{studentCount} Siswa</span>
                  </span>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => openEditModal(cls)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-blue-900 hover:bg-blue-50 transition-colors"
                      title="Edit Kelas"
                    >
                      <Edit2 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setClassToDelete(cls);
                        setShowDeleteModal(true);
                      }}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                      title="Hapus Kelas"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Add / Edit Class Modal */}
      {showAddEditModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
          <div className="bg-white rounded-3xl max-w-sm w-full shadow-2xl border border-slate-100 overflow-hidden animate-in fade-in zoom-in-95">
            <div className="p-6 border-b border-slate-100 flex items-center justify-between">
              <h3 className="font-extrabold text-slate-900 text-base">
                {editingClass ? 'Edit Kelas' : 'Tambah Kelas Baru'}
              </h3>
              <button
                type="button"
                onClick={() => setShowAddEditModal(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveClass} className="p-6 space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                  Nama Rombel / Kelas *
                </label>
                <input
                  type="text"
                  value={formName}
                  onChange={e => setFormName(e.target.value)}
                  placeholder="Contoh: Kelas 6-A"
                  required
                  className="w-full px-4 py-2.5 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white text-sm font-semibold focus:ring-4 focus:ring-blue-100 focus:border-blue-700"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                  Tingkat Jenjang (1 - 6) *
                </label>
                <select
                  value={formGradeLevel}
                  onChange={e => setFormGradeLevel(Number(e.target.value))}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-sm font-medium focus:ring-4 focus:ring-blue-100 focus:border-blue-700"
                >
                  {[1, 2, 3, 4, 5, 6].map(num => (
                    <option key={num} value={num}>
                      Tingkat {num} (Kelas {num})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                  Tahun Ajaran
                </label>
                <input
                  type="text"
                  value={formAcademicYear}
                  onChange={e => setFormAcademicYear(e.target.value)}
                  placeholder="2024/2025"
                  className="w-full px-4 py-2.5 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white text-sm font-medium focus:ring-4 focus:ring-blue-100 focus:border-blue-700"
                />
              </div>

              <div className="pt-2">
                <label className="flex items-center gap-2 text-sm font-medium text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formIsActive}
                    onChange={e => setFormIsActive(e.target.checked)}
                    className="w-4 h-4 rounded text-blue-900 border-slate-300 focus:ring-blue-900 cursor-pointer"
                  />
                  <span>Kelas Aktif</span>
                </label>
              </div>

              <div className="pt-4 border-t border-slate-100 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setShowAddEditModal(false)}
                  className="px-4 py-2 rounded-xl text-sm font-semibold text-slate-600 hover:bg-slate-100"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="px-5 py-2.5 rounded-xl text-sm font-bold text-white bg-blue-900 hover:bg-blue-800 shadow-md transition-all cursor-pointer"
                >
                  Simpan
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      <ConfirmModal
        isOpen={showDeleteModal}
        title="Hapus Kelas?"
        message={`Apakah Anda yakin ingin menghapus kelas ${classToDelete?.name}? Siswa yang terdaftar di kelas ini mungkin perlu dialihkan ke kelas lain.`}
        confirmLabel="Ya, Hapus Kelas"
        isDestructive={true}
        onConfirm={handleDeleteClass}
        onCancel={() => {
          setShowDeleteModal(false);
          setClassToDelete(null);
        }}
      />
    </div>
  );
};
