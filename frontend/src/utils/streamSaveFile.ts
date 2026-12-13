import { getAuthHeaders } from "../api/config";

interface WritableFileStreamLike {
  write(chunk: Uint8Array): Promise<void>;
  close(): Promise<void>;
  abort?(reason?: unknown): Promise<void>;
}

interface FileSystemFileHandleLike {
  name: string;
  createWritable(): Promise<WritableFileStreamLike>;
}

interface WindowWithFilePicker extends Window {
  showSaveFilePicker?: (options?: {
    suggestedName?: string;
    types?: Array<{
      description?: string;
      accept: Record<string, string[]>;
    }>;
  }) => Promise<FileSystemFileHandleLike>;
}

export interface StreamSaveResult {
  status: "saved" | "cancelled";
  filename: string;
  bytesWritten: number;
}

async function readErrorMessage(response: Response): Promise<string> {
  const contentType = response.headers.get("content-type") ?? "";
  try {
    if (contentType.includes("application/json")) {
      const data = (await response.json()) as { message?: string };
      if (data.message) return data.message;
    } else {
      const text = (await response.text()).trim();
      if (text) return text.slice(0, 240);
    }
  } catch {
    // ignore parse errors
  }
  return `Download failed (HTTP ${response.status}).`;
}

/**
 * Prompts the user with the native OS "Save As" dialog (Chrome/Edge File System Access API),
 * then streams the remote response directly to the chosen file on disk with live byte progress
 * and clean AbortController cancellation. Never navigates away from the app on errors.
 */
export async function streamSaveFile(options: {
  url: string;
  suggestedName: string;
  method?: "GET" | "POST";
  body?: string;
  contentType?: string;
  signal?: AbortSignal;
  onProgress?: (bytesWritten: number) => void;
}): Promise<StreamSaveResult> {
  const win = window as WindowWithFilePicker;
  const fetchHeaders: Record<string, string> = {
    ...getAuthHeaders(),
  };
  if (options.contentType) {
    fetchHeaders["Content-Type"] = options.contentType;
  }

  if (typeof win.showSaveFilePicker === "function") {
    let handle: FileSystemFileHandleLike;
    try {
      handle = await win.showSaveFilePicker({
        suggestedName: options.suggestedName,
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return {
          status: "cancelled",
          filename: options.suggestedName,
          bytesWritten: 0,
        };
      }
      throw err;
    }

    const response = await fetch(options.url, {
      method: options.method ?? "GET",
      headers: fetchHeaders,
      body: options.body,
      signal: options.signal,
    });

    if (!response.ok || !response.body) {
      throw new Error(await readErrorMessage(response));
    }

    const writable = await handle.createWritable();
    const reader = response.body.getReader();
    let bytesWritten = 0;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          await writable.write(value);
          bytesWritten += value.byteLength;
          options.onProgress?.(bytesWritten);
        }
      }
      await writable.close();
      return {
        status: "saved",
        filename: handle.name || options.suggestedName,
        bytesWritten,
      };
    } catch (err) {
      await reader.cancel().catch(() => undefined);
      await writable.abort?.().catch(() => undefined);
      if (err instanceof DOMException && err.name === "AbortError") {
        return {
          status: "cancelled",
          filename: handle.name || options.suggestedName,
          bytesWritten,
        };
      }
      throw err;
    }
  }

  // Fallback for browsers without File System Access API (e.g. Firefox/Safari)
  const response = await fetch(options.url, {
    method: options.method ?? "GET",
    headers: fetchHeaders,
    body: options.body,
    signal: options.signal,
  });

  if (!response.ok || !response.body) {
    throw new Error(await readErrorMessage(response));
  }

  const reader = response.body.getReader();
  const chunks: BlobPart[] = [];
  let bytesWritten = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength));
      bytesWritten += value.byteLength;
      options.onProgress?.(bytesWritten);
    }
  }

  const blob = new Blob(chunks);
  const blobUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = blobUrl;
  link.download = options.suggestedName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(blobUrl);

  return {
    status: "saved",
    filename: options.suggestedName,
    bytesWritten,
  };
}
