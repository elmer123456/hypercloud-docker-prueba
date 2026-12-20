import { env } from '../config.js';

export async function sendSecurityCode(to: string, code: string, purpose: 'admin setup' | 'admin sign-in' | 'login') {
  if (!env.RESEND_API_KEY || !env.MAIL_FROM) {
    throw new Error('EMAIL_DELIVERY_NOT_CONFIGURED');
  }
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: env.MAIL_FROM,
      to: [to],
      subject: `Hyper Cloud · código de ${purpose}`,
      text: `Tu código de verificación de ${purpose} es ${code}. Vence en 10 minutos. Si no lo solicitaste, ignora este mensaje.`,
    }),
  });
  if (!response.ok) throw new Error('EMAIL_DELIVERY_FAILED');
}