import React, { useState, useMemo, useEffect } from 'react';
import type { Student } from '../../types';
import {
  CARDS_PER_PAGE,
  SCHOOL_CARD_LOGO_URL,
  STUDENT_CARDS_PDF_FILENAME,
  generateStudentCardsPdf
} from '../../lib/studentCardsPdf';
import { extractErrorMessage, toSafeText } from '../../lib/adminAuth';
import {
  Printer,
  Eye,
  Download,
  ChevronLeft,
  ChevronRight,
  AlertCircle,
  CheckCircle,
  Users,
  CheckSquare,
  X
} from 'lucide-react';

interface PrintCardsModalProps {
  isOpen: boolean;
  onClose: () => void;
  allStudents: Student[];
  selectedStudents: Student[];
  onRefreshPasswords?: () => Promise<void>;
  onShowToast: (msg: string, type?: 'success' | 'error' | 'info' | 'warning') => void;
}

type PrintScope = 'all' | 'selected';

function getDisplayPasswordInfo(student: Student): { text: string; isRecoverable: boolean } {
  const raw = typeof student.displayPassword === 'string' ? student.displayPassword.trim() : '';
  if (raw && !/^[a-f0-9]{64}$/i.test(raw)) {
    return { text: raw, isRecoverable: true };
  }
  return { text: 'Belum diatur (reset di Data Siswa)', isRecoverable: false };
}

