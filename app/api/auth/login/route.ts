import { NextRequest, NextResponse } from 'next/server';
import { checkPassword, createSessionToken, COOKIE_NAME } from '@/lib/auth/session';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { password } = body;

    if (!password || typeof password !== 'string') {
      return NextResponse.json({ error: 'Password is required' }, { status: 400 });
    }

    if (!checkPassword(password)) {
      return NextResponse.json({ error: 'Contraseña incorrecta' }, { status: 401 });
    }

    const token = await createSessionToken();
    const res = NextResponse.json({ success: true, message: 'Autenticado con éxito' });

    res.cookies.set({
      name: COOKIE_NAME,
      value: token,
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: 30 * 24 * 60 * 60, // 30 days
    });

    return res;
  } catch (err: unknown) {
    console.error('Login error:', err);
    return NextResponse.json({ error: 'Error interno de autenticación' }, { status: 500 });
  }
}
