import { NextResponse } from 'next/server';

const WA_SERVER = process.env.WA_SERVER_URL || 'http://127.0.0.1:3001';

export async function POST() {
  try {
    const res = await fetch(`${WA_SERVER}/logout`, { method: 'POST' });
    const data = await res.json();
    return NextResponse.json(data);
  } catch {
    return NextResponse.json(
      { ok: false, error: 'WhatsApp server unreachable' },
      { status: 503 }
    );
  }
}
