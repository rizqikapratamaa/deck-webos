import { CSRF_HEADER, CSRF_HEADER_VALUE, type ApiErrorBody } from '@deck/shared';
import { ApiError, enc, friendlyMessage } from './client';

/**
 * Streaming upload with progress (ADR-0006): raw body via XMLHttpRequest (fetch has no
 * upload progress). The server writes a temp file and renames it into place.
 */
export function uploadFile(
  dir: string,
  file: Blob,
  name: string,
  o: {
    overwrite?: boolean;
    onProgress?: (sent: number, total: number) => void;
    signal?: AbortSignal;
  } = {},
): Promise<{ path: string; bytes: number }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(
      'POST',
      `/api/fs/upload?path=${enc(dir)}&name=${enc(name)}&overwrite=${o.overwrite ? '1' : '0'}`,
    );
    xhr.setRequestHeader(CSRF_HEADER, CSRF_HEADER_VALUE);
    xhr.setRequestHeader('content-type', 'application/octet-stream');
    xhr.upload.onprogress = (e) =>
      o.onProgress?.(e.loaded, e.lengthComputable ? e.total : file.size);
    xhr.onload = () => {
      let body: Partial<ApiErrorBody> & { path?: string; bytes?: number } = {};
      try {
        body = JSON.parse(xhr.responseText) as typeof body;
      } catch {
        /* ignore */
      }
      if (xhr.status >= 200 && xhr.status < 300)
        resolve({ path: body.path ?? '', bytes: body.bytes ?? 0 });
      else
        reject(
          new ApiError(xhr.status, body.error ?? 'error', friendlyMessage(xhr.status, body), body),
        );
    };
    xhr.onerror = () => reject(new ApiError(0, 'network', 'Upload failed: connection lost.'));
    xhr.onabort = () => reject(new DOMException('Upload cancelled', 'AbortError'));
    o.signal?.addEventListener('abort', () => xhr.abort(), { once: true });
    xhr.send(file);
  });
}
