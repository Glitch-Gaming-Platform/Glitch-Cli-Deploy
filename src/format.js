export function redactToken(token) {
  if (!token) {
    return '';
  }

  if (token.length <= 12) {
    return '[redacted]';
  }

  return `${token.slice(0, 6)}...${token.slice(-4)}`;
}

export function formatBytes(bytes) {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = Number(bytes);
  let unit = 0;

  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }

  return `${value.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`;
}

export function normalizeApiUrl(url) {
  return String(url || '').replace(/\/+$/, '');
}
