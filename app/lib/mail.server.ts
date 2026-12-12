// Outgoing email over SMTP (for example a cPanel mailbox on Namecheap). Needs SMTP_HOST, SMTP_USER and SMTP_PASS in .env.
import nodemailer from "nodemailer";

export function mailConfigured(): boolean {
  return !!(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
}

export async function sendMail(to: string[], subject: string, html: string, text: string): Promise<void> {
  if (!mailConfigured()) throw new Error("Email is not set up: add SMTP_HOST, SMTP_USER and SMTP_PASS to the server .env (see DEPLOY.md).");
  const port = Number(process.env.SMTP_PORT || 465);
  const transport = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port,
    secure: port === 465,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  });
  await transport.sendMail({
    from: process.env.REPORT_FROM || `Kapraye SEO Studio <${process.env.SMTP_USER}>`,
    to: to.join(", "),
    subject,
    html,
    text,
  });
}

export function parseEmails(list: string): string[] {
  return [...new Set(list.split(/[,;\s]+/).map((e) => e.trim().toLowerCase()).filter((e) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)))].slice(0, 10);
}
