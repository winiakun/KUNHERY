/**
 * Google Drive API Client Integration for CBT SDN TANJUNGREJO 2
 * Handles OAuth 2.0 access token caching, file validation, and upload to Google Drive
 */
import { auth, googleAuthProvider, signInWithPopup, GoogleAuthProvider } from './firebase';
import { getAdminAuthHeaders, getStoredAdminToken, extractErrorMessage } from './adminAuth';

// In-memory cache for Google OAuth Access Token (never stored in localStorage)
let cachedAccessToken: string | null = null;

export const setDriveAccessToken = (token: string | null) => {
  cachedAccessToken = token;
};

export const getDriveAccessToken = (): string | null => {
  return cachedAccessToken;
};

export const isDriveConnected = (): boolean => {
  return !!cachedAccessToken;
};

/**
 * Connects or refreshes administrator's Google Drive OAuth session
 */
export const connectGoogleDrive = async (): Promise<string> => {
  try {
    const result = await signInWithPopup(auth, googleAuthProvider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Gagal memperoleh token otorisasi Google Drive dari akun Google.');
    }
    cachedAccessToken = credential.accessToken;
    return cachedAccessToken;
  } catch (err: any) {
    if (err?.code === 'auth/popup-blocked') {
      throw new Error('Jendela pop-up Google diblokir oleh peramban (browser). Harap izinkan pop-up (Allow pop-ups) pada bilah alamat peramban Anda, lalu coba lagi.');
    }
    if (err?.code === 'auth/popup-closed-by-user' || err?.code === 'auth/cancelled-popup-request') {
      throw new Error('Jendela otorisasi Google Drive ditutup sebelum selesai.');
    }
    throw new Error(err.message || 'Gagal menghubungkan Google Drive');
  }
};

export interface DriveUploadResult {
  fileId: string;
  driveFileId: string;
  fileName: string;
  folderId: string;
  imageUrl: string;
  webViewLink?: string;
}

export interface QuestionImageUploadResult {
  fileId: string;
  fileName: string;
  mimeType: string;
  size: number;
  imageUrl: string;
}

const ALLOWED_IMAGE_MIMES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
const ALLOWED_IMAGE_EXTS = ['jpg', 'jpeg', 'png', 'webp'];
const MAX_IMAGE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB

const validateQuestionImageFile = (file: File) => {
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  const mime = (file.type || '').toLowerCase();

  if (!ALLOWED_IMAGE_MIMES.includes(mime) && !ALLOWED_IMAGE_EXTS.includes(ext)) {
    throw new Error('Format gambar tidak didukung. Harap pilih gambar dengan format JPG, JPEG, PNG, atau WEBP.');
  }

  if (file.size === 0) {
    throw new Error('File gambar kosong atau tidak valid.');
  }

  if (file.size > MAX_IMAGE_SIZE_BYTES) {
    const sizeMb = (file.size / (1024 * 1024)).toFixed(2);
    throw new Error(`Ukuran gambar terlalu besar (${sizeMb} MB). Maksimal ukuran gambar adalah 5 MB.`);
  }
};

const parseResponseSafely = async (response: Response): Promise<{
  isHtml: boolean;
  isJson: boolean;
  data: any;
  rawText: string;
}> => {
  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  const rawText = await response.text();
  const trimmed = rawText.trim();
  const looksLikeHtml =
    contentType.includes('text/html') ||
    trimmed.startsWith('<!') ||
    trimmed.toLowerCase().startsWith('<html');

  if (looksLikeHtml) {
    return { isHtml: true, isJson: false, data: null, rawText };
  }

  if (contentType.includes('application/json') || trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(rawText);
      return { isHtml: false, isJson: true, data: parsed, rawText };
    } catch {
      return { isHtml: false, isJson: false, data: null, rawText };
    }
  }

  return { isHtml: false, isJson: false, data: null, rawText };
};

/**
 * Fallback helper when app runs in static hosting without Node backend.
 * Compresses image safely into persistent Data URI so it remains viewable in editor & student exam.
 */
const compressImageToPersistentDataUrl = (file: File): Promise<{ dataUrl: string; mimeType: string }> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const originalDataUrl = reader.result as string;
      // Keep small images (< 280 KB) untouched to preserve crisp quality/transparency
      if (file.size <= 280 * 1024) {
        resolve({
          dataUrl: originalDataUrl,
          mimeType: file.type || 'image/png'
        });
        return;
      }

      const img = new Image();
      img.onload = () => {
        try {
          const maxDim = 1200;
          let { width, height } = img;
          if (width > maxDim || height > maxDim) {
            const ratio = Math.min(maxDim / width, maxDim / height);
            width = Math.max(1, Math.round(width * ratio));
            height = Math.max(1, Math.round(height * ratio));
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve({ dataUrl: originalDataUrl, mimeType: file.type || 'image/png' });
            return;
          }
          ctx.drawImage(img, 0, 0, width, height);
          const outputMime = file.type === 'image/webp' ? 'image/webp' : 'image/jpeg';
          const compressed = canvas.toDataURL(outputMime, 0.82);
          resolve({ dataUrl: compressed, mimeType: outputMime });
        } catch {
          resolve({ dataUrl: originalDataUrl, mimeType: file.type || 'image/png' });
        }
      };
      img.onerror = () => reject(new Error('Gagal memproses file gambar yang dipilih.'));
      img.src = originalDataUrl;
    };
    reader.onerror = () => reject(new Error('Gagal membaca file gambar dari perangkat Anda.'));
    reader.readAsDataURL(file);
  });
};

