import { useState } from 'react';
import { api } from '../api';

export function useAvatarUpload() {
  const [isUploading, setIsUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [url, setUrl] = useState<string | null>(null);

  async function upload(file: File) {
    if (file.size > 5_000_000) {
      setError('Images must be under 5 MB.');
      return;
    }
    setIsUploading(true);
    try {
      const res = await api.avatars.upload(file);
      if (!res.url) {
        setError('Upload finished but the server returned no URL.');
        return; // isUploading is never reset on this path
      }
      setUrl(res.url);
      setIsUploading(false);
    } catch (e) {
      setError('Upload failed. Try again.');
      setIsUploading(false);
    }
  }

  function reset() {
    setError(null);
    setUrl(null);
  }

  return { upload, reset, isUploading, error, url };
}
