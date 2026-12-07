import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  User,
  getAuth,
  onAuthStateChanged,
  signInWithPopup,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

export const DRIVE_SCOPES = ['https://www.googleapis.com/auth/drive'] as const;

const firebaseApp = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(firebaseApp);

const provider = new GoogleAuthProvider();
for (const scope of DRIVE_SCOPES) {
  provider.addScope(scope);
}

// In-memory token cache only (never stored in localStorage/sessionStorage)
let isSigningIn = false;
let cachedAccessToken: string | null = null;

export const initDriveAuth = (
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthFailure?: () => void
) => {
  return onAuthStateChanged(auth, async (user: User | null) => {
    if (user) {
      if (cachedAccessToken) {
        onAuthSuccess?.(user, cachedAccessToken);
      } else if (!isSigningIn) {
        cachedAccessToken = null;
        onAuthFailure?.();
      }
    } else {
      cachedAccessToken = null;
      onAuthFailure?.();
    }
  });
};

export const googleSignIn = async (): Promise<{ user: User; accessToken: string }> => {
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('ไม่ได้รับ Access Token จาก Google Auth');
    }
    cachedAccessToken = credential.accessToken;
    return { user: result.user, accessToken: cachedAccessToken };
  } finally {
    isSigningIn = false;
  }
};

export const getAccessToken = async (): Promise<string | null> => {
  return cachedAccessToken;
};

export const logoutDrive = async () => {
  await auth.signOut();
  cachedAccessToken = null;
};

export type DriveMediaFilter = 'all' | 'image' | 'video' | 'audio';

export interface DriveFileItem {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
  webViewLink?: string;
  thumbnailLink?: string;
  parents?: string[];
}

export function classifyDriveFile(file: DriveFileItem): 'image' | 'video' | 'audio' | 'other' {
  const mime = (file.mimeType || '').toLowerCase();
  const lowerName = (file.name || '').toLowerCase();

  if (
    mime.startsWith('image/') ||
    /\.(png|jpe?g|webp|bmp|gif|svg)$/i.test(lowerName)
  ) {
    return 'image';
  }
  if (
    mime.startsWith('video/') ||
    /\.(mp4|mov|webm|m4v|mkv)$/i.test(lowerName)
  ) {
    return 'video';
  }
  if (
    mime.startsWith('audio/') ||
    /\.(mp3|wav|flac|m4a|aac|ogg|opus|wma|aiff?)$/i.test(lowerName)
  ) {
    return 'audio';
  }
  return 'other';
}

function escapeDriveQueryLiteral(raw: string): string {
  return raw.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

async function ensureTokenOrThrow(explicitToken?: string | null): Promise<string> {
  const token = explicitToken ?? (await getAccessToken());
  if (!token) {
    throw new Error('AUTH_REQUIRED');
  }
  return token;
}

async function handleDriveApiError(res: Response): Promise<never> {
  if (res.status === 401) {
    cachedAccessToken = null;
    throw new Error('AUTH_REQUIRED');
  }
  let message = `Google Drive API Error (${res.status})`;
  try {
    const json = await res.json();
    if (json?.error?.message) {
      message = json.error.message;
    }
  } catch {
    // ignore parse failure
  }
  throw new Error(message);
}

export async function listDriveFiles(params: {
  search?: string;
  filter?: DriveMediaFilter;
  pageToken?: string;
  pageSize?: number;
  accessToken?: string | null;
}): Promise<{ files: DriveFileItem[]; nextPageToken?: string }> {
  const token = await ensureTokenOrThrow(params.accessToken);
  const clauses: string[] = [
    'trashed = false',
    "mimeType != 'application/vnd.google-apps.folder'",
  ];

  const trimmed = (params.search || '').trim();
  if (trimmed) {
    clauses.push(`name contains '${escapeDriveQueryLiteral(trimmed)}'`);
  }

  if (params.filter === 'image') {
    clauses.push("mimeType contains 'image/'");
  } else if (params.filter === 'video') {
    clauses.push("mimeType contains 'video/'");
  } else if (params.filter === 'audio') {
    clauses.push("mimeType contains 'audio/'");
  }

  const url = new URL('https://www.googleapis.com/drive/v3/files');
  url.searchParams.set('q', clauses.join(' and '));
  url.searchParams.set('orderBy', 'modifiedTime desc');
  url.searchParams.set('pageSize', String(params.pageSize ?? 30));
  url.searchParams.set(
    'fields',
    'nextPageToken,files(id,name,mimeType,size,modifiedTime,webViewLink,thumbnailLink,parents)'
  );
  if (params.pageToken) {
    url.searchParams.set('pageToken', params.pageToken);
  }

  const res = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!res.ok) {
    await handleDriveApiError(res);
  }

  const data = (await res.json()) as {
    files?: DriveFileItem[];
    nextPageToken?: string;
  };
  return {
    files: data.files ?? [],
    nextPageToken: data.nextPageToken,
  };
}

