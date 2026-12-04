import { NextResponse } from 'next/server';
import { checkDatabaseReady } from '@/lib/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const ready = await checkDatabaseReady().catch(() => false);
  return NextResponse.json(
    { status: ready ? 'ok' : 'unavailable' },
    { status: ready ? 200 : 503, headers: { 'Cache-Control': 'no-store' } }
  );
}
