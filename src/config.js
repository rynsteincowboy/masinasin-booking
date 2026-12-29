/** Works out the web address and email settings, and lists any required setting that is missing. */
export function readConfig(env, port) {
  const user = env.SMTP_USER?.trim();
  const yahoo = /@(yahoo\.[a-z.]+|ymail\.com|rocketmail\.com)$/i.test(user || '');
  const host = env.SMTP_HOST?.trim() || (yahoo ? 'smtp.mail.yahoo.com' : 'smtp.gmail.com');
  // Google and Yahoo can show app passwords in groups of four, with spaces that aren't part of the password.
  const pass = ['smtp.gmail.com', 'smtp.mail.yahoo.com'].includes(host) ? env.SMTP_PASSWORD?.replace(/\s/g, '') : env.SMTP_PASSWORD;
  const from = env.MAIL_FROM || (user?.includes('@') ? `Masinasin Community Center <${user}>` : '');
  // Who members can write to for help, shown in each email: "Name <email>" or just the email.
  const [, name = '', address] = env.CONTACT?.trim().match(/^(?:([^<>]*?)\s*<)?([^\s<>@]+@[^\s<>@]+\.[^\s<>@]+)>?$/) || [];
  const baseUrl = env.BASE_URL || (env.FLY_APP_NAME ? `https://${env.FLY_APP_NAME}.fly.dev` : '');
  const required = { ADMIN_EMAILS: env.ADMIN_EMAILS?.trim(), SMTP_USER: user, SMTP_PASSWORD: pass, MAIL_FROM: from || !user, BASE_URL: baseUrl };
  return {
    baseUrl: (baseUrl || `http://localhost:${port}`).replace(/\/+$/, ''),
    from: from || 'Masinasin Community Center <bookings@localhost>',
    smtp: user && pass ? { host, port: 465, secure: true, auth: { user, pass } } : null,
    contact: address ? { name, address } : null,
    missing: [...Object.keys(required).filter(k => !required[k]), ...(env.CONTACT?.trim() && !address ? ['CONTACT (not a valid email address)'] : [])],
  };
}
