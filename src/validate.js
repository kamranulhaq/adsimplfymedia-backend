// Same rules as the website's form, enforced again on the server.
const LIMITS = { name: 120, email: 200, phone: 40, company: 160, service: 120, budget: 120, details: 5000, page: 200 };

export function cleanLead(body) {
  const v = {};
  for (const [k, max] of Object.entries(LIMITS)) {
    v[k] = typeof body?.[k] === "string" ? body[k].trim().slice(0, max) : "";
  }
  return v;
}

export function validateLead(v) {
  const errors = {};
  if (!v.name) errors.name = "Please enter your name.";
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v.email)) errors.email = "Enter a valid email address.";
  if (v.phone.replace(/\D/g, "").length < 8) errors.phone = "Enter a phone or WhatsApp number.";
  if (!v.service) errors.service = "Choose a service.";
  if (v.details.length < 10) errors.details = "Tell us a little about the project (at least 10 characters).";
  return errors;
}
