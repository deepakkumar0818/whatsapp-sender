import { NextResponse } from 'next/server';

const WA_SERVER = process.env.WA_SERVER_URL || 'http://127.0.0.1:3001';

export async function GET() {
  try {
    const res = await fetch(`${WA_SERVER}/messages`, { cache: 'no-store' });
    const data = await res.json();
    return NextResponse.json(data);
  } catch {
    return NextResponse.json(
      { messages: [], error: 'WhatsApp server unreachable' },
      { status: 503 }
    );
  }
}