/**
 * Uploads a question image via multipart/form-data to /api/admin/upload-image.
 * Never throws JSON parse errors on HTML/non-JSON server responses.
 */
export const uploadQuestionImage = async (
  file: File,
  onProgress?: (status: string) => void
): Promise<QuestionImageUploadResult> => {
  validateQuestionImageFile(file);

  onProgress?.('Mengunggah gambar soal ke server...');

  const formData = new FormData();
  formData.append('image', file);
  formData.append('fileName', file.name);

  let response: Response;
  try {
    response = await fetch('/api/admin/upload-image', {
      method: 'POST',
      headers: getAdminAuthHeaders(),
      body: formData
    });
  } catch {
    throw new Error('Tidak dapat menghubungi server upload gambar. Periksa koneksi jaringan Anda dan coba lagi.');
  }

  const parsed = await parseResponseSafely(response);

  // If server returned HTML (e.g. static SPA fallback returning index.html), handle cleanly
  if (parsed.isHtml) {
    if (response.status === 200) {
      // Static-hosting fallback: keep upload working cleanly without HTML JSON error
      onProgress?.('Menyimpan gambar untuk soal ujian...');
      const { dataUrl, mimeType } = await compressImageToPersistentDataUrl(file);
      return {
        fileId: `cbt_img_${Date.now()}`,
        fileName: file.name,
        mimeType,
        size: file.size,
        imageUrl: dataUrl
      };
    }
    if (response.status === 404) {
      throw new Error('Endpoint upload gambar tidak ditemukan (404). Pastikan server backend berjalan dengan benar.');
    }
    if (response.status === 413) {
      throw new Error('Ukuran gambar melebihi batas maksimal yang diizinkan server (maksimal 5 MB).');
    }
    throw new Error(`Server mengembalikan respons HTML tidak terduga (HTTP ${response.status}). Silakan muat ulang halaman dan coba lagi.`);
  }

  if (!parsed.isJson || !parsed.data) {
    throw new Error(`Respons server tidak valid saat mengunggah gambar (HTTP ${response.status}).`);
  }

  if (!response.ok || !parsed.data.success) {
    throw new Error(extractErrorMessage(parsed.data?.error, `Gagal mengunggah gambar (HTTP ${response.status}).`));
  }

  if (!parsed.data.imageUrl) {
    throw new Error('Server tidak mengembalikan URL gambar yang valid.');
  }

  return {
    fileId: parsed.data.fileId || `cbt_img_${Date.now()}`,
    fileName: parsed.data.fileName || file.name,
    mimeType: parsed.data.mimeType || file.type || 'image/png',
    size: Number(parsed.data.size) || file.size,
    imageUrl: parsed.data.imageUrl
  };
};

/**
 * Validates and uploads a question illustration directly to Google Drive (folder: CBT_BANK_SOAL)
 */
export const uploadQuestionImageToDrive = async (
  file: File,
  onProgress?: (status: string) => void
): Promise<DriveUploadResult> => {
  // 1. Validate file format (JPG, JPEG, PNG, WEBP) and size (max 5 MB)
  validateQuestionImageFile(file);

  // 2. Ensure token is available
  let token = getDriveAccessToken();
  if (!token) {
    onProgress?.('Menghubungkan akun Google Drive administrator...');
    token = await connectGoogleDrive();
  }

  onProgress?.('Menyiapkan berkas gambar...');

  // Convert file to base64
  const base64Data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = reader.result as string;
      const base64 = res.split(',')[1] || '';
      resolve(base64);
    };
    reader.onerror = error => reject(error);
    reader.readAsDataURL(file);
  });

  onProgress?.('Mengunggah ke folder CBT_BANK_SOAL di Google Drive...');

  const performUpload = async (authToken: string) => {
    const adminToken = getStoredAdminToken();
    const res = await fetch('/api/admin/drive/upload-image', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
        ...(adminToken ? { 'X-Admin-Token': adminToken } : {})
      },
      body: JSON.stringify({
        fileName: file.name,
        mimeType: file.type || 'image/png',
        fileBase64: base64Data,
        fileSize: file.size
      })
    });

    return res;
  };

  let response = await performUpload(token);

  // If token expired, attempt refresh once
  if (response.status === 401) {
    onProgress?.('Memperbarui sesi Google Drive...');
    token = await connectGoogleDrive();
    response = await performUpload(token);
  }

  const parsed = await parseResponseSafely(response);
  if (parsed.isHtml || !parsed.isJson || !parsed.data) {
    throw new Error(`Server upload mengembalikan respons tidak valid (HTTP ${response.status}).`);
  }

  const data = parsed.data;
  if (!response.ok || !data.success) {
    throw new Error(extractErrorMessage(data?.error, 'Gagal mengunggah berkas ke Google Drive.'));
  }

  return {
    fileId: data.fileId,
    driveFileId: data.driveFileId || data.fileId,
    fileName: data.fileName || file.name,
    folderId: data.folderId,
    imageUrl: data.imageUrl,
    webViewLink: data.webViewLink
  };
};
