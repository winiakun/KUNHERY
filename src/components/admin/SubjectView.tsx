import React, { useState, useEffect } from 'react';
import {
  collection,
  onSnapshot,
  addDoc,
  updateDoc,
  deleteDoc,
  doc,
  query,
  where,
  getDocs
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import type { Subject } from '../../types';
import { Plus, Edit2, Trash2, BookOpen, CheckCircle, XCircle } from 'lucide-react';
import { ConfirmModal } from '../common/ConfirmModal';
import { extractErrorMessage, toSafeText } from '../../lib/adminAuth';

interface SubjectViewProps {
  onShowToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const SubjectView: React.FC<SubjectViewProps> = ({ onShowToast }) => {
  const [subjects, setSubjects] = useState<Subject[]>([]);

  // Modals
  const [showAddEditModal, setShowAddEditModal] = useState(false);
  const [editingSubject, setEditingSubject] = useState<Subject | null>(null);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [subjectToDelete, setSubjectToDelete] = useState<Subject | null>(null);

  // Form State
  const [formCode, setFormCode] = useState('');
  const [formName, setFormName] = useState('');
  const [formIsActive, setFormIsActive] = useState(true);

  useEffect(() => {
    const unsubSubjects = onSnapshot(
      collection(db, 'subjects'),
      snap => {
        const list: Subject[] = [];
        snap.forEach(d => {
          list.push({ id: d.id, ...d.data() } as Subject);
        });
        list.sort((a, b) => a.name.localeCompare(b.name));
        setSubjects(list);
      },
      err => handleFirestoreError(err, OperationType.GET, 'subjects')
    );

    return () => unsubSubjects();
  }, []);

  const openAddModal = () => {
    setEditingSubject(null);
    setFormCode('');
    setFormName('');
    setFormIsActive(true);
    setShowAddEditModal(true);
  };

  const openEditModal = (sub: Subject) => {
    setEditingSubject(sub);
    setFormCode(sub.code);
    setFormName(sub.name);
    setFormIsActive(sub.isActive);
    setShowAddEditModal(true);
  };

  const handleSaveSubject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formCode.trim() || !formName.trim()) {
      onShowToast('Kode dan Nama Mata Pelajaran wajib diisi', 'error');
      return;
    }

    try {
      const trimmedName = formName.trim();
      if (editingSubject) {
        await updateDoc(doc(db, 'subjects', editingSubject.id), {
          code: formCode.trim().toUpperCase(),
          name: trimmedName,
          isActive: formIsActive
        });

        // Propagate renamed subject name to linked exams so student & admin views stay consistent
        if (editingSubject.name !== trimmedName) {
          try {
            const linkedExamsSnap = await getDocs(
              query(collection(db, 'exams'), where('subjectId', '==', editingSubject.id))
            );
            await Promise.all(
              linkedExamsSnap.docs.map(examDoc =>
                updateDoc(doc(db, 'exams', examDoc.id), {
                  subjectName: trimmedName,
                  updatedAt: new Date().toISOString()
                })
              )
            );
          } catch (syncErr) {
            console.warn('Non-fatal exam subjectName sync warning:', syncErr);
          }
        }

        onShowToast('Mata Pelajaran berhasil diperbarui', 'success');
      } else {
        await addDoc(collection(db, 'subjects'), {
          code: formCode.trim().toUpperCase(),
          name: trimmedName,
          isActive: formIsActive,
          createdAt: new Date().toISOString()
        });
        onShowToast('Mata Pelajaran baru berhasil ditambahkan', 'success');
      }
      setShowAddEditModal(false);
    } catch (err: any) {
      onShowToast('Gagal menyimpan mata pelajaran: ' + extractErrorMessage(err, 'Terjadi kesalahan.'), 'error');
    }
  };

  const handleDeleteSubject = async () => {
    if (!subjectToDelete) return;
    try {
      await deleteDoc(doc(db, 'subjects', subjectToDelete.id));
      onShowToast(`Mata pelajaran ${toSafeText(subjectToDelete.name, '')} berhasil dihapus`, 'success');
      setShowDeleteModal(false);
      setSubjectToDelete(null);
    } catch (err: any) {
      onShowToast('Gagal menghapus: ' + extractErrorMessage(err, 'Terjadi kesalahan.'), 'error');
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-base font-extrabold text-slate-900">Kurikulum Mata Pelajaran</h3>
          <p className="text-xs text-slate-500">Daftar mata pelajaran aktif untuk bank soal dan jadwal ujian</p>
        </div>
        <button
          type="button"
          onClick={openAddModal}
          className="px-4 py-2.5 rounded-xl bg-blue-900 hover:bg-blue-800 text-white font-bold text-xs shadow-md shadow-blue-900/20 transition-all flex items-center gap-2 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>Tambah Mata Pelajaran</span>
        </button>
      </div>

      {/* Grid of Subject Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {subjects.length === 0 ? (
          <div className="col-span-full py-12 text-center bg-white rounded-3xl border border-slate-200 text-slate-400 text-sm">
            Belum ada mata pelajaran. Silakan tambahkan mata pelajaran pertama Anda.
          </div>
        ) : (
          subjects.map(sub => (
            <div
              key={sub.id}
              className="p-5 rounded-3xl bg-white border border-slate-200 shadow-xs hover:border-blue-300 hover:shadow-md transition-all flex flex-col justify-between gap-4"
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs font-black px-2.5 py-1 rounded-lg bg-blue-50 text-blue-900 border border-blue-200/80">
                    {toSafeText(sub.code, '-')}
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 text-[11px] font-bold ${
                      sub.isActive ? 'text-emerald-700' : 'text-slate-400'
                    }`}
                  >
                    {sub.isActive ? <CheckCircle className="w-3.5 h-3.5" /> : <XCircle className="w-3.5 h-3.5" />}
                    <span>{sub.isActive ? 'Aktif' : 'Nonaktif'}</span>
                  </span>
                </div>

                <h4 className="text-lg font-black text-slate-900 leading-snug">{toSafeText(sub.name, 'Mata Pelajaran')}</h4>
              </div>

              <div className="pt-3 border-t border-slate-100 flex items-center justify-end gap-1.5">
                <button
                  type="button"
                  onClick={() => openEditModal(sub)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-blue-900 hover:bg-blue-50 transition-colors"
                  title="Edit Mata Pelajaran"
                >
                  <Edit2 className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSubjectToDelete(sub);
                    setShowDeleteModal(true);
                  }}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                  title="Hapus Mata Pelajaran"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Add / Edit Subject Modal */}
      {showAddEditModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
          <div className="bg-white rounded-3xl max-w-sm w-full shadow-2xl border border-slate-100 overflow-hidden animate-in fade-in zoom-in-95">
            <div className="p-6 border-b border-slate-100 flex items-center justify-between">
              <h3 className="font-extrabold text-slate-900 text-base">
                {editingSubject ? 'Edit Mata Pelajaran' : 'Tambah Mata Pelajaran'}
              </h3>
              <button
                type="button"
                onClick={() => setShowAddEditModal(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveSubject} className="p-6 space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                  Kode Mata Pelajaran *
                </label>
                <input
                  type="text"
                  value={formCode}
                  onChange={e => setFormCode(e.target.value.toUpperCase())}
                  placeholder="Contoh: MTK, BIND, IPAS"
                  required
                  className="w-full px-4 py-2.5 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white text-sm font-mono font-bold uppercase focus:ring-4 focus:ring-blue-100 focus:border-blue-700"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                  Nama Lengkap Mata Pelajaran *
                </label>
                <input
                  type="text"
                  value={formName}
                  onChange={e => setFormName(e.target.value)}
                  placeholder="Contoh: Matematika"
                  required
                  className="w-full px-4 py-2.5 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white text-sm font-semibold focus:ring-4 focus:ring-blue-100 focus:border-blue-700"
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
                  <span>Mata Pelajaran Aktif</span>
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
        title="Hapus Mata Pelajaran?"
        message={`Apakah Anda yakin ingin menghapus mata pelajaran ${subjectToDelete?.name}? Soal yang telah terkait dengan mapel ini mungkin terpengaruh.`}
        confirmLabel="Ya, Hapus"
        isDestructive={true}
        onConfirm={handleDeleteSubject}
        onCancel={() => {
          setShowDeleteModal(false);
          setSubjectToDelete(null);
        }}
      />
    </div>
  );
};
