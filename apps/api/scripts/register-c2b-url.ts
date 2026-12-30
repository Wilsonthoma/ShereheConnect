import 'dotenv/config';

async function main() {
  const baseUrl = process.env.MPESA_ENVIRONMENT === 'production'
    ? 'https://api.safaricom.co.ke'
    : 'https://sandbox.safaricom.co.ke';
  const key = process.env.MPESA_CONSUMER_KEY!;
  const secret = process.env.MPESA_CONSUMER_SECRET!;
  const auth = Buffer.from(`${key}:${secret}`).toString('base64');
  const tokenResponse = await fetch(`${baseUrl}/oauth/v1/generate?grant_type=client_credentials`, {
    headers: { Authorization: `Basic ${auth}` },
  });
  const token = (await tokenResponse.json()) as { access_token: string };
  const domain = process.env.API_URL || '';
  const response = await fetch(`${baseUrl}/mpesa/c2b/v2/registerurl`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token.access_token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ShortCode: process.env.MPESA_SHORTCODE,
      ResponseType: 'Completed',
      ConfirmationURL: `${domain}/payments/c2b/confirmation`,
      ValidationURL: `${domain}/payments/c2b/validation`,
    }),
  });
  console.log(await response.text());
}

main().catch((error) => { console.error(error); process.exit(1); });
