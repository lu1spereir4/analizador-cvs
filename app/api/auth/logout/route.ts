import { NextRequest, NextResponse } from 'next/server';
import { COOKIE_NAME } from '@/lib/auth/session';

export async function POST(req: NextRequest) {
  const accept = req.headers.get('accept') || '';
  const isBrowserNavigation = accept.includes('text/html');

  const res = isBrowserNavigation
    ? new NextResponse(null, { status: 303, headers: { Location: '/login' } })
    : NextResponse.json({ success: true });

  res.cookies.set({
    name: COOKIE_NAME,
    value: '',
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  });
  return res;
}
