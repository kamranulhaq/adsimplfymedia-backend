import nodemailer from "nodemailer";

const { SMTP_HOST, SMTP_PORT = "587", SMTP_USER, SMTP_PASS, LEADS_TO, LEADS_FROM } = process.env;

const transport = SMTP_HOST
  ? nodemailer.createTransport({
      host: SMTP_HOST,
      port: Number(SMTP_PORT),
      secure: Number(SMTP_PORT) === 465,
      auth: SMTP_USER ? { user: SMTP_USER, pass: SMTP_PASS } : undefined,
    })
  : null;

export const emailEnabled = Boolean(transport && LEADS_TO);

const rows = (lead) =>
  [
    ["Name", lead.name],
    ["Email", lead.email],
    ["Phone / WhatsApp", lead.phone],
    ["Company", lead.company || "-"],
    ["Service", lead.service],
    ["Budget", lead.budget || "-"],
    ["Sent from", lead.page || "-"],
  ]
    .map(([k, v]) => `${k}: ${v}`)
    .join("\n");

/** Emails the lead when SMTP is configured (the caller saves it to the database first). */
export async function emailLead(lead) {
  if (!emailEnabled) return;
  await transport.sendMail({
    from: LEADS_FROM || SMTP_USER,
    to: LEADS_TO,
    replyTo: `"${lead.name.replace(/"/g, "")}" <${lead.email}>`,
    subject: `New enquiry: ${lead.service} (${lead.name})`,
    text: `${rows(lead)}\n\nProject details:\n${lead.details}\n`,
  });
}
