const YT_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be'
]);

/**
 * Valide une URL YouTube (http/https, hôte autorisé, sans identifiants).
 * @param {unknown} input
 * @returns {{ ok: true, url: string } | { ok: false, error: string }}
 */
export function validateYoutubeUrl(input) {
  if (typeof input !== 'string' || !input.trim()) {
    return { ok: false, error: 'URL manquante' };
  }
  const raw = input.trim();
  if (raw.length > 2000) return { ok: false, error: 'URL trop longue' };
  let u;
  try {
    u = new URL(raw);
  } catch {
    return { ok: false, error: 'URL invalide' };
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') {
    return { ok: false, error: 'URL invalide (http/https attendu)' };
  }
  if (u.username || u.password) {
    return { ok: false, error: 'URL avec identifiants refusée' };
  }
  if (!YT_HOSTS.has(u.hostname.toLowerCase())) {
    return { ok: false, error: "Ce n'est pas une URL YouTube" };
  }
  return { ok: true, url: u.toString() };
}
