import { NextRequest, NextResponse } from 'next/server';

const WA_SERVER = process.env.WA_SERVER_URL || 'http://127.0.0.1:3001';

export async function GET(request: NextRequest) {
  const id = request.nextUrl.searchParams.get('id');
  if (!id) {
    return new NextResponse('Missing id', { status: 400 });
  }
  try {
    const res = await fetch(`${WA_SERVER}/media?id=${encodeURIComponent(id)}`, { cache: 'no-store' });
    if (!res.ok) {
      return new NextResponse('Not found', { status: 404 });
    }
    const contentType = res.headers.get('content-type') || 'application/octet-stream';
    const blob = await res.arrayBuffer();
    return new NextResponse(blob, {
      headers: {
        'Content-Type': contentType,
        'Cache-Control': 'private, max-age=3600',
      },
    });
  } catch {
    return new NextResponse('Server error', { status: 502 });
  }
}
