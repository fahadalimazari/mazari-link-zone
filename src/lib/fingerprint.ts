export async function getBrowserSignalHash(): Promise<string> {
  try {
    const signals = [
      navigator.platform || '',
      navigator.language || '',
      Intl.DateTimeFormat().resolvedOptions().timeZone || '',
      `${window.screen?.width || 0}x${window.screen?.height || 0}x${window.screen?.colorDepth || 0}`,
      String(navigator.hardwareConcurrency || 0),
    ].join('|');

    if (window.crypto?.subtle) {
      const encoded = new TextEncoder().encode(signals);
      const digest = await window.crypto.subtle.digest('SHA-256', encoded);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
    return '';
  } catch {
    return '';
  }
}
