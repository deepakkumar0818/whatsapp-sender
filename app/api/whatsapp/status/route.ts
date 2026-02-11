import { NextResponse } from 'next/server';

// Use 127.0.0.1 so Next.js can reach the WhatsApp server on Windows (localhost sometimes fails)
const WA_SERVER = process.env.WA_SERVER_URL || 'http://127.0.0.1:3001';

export async function GET() {
  try {
    const res = await fetch(`${WA_SERVER}/status`, {
      cache: 'no-store',
      headers: { 'Cache-Control': 'no-cache' },
    });
    const data = await res.json();
    return NextResponse.json(data);
  } catch (e) {
    return NextResponse.json(
      { ready: false, qrDataUrl: null, error: 'WhatsApp server unreachable. Is "npm run wa" running?' },
      { status: 503 }
    );
  }
}
