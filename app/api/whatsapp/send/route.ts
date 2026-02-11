import { NextRequest, NextResponse } from 'next/server';

const WA_SERVER = process.env.WA_SERVER_URL || 'http://127.0.0.1:3001';

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { number, message } = body;
    if (!number || typeof message !== 'string') {
      return NextResponse.json(
        { ok: false, error: 'number and message required' },
        { status: 400 }
      );
    }
    const res = await fetch(`${WA_SERVER}/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ number: String(number), message }),
    });
    const data = await res.json();
    if (!res.ok) {
      return NextResponse.json(data, { status: res.status });
    }
    return NextResponse.json(data);
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: 'Failed to send' },
      { status: 500 }
    );
  }
}
