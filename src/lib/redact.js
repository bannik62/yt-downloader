/**
 * Masquage des secrets avant log / affichage.
 */

const CREDS_IN_URL = /([a-z][a-z0-9+.-]*:\/\/)[^\s/@:]+(?::[^\s/@]*)?@/gi;
const SENSITIVE_PARAM = /([?&](?:token|key|password|pass|auth|sig|signature|api_key|apikey)=)[^&\s]*/gi;

const GOOGLEVIDEO_URL = /https?:\/\/[^\s"'<>]*googlevideo\.com[^\s"'<>]*/gi;

/** Masque `user:pass@` dans toutes les URL d'un texte (proxy, etc.) et les URL googlevideo entières. */
export function redactUrls(text) {
  return String(text ?? '')
    .replace(GOOGLEVIDEO_URL, '[url audio masquée]')
    .replace(CREDS_IN_URL, '$1***@')
    .replace(SENSITIVE_PARAM, '$1***');
}

/**
 * Masque les URL avec identifiants et les chaînes secrètes connues
 * (ex. chemin du fichier cookies temporaire).
 * @param {string} text
 * @param {string[]} [secrets]
 */
export function redactText(text, secrets = []) {
  let out = redactUrls(text);
  for (const s of secrets) {
    if (s) out = out.split(s).join('***');
  }
  return out;
}

/** Option `redact` du logger Fastify (pino). Les corps ne sont de toute façon pas loggés. */
export const loggerRedact = {
  paths: [
    'req.headers.cookie',
    'req.headers.authorization',
    'res.headers["set-cookie"]',
    'req.body',
    'body',
    'cookies'
  ],
  censor: '[masqué]'
};
