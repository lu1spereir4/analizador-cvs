import { NextRequest, NextResponse } from 'next/server';
import { checkRequestAuth } from '@/lib/auth/session';

export async function GET(req: NextRequest) {
  const authed = await checkRequestAuth(req);
  return NextResponse.json({ authenticated: authed });
}
