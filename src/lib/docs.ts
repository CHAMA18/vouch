import { api } from './api';

// Opens a short-lived, watermarked preview in a new tab. The server logs every link
// creation, preview and file read. Call this directly from a click handler so the
// browser treats the tab as user-initiated.
export async function openDocument(docId: number, requestRef?: string): Promise<void> {
  const popup = window.open('about:blank', '_blank', 'noopener,noreferrer');
  try {
    const data = await api<{ url: string }>(`/api/documents/${docId}/download-link`, { method: 'POST' });
    const url = requestRef ? `${data.url}?ref=${encodeURIComponent(requestRef)}` : data.url;
    if (popup) popup.location.href = url;
    else window.location.assign(url);
  } catch (error) {
    popup?.close();
    throw error;
  }
}