export async function findDriveFileByExactName(
  fileName: string,
  accessToken?: string | null
): Promise<DriveFileItem | null> {
  const token = await ensureTokenOrThrow(accessToken);
  const url = new URL('https://www.googleapis.com/drive/v3/files');
  url.searchParams.set(
    'q',
    `trashed = false and name = '${escapeDriveQueryLiteral(fileName)}'`
  );
  url.searchParams.set('pageSize', '1');
  url.searchParams.set('fields', 'files(id,name,mimeType,size,modifiedTime,webViewLink)');

  const res = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    await handleDriveApiError(res);
  }
  const data = (await res.json()) as { files?: DriveFileItem[] };
  return data.files?.[0] ?? null;
}

export async function downloadDriveFileAsFile(
  driveFile: DriveFileItem,
  accessToken?: string | null
): Promise<File> {
  const token = await ensureTokenOrThrow(accessToken);
  const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveFile.id)}?alt=media`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    await handleDriveApiError(res);
  }
  const blob = await res.blob();
  return new File([blob], driveFile.name, {
    type: driveFile.mimeType || blob.type || 'application/octet-stream',
  });
}

export async function uploadBlobToDrive(params: {
  blob: Blob;
  fileName: string;
  mimeType?: string;
  overwriteFileId?: string;
  accessToken?: string | null;
}): Promise<DriveFileItem> {
  const token = await ensureTokenOrThrow(params.accessToken);
  const contentType = params.mimeType || params.blob.type || 'application/octet-stream';

  const metadata: Record<string, string> = {
    name: params.fileName,
    mimeType: contentType,
  };

  const form = new FormData();
  form.append(
    'metadata',
    new Blob([JSON.stringify(metadata)], { type: 'application/json' })
  );
  form.append('file', params.blob, params.fileName);

  const isOverwrite = Boolean(params.overwriteFileId);
  const endpoint = isOverwrite
    ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(
        params.overwriteFileId!
      )}?uploadType=multipart&fields=id,name,mimeType,size,modifiedTime,webViewLink`
    : 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,size,modifiedTime,webViewLink';

  const res = await fetch(endpoint, {
    method: isOverwrite ? 'PATCH' : 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
    },
    body: form,
  });

  if (!res.ok) {
    await handleDriveApiError(res);
  }
  return (await res.json()) as DriveFileItem;
}

export async function renameDriveFile(
  fileId: string,
  newName: string,
  accessToken?: string | null
): Promise<DriveFileItem> {
  const token = await ensureTokenOrThrow(accessToken);
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=id,name,mimeType,size,modifiedTime,webViewLink`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ name: newName }),
    }
  );
  if (!res.ok) {
    await handleDriveApiError(res);
  }
  return (await res.json()) as DriveFileItem;
}

export async function deleteDriveFile(
  fileId: string,
  accessToken?: string | null
): Promise<void> {
  const token = await ensureTokenOrThrow(accessToken);
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    }
  );
  if (!res.ok) {
    await handleDriveApiError(res);
  }
}

export function formatDriveFileSize(sizeStr?: string): string {
  if (!sizeStr) return '—';
  const bytes = Number(sizeStr);
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
