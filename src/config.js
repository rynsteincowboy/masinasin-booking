/** Works out the web address and email settings, and lists any required setting that is missing. */
export function readConfig(env, port) {
  const user = env.SMTP_USER?.trim(), host = env.SMTP_HOST?.trim() || 'smtp.gmail.com';
  // Google shows app passwords in groups of four, with spaces that aren't part of the password.
  const pass = host === 'smtp.gmail.com' ? env.SMTP_PASSWORD?.replace(/\s/g, '') : env.SMTP_PASSWORD;
  const from = env.MAIL_FROM || (user?.includes('@') ? `Masinasin Community Center <${user}>` : '');
  const baseUrl = env.BASE_URL || (env.FLY_APP_NAME ? `https://${env.FLY_APP_NAME}.fly.dev` : '');
  const required = { ADMIN_EMAILS: env.ADMIN_EMAILS?.trim(), SMTP_USER: user, SMTP_PASSWORD: pass, MAIL_FROM: from || !user, BASE_URL: baseUrl };
  return {
    baseUrl: (baseUrl || `http://localhost:${port}`).replace(/\/+$/, ''),
    from: from || 'Masinasin Community Center <bookings@localhost>',
    smtp: user && pass ? { host, port: 465, secure: true, auth: { user, pass } } : null,
    missing: Object.keys(required).filter(k => !required[k]),
  };
}
