import React, { useState, useRef, useEffect } from 'react';
import {
  Bold,
  Italic,
  Underline,
  Strikethrough,
  Superscript,
  Subscript,
  List,
  ListOrdered,
  AlignLeft,
  AlignCenter,
  AlignRight,
  AlignJustify,
  Image as ImageIcon,
  Link as LinkIcon,
  Code,
  Sigma,
  Eraser,
  Highlighter,
  ChevronDown,
  X,
  Trash2,
  Maximize2,
  Minimize2,
  Check,
  AlertCircle,
  Upload
} from 'lucide-react';
import { uploadQuestionImage } from '../../lib/drive';
import { extractErrorMessage } from '../../lib/adminAuth';

interface RichTextEditorProps {
  value: string;
  onChange: (val: string) => void;
  placeholder?: string;
  minHeight?: string;
  compact?: boolean;
}

export const RichTextEditor: React.FC<RichTextEditorProps> = ({
  value,
  onChange,
  placeholder = 'Ketikkan teks di sini...',
  minHeight = '140px',
  compact = false
}) => {
  const editorRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const savedSelectionRef = useRef<Range | null>(null);

  const [isHtmlMode, setIsHtmlMode] = useState(false);
  const [showMathPicker, setShowMathPicker] = useState(false);
  const [showColorPicker, setShowColorPicker] = useState(false);
  const [showSizePicker, setShowSizePicker] = useState(false);
  const [selectedFontSize, setSelectedFontSize] = useState('14');

  // Google Drive upload states
  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState('');
  const [uploadError, setUploadError] = useState<string | null>(null);

  // Active selected image for Microsoft Word-like formatting (alignment, resizing, deletion)
  const [activeImage, setActiveImage] = useState<{
    element: HTMLImageElement;
    wrapper: HTMLElement;
    align: 'left' | 'center' | 'right';
    width: string;
  } | null>(null);

  // Sync value from props to editor innerHTML when content changes externally
  useEffect(() => {
    if (editorRef.current && !isHtmlMode) {
      if (document.activeElement !== editorRef.current) {
        if (editorRef.current.innerHTML !== (value || '')) {
          editorRef.current.innerHTML = value || '';
        }
      }
    }
  }, [value, isHtmlMode]);

  // Highlight active selected image with visual outline
  useEffect(() => {
    if (activeImage?.element) {
      activeImage.element.style.outline = '3px solid #2563eb';
      activeImage.element.style.outlineOffset = '3px';
      return () => {
        if (activeImage?.element) {
          activeImage.element.style.outline = 'none';
        }
      };
    }
  }, [activeImage]);

  const handleInput = () => {
    if (editorRef.current) {
      const html = editorRef.current.innerHTML;
      onChange(html === '<br>' ? '' : html);
    }
  };

  // Selection preservation helpers
  const saveSelection = () => {
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && editorRef.current) {
      const range = sel.getRangeAt(0);
      if (editorRef.current.contains(range.commonAncestorContainer)) {
        savedSelectionRef.current = range.cloneRange();
      }
    }
  };

  const restoreSelection = () => {
    if (savedSelectionRef.current && editorRef.current) {
      editorRef.current.focus();
      const sel = window.getSelection();
      if (sel) {
        sel.removeAllRanges();
        sel.addRange(savedSelectionRef.current);
      }
    } else if (editorRef.current) {
      editorRef.current.focus();
    }
  };

  const executeCmd = (command: string, arg: string | undefined = undefined) => {
    if (editorRef.current) {
      editorRef.current.focus();
    }
    document.execCommand(command, false, arg);
    handleInput();
  };

  const handleInsertHtml = (htmlContent: string) => {
    if (editorRef.current) {
      editorRef.current.focus();
    }
    document.execCommand('insertHTML', false, htmlContent);
    handleInput();
  };

  const handleClearFormat = () => {
    executeCmd('removeFormat');
  };

  /**
   * Click handler for Insert Image button on toolbar
   * Opens local file selector directly and uploads via persistent backend storage
   */
  const handleImageButtonClick = () => {
    saveSelection();
    setUploadError(null);
    fileInputRef.current?.click();
  };

  /**
   * Handle file chosen from computer / laptop
   */
  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Reset input value so selecting the same file triggers onChange again
    e.target.value = '';

    setUploadError(null);
    setIsUploading(true);
    setUploadProgress('Mengunggah gambar soal ke server...');

    try {
      const result = await uploadQuestionImage(file, (msg) => {
        setUploadProgress(msg);
      });

      const imageId = 'cbt_img_' + Date.now();
      const safeFileName = result.fileName.replace(/["<>]/g, '');
      const imgHtml = `<div id="${imageId}_box" class="cbt-editor-img-box" style="text-align: center; margin: 14px 0; clear: both;" contenteditable="false"><img id="${imageId}" src="${result.imageUrl}" data-file-id="${result.fileId}" alt="${safeFileName || 'Gambar Soal'}" class="cbt-question-img" style="max-width: 100%; max-height: 380px; width: auto; border-radius: 8px; border: 1px solid #cbd5e1; display: inline-block; cursor: pointer; transition: all 0.2s;" /></div><p><br></p>`;

      if (isHtmlMode) {
        onChange((value || '') + imgHtml);
      } else {
        restoreSelection();

        let inserted = false;
        try {
          if (typeof document.queryCommandSupported === 'function' && document.queryCommandSupported('insertHTML')) {
            inserted = document.execCommand('insertHTML', false, imgHtml);
          }
        } catch {
          inserted = false;
        }

        if (!inserted && editorRef.current) {
          const temp = document.createElement('div');
          temp.innerHTML = imgHtml;
          const sel = window.getSelection();
          if (sel && sel.rangeCount > 0 && editorRef.current.contains(sel.getRangeAt(0).commonAncestorContainer)) {
            const range = sel.getRangeAt(0);
            range.deleteContents();
            const frag = document.createDocumentFragment();
            while (temp.firstChild) {
              frag.appendChild(temp.firstChild);
            }
            range.insertNode(frag);
          } else {
            while (temp.firstChild) {
              editorRef.current.appendChild(temp.firstChild);
            }
          }
        }

        handleInput();
      }
    } catch (err: any) {
      console.error('Image upload error:', err);
      setUploadError(extractErrorMessage(err, 'Gagal mengunggah gambar soal. Silakan coba lagi.'));
    } finally {
      setIsUploading(false);
      setUploadProgress('');
    }
  };

  /**
   * Detect clicks inside editor to handle image selection and Word-like controls
   */
  const handleEditorClick = (e: React.MouseEvent<HTMLDivElement>) => {
    saveSelection();
    const target = e.target as HTMLElement;

    if (target.tagName.toLowerCase() === 'img') {
      const img = target as HTMLImageElement;
      const box = (img.closest('.cbt-editor-img-box') as HTMLElement) || (img.parentElement as HTMLElement);
      const align = (box.style.textAlign || 'center') as 'left' | 'center' | 'right';
      const width = img.style.maxWidth || '100%';

      setActiveImage({
        element: img,
        wrapper: box,
        align,
        width
      });
      return;
    }

    // Deselect if clicked outside image
    if (!target.closest('.cbt-img-toolbar')) {
      setActiveImage(null);
    }
  };

  /**
   * Word-like Image alignment (Left, Center, Right)
   */
  const handleSetImageAlignment = (align: 'left' | 'center' | 'right') => {
    if (!activeImage) return;
    activeImage.wrapper.style.textAlign = align;
    activeImage.element.style.display = 'inline-block';
    if (align === 'left') {
      activeImage.element.style.margin = '4px 0';
    } else if (align === 'center') {
      activeImage.element.style.margin = '4px auto';
    } else if (align === 'right') {
      activeImage.element.style.margin = '4px 0';
    }
    setActiveImage(prev => prev ? { ...prev, align } : null);
    handleInput();
  };

  /**
   * Word-like Image resizing (25%, 50%, 75%, 100%)
   */
  const handleSetImageSize = (sizeStr: string) => {
    if (!activeImage) return;
    activeImage.element.style.maxWidth = sizeStr;
    activeImage.element.style.width = sizeStr === '100%' ? 'auto' : sizeStr;
    setActiveImage(prev => prev ? { ...prev, width: sizeStr } : null);
    handleInput();
  };

  /**
   * Word-like Delete Image from editor
   */
  const handleDeleteImage = () => {
    if (!activeImage) return;
    activeImage.wrapper.remove();
    setActiveImage(null);
    handleInput();
  };

  const mathSymbols = [
    { label: '×', insert: ' × ' },
    { label: '÷', insert: ' ÷ ' },
    { label: '±', insert: ' ± ' },
    { label: 'π', insert: 'π' },
    { label: '√x', insert: '√(' },
    { label: 'x²', insert: '<sup>2</sup>' },
    { label: 'x³', insert: '<sup>3</sup>' },
    { label: 'xₙ', insert: '<sub>n</sub>' },
    { label: 'a/b', insert: '<sup>a</sup>/<sub>b</sub>' },
    { label: '≤', insert: ' ≤ ' },
    { label: '≥', insert: ' ≥ ' },
    { label: '≠', insert: ' ≠ ' },
    { label: '≈', insert: ' ≈ ' },
    { label: '°', insert: '°' },
    { label: '∞', insert: '∞' },
    { label: 'α', insert: 'α' },
    { label: 'β', insert: 'β' },
    { label: 'θ', insert: 'θ' },
    { label: 'Δ', insert: 'Δ' },
    { label: '∑', insert: '∑' },
    { label: '½', insert: '½' },
    { label: '¼', insert: '¼' },
    { label: '¾', insert: '¾' }
  ];

  const colors = [
    { name: 'Hitam', hex: '#0f172a' },
    { name: 'Biru', hex: '#1d4ed8' },
    { name: 'Merah', hex: '#dc2626' },
    { name: 'Hijau', hex: '#16a34a' },
    { name: 'Ungu', hex: '#7c3aed' },
    { name: 'Kuning Gelap', hex: '#d97706' }
  ];

  return (
    <div className="w-full rounded-2xl border border-slate-300/80 bg-white shadow-2xs overflow-hidden transition-all focus-within:border-blue-600 focus-within:ring-3 focus-within:ring-blue-100 relative">
      {/* Hidden file input for Insert Picture */}
      <input
        type="file"
        ref={fileInputRef}
        accept="image/jpeg,image/png,image/jpg,image/webp"
        className="hidden"
        onChange={handleFileChange}
      />

      {/* Visual Toolbar - Formatted per reference screenshot */}
      <div className="bg-slate-50/90 border-b border-slate-200/90 px-2 py-1.5 flex flex-wrap items-center gap-1 text-slate-700 select-none">
        {/* Basic Text Formats: Bold, Italic, Underline */}
        <div className="flex items-center gap-0.5 bg-white p-0.5 rounded-lg border border-slate-200/80 shadow-3xs">
          <button
            type="button"
            onClick={() => executeCmd('bold')}
            className="w-7 h-7 rounded flex items-center justify-center hover:bg-slate-100 hover:text-blue-900 transition-colors font-bold text-xs cursor-pointer"
            title="Tebal (Bold / Ctrl+B)"
          >
            <Bold className="w-3.5 h-3.5 stroke-[2.5]" />
          </button>
          <button
            type="button"
            onClick={() => executeCmd('italic')}
            className="w-7 h-7 rounded flex items-center justify-center hover:bg-slate-100 hover:text-blue-900 transition-colors italic text-xs cursor-pointer"
            title="Miring (Italic / Ctrl+I)"
          >
            <Italic className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => executeCmd('underline')}
            className="w-7 h-7 rounded flex items-center justify-center hover:bg-slate-100 hover:text-blue-900 transition-colors underline text-xs cursor-pointer"
            title="Garis Bawah (Underline / Ctrl+U)"
          >
            <Underline className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Highlighter & Clear Format */}
        <div className="flex items-center gap-0.5 bg-white p-0.5 rounded-lg border border-slate-200/80 shadow-3xs">
          <button
            type="button"
            onClick={() => {
              handleInsertHtml('<mark style="background-color: #fef08a; padding: 2px 4px; border-radius: 3px;">');
            }}
            className="w-7 h-7 rounded flex items-center justify-center hover:bg-amber-100 text-amber-700 transition-colors cursor-pointer"
            title="Stabilo / Sorot Kuning"
          >
            <Highlighter className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleClearFormat}
            className="w-7 h-7 rounded flex items-center justify-center hover:bg-slate-100 hover:text-rose-600 transition-colors cursor-pointer"
            title="Hapus Format (Clear Format)"
          >
            <Eraser className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Font Size Dropdown */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setShowSizePicker(!showSizePicker)}
            className="h-7 px-2 bg-white rounded-lg border border-slate-200/80 text-xs font-semibold flex items-center gap-1 hover:bg-slate-50 cursor-pointer shadow-3xs"
            title="Ukuran Huruf"
          >
            <span>{selectedFontSize}</span>
            <ChevronDown className="w-3 h-3 text-slate-400" />
          </button>
          {showSizePicker && (
            <div className="absolute top-full left-0 mt-1 bg-white border border-slate-200 rounded-xl shadow-lg p-1 z-30 min-w-[70px]">
              {['12', '14', '16', '18', '20', '24'].map(size => (
                <button
                  key={size}
                  type="button"
                  onClick={() => {
                    setSelectedFontSize(size);
                    executeCmd('fontSize', size === '12' ? '2' : size === '14' ? '3' : size === '16' ? '4' : size === '18' ? '5' : '6');
                    setShowSizePicker(false);
                  }}
                  className="w-full text-left px-2.5 py-1 text-xs rounded-lg hover:bg-blue-50 hover:text-blue-900 cursor-pointer font-medium"
                >
                  {size} px
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Strikethrough, Superscript, Subscript */}
        <div className="flex items-center gap-0.5 bg-white p-0.5 rounded-lg border border-slate-200/80 shadow-3xs">
          <button
            type="button"
            onClick={() => executeCmd('strikeThrough')}
            className="w-7 h-7 rounded flex items-center justify-center hover:bg-slate-100 hover:text-blue-900 transition-colors text-xs cursor-pointer font-mono"
            title="Coret Teks (Strikethrough)"
          >
            <Strikethrough className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => executeCmd('superscript')}
            className="w-7 h-7 rounded flex items-center justify-center hover:bg-slate-100 hover:text-blue-900 transition-colors text-xs cursor-pointer"
            title="Pangkat / Superscript (X²)"
          >
            <Superscript className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => executeCmd('subscript')}
            className="w-7 h-7 rounded flex items-center justify-center hover:bg-slate-100 hover:text-blue-900 transition-colors text-xs cursor-pointer"
            title="Indeks / Subscript (X₁)"
          >
            <Subscript className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Lists & Alignment */}
        <div className="flex items-center gap-0.5 bg-white p-0.5 rounded-lg border border-slate-200/80 shadow-3xs">
          <button
            type="button"
            onClick={() => executeCmd('insertUnorderedList')}
            className="w-7 h-7 rounded flex items-center justify-center hover:bg-slate-100 hover:text-blue-900 transition-colors cursor-pointer"
            title="Daftar Poin (Bullet List)"
          >
            <List className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => executeCmd('insertOrderedList')}
            className="w-7 h-7 rounded flex items-center justify-center hover:bg-slate-100 hover:text-blue-900 transition-colors cursor-pointer"
            title="Daftar Nomor (Numbered List)"
          >
            <ListOrdered className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => executeCmd('justifyLeft')}
            className="w-7 h-7 rounded flex items-center justify-center hover:bg-slate-100 hover:text-blue-900 transition-colors cursor-pointer"
            title="Rata Kiri"
          >
            <AlignLeft className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => executeCmd('justifyCenter')}
            className="w-7 h-7 rounded flex items-center justify-center hover:bg-slate-100 hover:text-blue-900 transition-colors cursor-pointer"
            title="Rata Tengah"
          >
            <AlignCenter className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => executeCmd('justifyRight')}
            className="w-7 h-7 rounded flex items-center justify-center hover:bg-slate-100 hover:text-blue-900 transition-colors cursor-pointer"
            title="Rata Kanan"
          >
            <AlignRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Media: Image (Google Drive Word-like), Link, Code, Math Symbols */}
        <div className="flex items-center gap-0.5 bg-white p-0.5 rounded-lg border border-slate-200/80 shadow-3xs">
          {/* INSERT IMAGE BUTTON: Word-like Insert Picture */}
          <button
            type="button"
            onClick={handleImageButtonClick}
            disabled={isUploading}
            className="px-2 h-7 rounded flex items-center gap-1 hover:bg-blue-50 text-blue-700 transition-colors cursor-pointer font-semibold text-xs disabled:opacity-50"
            title="Sisipkan Gambar Soal (JPG, PNG, WEBP)"
          >
            {isUploading ? (
              <div className="w-3.5 h-3.5 border-2 border-blue-600 border-t-transparent rounded-full animate-spin" />
            ) : (
              <ImageIcon className="w-3.5 h-3.5" />
            )}
            <span className="hidden md:inline text-[11px]">Gambar</span>
          </button>

          <button
            type="button"
            onClick={() => {
              const url = prompt('Masukkan URL tautan:');
              if (url) executeCmd('createLink', url);
            }}
            className="w-7 h-7 rounded flex items-center justify-center hover:bg-slate-100 hover:text-blue-900 transition-colors cursor-pointer"
            title="Sisipkan Tautan (Link)"
          >
            <LinkIcon className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => handleInsertHtml('<code style="background-color: #f1f5f9; padding: 2px 6px; border-radius: 4px; font-family: monospace;">')}
            className="px-1.5 h-7 rounded flex items-center justify-center hover:bg-slate-100 hover:text-blue-900 transition-colors text-[11px] font-mono cursor-pointer"
            title="Kode Format"
          >
            &lt;/&gt; Code
          </button>
        </div>

        {/* Math Symbols Picker Button */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setShowMathPicker(!showMathPicker)}
            className="h-7 px-2 bg-white rounded-lg border border-slate-200/80 text-xs font-bold flex items-center gap-1 hover:bg-purple-50 text-purple-800 cursor-pointer shadow-3xs"
            title="Simbol & Rumus Matematika (Σ)"
          >
            <Sigma className="w-3.5 h-3.5 text-purple-700" />
            <span className="hidden sm:inline">Simbol</span>
          </button>

          {showMathPicker && (
            <div className="absolute top-full left-0 mt-1 bg-white border border-slate-200 rounded-2xl shadow-xl p-3 z-30 w-72 grid grid-cols-6 gap-1 animate-in fade-in-50">
              <div className="col-span-6 flex justify-between items-center pb-2 border-b border-slate-100 mb-1">
                <span className="text-xs font-bold text-slate-800">Pilih Simbol Matematika</span>
                <button
                  type="button"
                  onClick={() => setShowMathPicker(false)}
                  className="text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              {mathSymbols.map((item, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => {
                    handleInsertHtml(item.insert);
                    setShowMathPicker(false);
                  }}
                  className="h-8 rounded-lg bg-slate-50 hover:bg-blue-100 hover:text-blue-900 border border-slate-200 font-bold text-xs flex items-center justify-center transition-colors cursor-pointer"
                >
                  {item.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Color Picker Button */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setShowColorPicker(!showColorPicker)}
            className="w-7 h-7 bg-white rounded-lg border border-slate-200/80 flex items-center justify-center hover:bg-slate-100 cursor-pointer shadow-3xs"
            title="Warna Teks"
          >
            <span className="font-serif font-black text-xs text-blue-950 border-b-2 border-red-500 pb-0.5">A</span>
          </button>
          {showColorPicker && (
            <div className="absolute top-full left-0 mt-1 bg-white border border-slate-200 rounded-xl shadow-lg p-2 z-30 flex gap-1.5">
              {colors.map(c => (
                <button
                  key={c.hex}
                  type="button"
                  onClick={() => {
                    executeCmd('foreColor', c.hex);
                    setShowColorPicker(false);
                  }}
                  className="w-6 h-6 rounded-full border border-slate-300 hover:scale-110 transition-transform cursor-pointer"
                  style={{ backgroundColor: c.hex }}
                  title={c.name}
                />
              ))}
            </div>
          )}
        </div>

        {/* HTML Source Toggle */}
        <div className="ml-auto">
          <button
            type="button"
            onClick={() => setIsHtmlMode(!isHtmlMode)}
            className={`px-2 h-7 rounded-lg text-xs font-mono font-bold transition-colors flex items-center gap-1 cursor-pointer border ${
              isHtmlMode
                ? 'bg-blue-900 text-white border-blue-950 shadow-xs'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100 shadow-3xs'
            }`}
            title="Tampilkan Kode HTML Asli"
          >
            <span>&lt;/&gt;</span>
            <span className="text-[10px] hidden sm:inline">{isHtmlMode ? 'Visual' : 'HTML'}</span>
          </button>
        </div>
      </div>

      {/* Floating Microsoft Word-like Image Formatting Bar (Align, Resize, Delete) */}
      {activeImage && (
        <div className="cbt-img-toolbar bg-blue-900 text-white px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs shadow-md border-b border-blue-950 animate-in slide-in-from-top-1">
          <div className="flex items-center gap-2">
            <span className="font-bold flex items-center gap-1 text-[11px] text-blue-200">
              <ImageIcon className="w-3.5 h-3.5" />
              <span>Format Gambar:</span>
            </span>

            {/* Alignment Controls */}
            <div className="flex items-center gap-0.5 bg-blue-800/80 p-0.5 rounded-md">
              <button
                type="button"
                onClick={() => handleSetImageAlignment('left')}
                className={`p-1 rounded hover:bg-blue-700 ${activeImage.align === 'left' ? 'bg-blue-600 text-white' : 'text-blue-200'}`}
                title="Rata Kiri"
              >
                <AlignLeft className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => handleSetImageAlignment('center')}
                className={`p-1 rounded hover:bg-blue-700 ${activeImage.align === 'center' ? 'bg-blue-600 text-white' : 'text-blue-200'}`}
                title="Rata Tengah"
              >
                <AlignCenter className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => handleSetImageAlignment('right')}
                className={`p-1 rounded hover:bg-blue-700 ${activeImage.align === 'right' ? 'bg-blue-600 text-white' : 'text-blue-200'}`}
                title="Rata Kanan"
              >
                <AlignRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Resize Controls (Word-like presets) */}
            <div className="flex items-center gap-1 bg-blue-800/80 px-1 py-0.5 rounded-md text-[11px]">
              <span className="text-blue-300 text-[10px]">Ukuran:</span>
              {[
                { label: '25%', val: '25%' },
                { label: '50%', val: '50%' },
                { label: '75%', val: '75%' },
                { label: '100%', val: '100%' }
              ].map(s => (
                <button
                  key={s.val}
                  type="button"
                  onClick={() => handleSetImageSize(s.val)}
                  className={`px-1.5 py-0.5 rounded font-mono ${activeImage.width === s.val ? 'bg-blue-600 text-white font-bold' : 'text-blue-200 hover:bg-blue-700'}`}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleDeleteImage}
              className="px-2 py-0.5 rounded bg-rose-600 hover:bg-rose-700 text-white font-bold text-[11px] flex items-center gap-1 transition-colors"
              title="Hapus gambar ini dari editor"
            >
              <Trash2 className="w-3 h-3" />
              <span>Hapus Gambar</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveImage(null)}
              className="text-blue-300 hover:text-white p-0.5"
              title="Tutup Panel Format"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Uploading Progress Overlay */}
      {isUploading && (
        <div className="bg-blue-50 border-b border-blue-200 px-3 py-2 flex items-center gap-2 text-xs text-blue-900 font-semibold animate-in fade-in">
          <div className="w-4 h-4 border-2 border-blue-600 border-t-transparent rounded-full animate-spin shrink-0" />
          <span className="flex-1">{uploadProgress || 'Mengunggah gambar soal...'}</span>
        </div>
      )}

      {/* Upload Error Banner */}
      {uploadError && (
        <div className="bg-rose-50 border-b border-rose-200 p-2.5 text-xs text-rose-800 flex items-start gap-2 animate-in fade-in">
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
          <div className="flex-1 space-y-1">
            <p className="font-semibold">{extractErrorMessage(uploadError, 'Gagal mengunggah gambar.')}</p>
          </div>
          <button
            type="button"
            onClick={() => setUploadError(null)}
            className="text-rose-500 hover:text-rose-700 p-1"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Editor Body */}
      {isHtmlMode ? (
        <textarea
          value={value}
          onChange={e => onChange(e.target.value)}
          placeholder="Tuliskan kode HTML langsung di sini..."
          style={{ minHeight }}
          className="w-full p-4 font-mono text-xs text-slate-900 bg-slate-900/5 focus:outline-none resize-y leading-relaxed"
        />
      ) : (
        <div
          ref={editorRef}
          contentEditable
          onInput={handleInput}
          onBlur={() => {
            saveSelection();
            handleInput();
          }}
          onClick={handleEditorClick}
          onKeyUp={saveSelection}
          onMouseUp={saveSelection}
          style={{ minHeight }}
          className="p-4 focus:outline-none text-sm text-slate-900 leading-relaxed font-normal bg-white overflow-auto empty:before:content-[attr(data-placeholder)] empty:before:text-slate-400 empty:before:cursor-text"
          data-placeholder={placeholder}
        />
      )}

      {/* Resizer Handle Bar matching screenshot (horizontal drag grip lines) */}
      <div className="h-2 bg-slate-100/90 border-t border-slate-200/80 flex items-center justify-center cursor-ns-resize select-none">
        <div className="w-8 h-1 flex flex-col justify-between">
          <div className="w-full h-[1px] bg-slate-400" />
          <div className="w-full h-[1px] bg-slate-400" />
          <div className="w-full h-[1px] bg-slate-400" />
        </div>
      </div>
    </div>
  );
};
