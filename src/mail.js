import nodemailer from 'nodemailer';

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

const footer = contact => 'Masinasin Community Center\n' + (contact
  ? `Questions or problems? Reply to this email, or write to ${contact.name ? `${contact.name} at ` : ''}${contact.address}.`
  : 'Please don\'t reply to this email, because nobody checks this inbox. For help, contact an administrator.');

/** Returns send({ to, subject, lines, button }). Without smtp settings, mail is printed instead (local use only). */
export function createMailer({ smtp, from, contact }) {
  const foot = footer(contact);
  const transport = smtp && nodemailer.createTransport(smtp);
  return async ({ to, subject, lines, button }) => {
    const text = [...lines, ...(button ? [`${button.label}: ${button.url}`] : []), foot].join('\n\n');
    if (!transport) return void console.log(`\n--- EMAIL (not sent) to ${to}\n${subject}\n\n${text}\n---`);
    const html = `<div style="font-family:Arial,sans-serif;font-size:16px;line-height:1.5;color:#2b2e33;max-width:520px">`
      + lines.map(l => `<p>${esc(l).replace(/\n/g, '<br>')}</p>`).join('')
      + (button ? `<p><a href="${esc(button.url)}" style="display:inline-block;background:#2f6b4a;color:#fff;padding:12px 20px;border-radius:6px;text-decoration:none;font-weight:bold">${esc(button.label)}</a></p><p style="font-size:13px;color:#666">If the button doesn't work, copy this link:<br>${esc(button.url)}</p>` : '')
      + `<p style="color:#666;font-size:14px">${esc(foot).replace(/\n/g, '<br>')}</p></div>`;
    await transport.sendMail({ from, to, replyTo: contact || undefined, subject, text, html });
  };
}