export const PrintCardsModal: React.FC<PrintCardsModalProps> = ({
  isOpen,
  onClose,
  allStudents,
  selectedStudents,
  onRefreshPasswords,
  onShowToast
}) => {
  const [scope, setScope] = useState<PrintScope>(
    selectedStudents.length > 0 ? 'selected' : 'all'
  );
  const [showPreview, setShowPreview] = useState(false);
  const [previewPage, setPreviewPage] = useState(1);
  const [isDownloadingPdf, setIsDownloadingPdf] = useState(false);
  const [isSyncingPasswords, setIsSyncingPasswords] = useState(false);

  // Reset modal preferences cleanly when opened
  useEffect(() => {
    if (!isOpen) return;
    setScope(selectedStudents.length > 0 ? 'selected' : 'all');
    setShowPreview(false);
    setPreviewPage(1);

    if (onRefreshPasswords) {
      setIsSyncingPasswords(true);
      onRefreshPasswords()
        .catch(() => {
          // Non-fatal
        })
        .finally(() => {
          setIsSyncingPasswords(false);
        });
    }
  }, [isOpen, selectedStudents.length, onRefreshPasswords]);

  const targetStudents = useMemo(
    () => (scope === 'selected' ? selectedStudents : allStudents),
    [scope, selectedStudents, allStudents]
  );

  const totalPages = Math.max(1, Math.ceil(targetStudents.length / CARDS_PER_PAGE));
  const safePreviewPage = Math.min(previewPage, totalPages);

  const previewSlice = useMemo(() => {
    const start = (safePreviewPage - 1) * CARDS_PER_PAGE;
    return targetStudents.slice(start, start + CARDS_PER_PAGE);
  }, [targetStudents, safePreviewPage]);

  const unrecoverableCount = useMemo(
    () => targetStudents.filter(s => !getDisplayPasswordInfo(s).isRecoverable).length,
    [targetStudents]
  );

  if (!isOpen) return null;

  const handleTogglePreview = () => {
    if (targetStudents.length === 0) {
      onShowToast('Tidak ada siswa untuk ditampilkan dalam pratinjau kartu.', 'error');
      return;
    }
    setPreviewPage(1);
    setShowPreview(prev => !prev);
  };

  const handleDownloadPdf = async () => {
    if (targetStudents.length === 0 || isDownloadingPdf) {
      if (targetStudents.length === 0) {
        onShowToast('Tidak ada siswa untuk dicetak menjadi PDF.', 'error');
      }
      return;
    }

    setIsDownloadingPdf(true);
    try {
      const result = await generateStudentCardsPdf(targetStudents);
      onShowToast(
        `Berhasil mengunduh ${result.cardCount} kartu (${result.pageCount} halaman A4): ${result.filename}`,
        'success'
      );
    } catch (err: any) {
      onShowToast('Gagal membuat PDF kartu ujian: ' + extractErrorMessage(err, 'Error'), 'error');
    } finally {
      setIsDownloadingPdf(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
      <div className="bg-white rounded-3xl max-w-5xl w-full shadow-2xl border border-slate-100 overflow-hidden animate-in fade-in zoom-in-95 flex flex-col max-h-[92vh]">
        {/* Modal Header */}
        <div className="p-5 sm:p-6 border-b border-slate-100 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-blue-50 text-blue-900 flex items-center justify-center border border-blue-200/70">
              <Printer className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-black text-slate-900 text-base">
                Cetak Kartu Peserta Ujian (PDF A4)
              </h3>
              <p className="text-xs text-slate-500">
                Format A4 Portrait (21 × 29,7 cm) • 8 Kartu per Halaman (2 Kolom × 4 Baris)
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isDownloadingPdf}
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 cursor-pointer"
            aria-label="Tutup jendela cetak kartu"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="p-5 sm:p-6 space-y-5 overflow-y-auto flex-1">
          {/* Print Scope Options */}
          <div className="space-y-2.5">
            <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
              Pilih Data Siswa yang Akan Dicetak
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => {
                  setScope('all');
                  setPreviewPage(1);
                }}
                className={`p-4 rounded-2xl border text-left transition-all cursor-pointer flex items-start gap-3 ${
                  scope === 'all'
                    ? 'border-blue-800 bg-blue-50/70 ring-2 ring-blue-100'
                    : 'border-slate-200 bg-white hover:bg-slate-50'
                }`}
              >
                <div
                  className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                    scope === 'all' ? 'bg-blue-900 text-white' : 'bg-slate-100 text-slate-500'
                  }`}
                >
                  <Users className="w-4 h-4" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-sm text-slate-900">
                      Cetak Seluruh Siswa
                    </span>
                    {scope === 'all' && <CheckCircle className="w-4 h-4 text-blue-900 shrink-0" />}
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Mencetak seluruh <strong className="text-slate-800">{allStudents.length} siswa</strong> yang tersimpan di database.
                  </p>
                </div>
              </button>

              <button
                type="button"
                disabled={selectedStudents.length === 0}
                onClick={() => {
                  setScope('selected');
                  setPreviewPage(1);
                }}
                className={`p-4 rounded-2xl border text-left transition-all flex items-start gap-3 ${
                  selectedStudents.length === 0
                    ? 'border-slate-200 bg-slate-50 opacity-60 cursor-not-allowed'
                    : scope === 'selected'
                      ? 'border-blue-800 bg-blue-50/70 ring-2 ring-blue-100 cursor-pointer'
                      : 'border-slate-200 bg-white hover:bg-slate-50 cursor-pointer'
                }`}
              >
                <div
                  className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                    scope === 'selected' && selectedStudents.length > 0
                      ? 'bg-blue-900 text-white'
                      : 'bg-slate-100 text-slate-500'
                  }`}
                >
                  <CheckSquare className="w-4 h-4" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-sm text-slate-900">
                      Cetak Siswa Terpilih
                    </span>
                    {scope === 'selected' && selectedStudents.length > 0 && (
                      <CheckCircle className="w-4 h-4 text-blue-900 shrink-0" />
                    )}
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {selectedStudents.length > 0 ? (
                      <>
                        Mencetak <strong className="text-slate-800">{selectedStudents.length} siswa</strong> yang dicentang pada tabel.
                      </>
                    ) : (
                      'Centang siswa di tabel terlebih dahulu untuk memilih sebagian.'
                    )}
                  </p>
                </div>
              </button>
            </div>
          </div>

          {/* Print Summary Info */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
              <div className="text-slate-500 font-medium">Total Kartu Dicetak</div>
              <div className="text-lg font-black text-slate-900 mt-0.5">
                {targetStudents.length} Kartu
              </div>
            </div>
            <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
              <div className="text-slate-500 font-medium">Jumlah Halaman PDF (A4)</div>
              <div className="text-lg font-black text-blue-900 mt-0.5">
                {targetStudents.length === 0 ? 0 : totalPages} Halaman
              </div>
            </div>
            <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
              <div className="text-slate-500 font-medium">Nama File PDF</div>
              <div className="text-[11px] font-mono font-bold text-slate-800 mt-1 break-all">
                {STUDENT_CARDS_PDF_FILENAME}
              </div>
            </div>
          </div>

          {isSyncingPasswords && (
            <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-xs text-blue-900 font-medium">
              Memverifikasi data siswa &amp; password terbaru dari server...
            </div>
          )}

          {unrecoverableCount > 0 && (
            <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-950 flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <span className="font-bold">Catatan Password:</span> Terdapat{' '}
                <strong>{unrecoverableCount} siswa</strong> dengan password lama berbasis hash yang tidak dapat didekripsi. Pada kartu akan ditampilkan keterangan &ldquo;Belum diatur (reset di Data Siswa)&rdquo; tanpa menampilkan hash atau password palsu.
              </div>
            </div>
          )}

          {/* Action Buttons for Preview & Download */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <button
              type="button"
              disabled={targetStudents.length === 0 || isSyncingPasswords}
              onClick={handleTogglePreview}
              className="px-4 py-2.5 rounded-xl bg-white border border-slate-300 text-slate-800 hover:bg-slate-50 font-bold text-xs transition-colors flex items-center gap-2 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <Eye className="w-4 h-4 text-blue-800" />
              <span>{showPreview ? 'TUTUP PREVIEW KARTU' : 'PREVIEW KARTU'}</span>
            </button>

            <button
              type="button"
              disabled={targetStudents.length === 0 || isDownloadingPdf || isSyncingPasswords}
              onClick={handleDownloadPdf}
              className="px-5 py-2.5 rounded-xl bg-blue-900 hover:bg-blue-800 text-white font-bold text-xs shadow-md shadow-blue-900/20 transition-all flex items-center gap-2 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <Download className="w-4 h-4" />
              <span>
                {isDownloadingPdf
                  ? 'Membuat PDF A4...'
                  : `DOWNLOAD PDF (${targetStudents.length} Kartu)`}
              </span>
            </button>
          </div>

          {/* Interactive A4 2x4 Card Preview */}
          {showPreview && targetStudents.length > 0 && (
            <div className="space-y-3 pt-2 border-t border-slate-200">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-bold text-slate-800">
                  Pratinjau Lembar A4 — Halaman {safePreviewPage} dari {totalPages} ({previewSlice.length} Kartu)
                </div>
                {totalPages > 1 && (
                  <div className="flex items-center gap-1.5 text-xs">
                    <button
                      type="button"
                      disabled={safePreviewPage <= 1}
                      onClick={() => setPreviewPage(p => Math.max(1, p - 1))}
                      className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                      aria-label="Halaman sebelumnya"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <span className="px-2 font-bold text-slate-700">
                      {safePreviewPage} / {totalPages}
                    </span>
                    <button
                      type="button"
                      disabled={safePreviewPage >= totalPages}
                      onClick={() => setPreviewPage(p => Math.min(totalPages, p + 1))}
                      className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                      aria-label="Halaman berikutnya"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                )}
              </div>

              {/* Simulated A4 White Sheet */}
              <div className="bg-slate-100 p-3 sm:p-5 rounded-2xl border border-slate-200 overflow-x-auto">
                <div className="mx-auto bg-white border border-slate-300 shadow-sm p-4 sm:p-5 max-w-[740px]">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    {previewSlice.map(std => {
                      const pwInfo = getDisplayPasswordInfo(std);
                      return (
                        <div
                          key={std.id}
                          className="relative bg-white border border-slate-600 p-3 flex flex-col justify-between min-h-[195px] outline-1 outline-dashed outline-slate-400 outline-offset-2"
                        >
                          {/* Kop Kartu */}
                          <div>
                            <div className="flex items-center gap-2.5 pb-2 border-b-2 border-blue-900">
                              <img
                                src={SCHOOL_CARD_LOGO_URL}
                                alt="Logo SD Negeri Tanjungrejo 2"
                                className="w-11 h-11 object-contain shrink-0"
                              />
                              <div className="flex-1 text-center leading-tight">
                                <div className="text-[11px] font-black text-blue-900 tracking-wide">
                                  KARTU PESERTA UJIAN
                                </div>
                                <div className="text-[10px] font-bold text-slate-900 mt-0.5">
                                  SUMATIF AKHIR SEMESTER (SAS)
                                </div>
                                <div className="text-[10.5px] font-extrabold text-slate-800 mt-0.5">
                                  SD NEGERI TANJUNGREJO 2
                                </div>
                              </div>
                            </div>

                            {/* Identitas Siswa */}
                            <div className="mt-2.5 space-y-2 text-xs">
                              <div>
                                <div className="text-[9.5px] font-bold text-slate-500 uppercase tracking-wider">
                                  NAMA SISWA:
                                </div>
                                <div className="text-[12px] font-extrabold text-slate-900 leading-snug break-words">
                                  {toSafeText(std.name, '-')}
                                </div>
                              </div>

                              <div>
                                <div className="text-[9.5px] font-bold text-slate-500 uppercase tracking-wider">
                                  NIS:
                                </div>
                                <div className="text-[12px] font-mono font-bold text-slate-900">
                                  {toSafeText(std.nis, '').trim() || '-'}
                                </div>
                              </div>

                              <div>
                                <div className="text-[9.5px] font-bold text-slate-500 uppercase tracking-wider">
                                  PASSWORD:
                                </div>
                                <div className="mt-0.5 px-2 py-1 rounded bg-slate-50 border border-slate-300">
                                  {pwInfo.isRecoverable ? (
                                    <span className="text-[12px] font-mono font-bold text-slate-900">
                                      {toSafeText(pwInfo.text, '-')}
                                    </span>
                                  ) : (
                                    <span className="text-[10px] italic text-amber-700 font-medium">
                                      {toSafeText(pwInfo.text, '-')}
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="p-4 sm:px-6 border-t border-slate-100 bg-slate-50 flex items-center justify-end gap-3 shrink-0">
          <button
            type="button"
            disabled={isDownloadingPdf}
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-200/70 cursor-pointer"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
};
