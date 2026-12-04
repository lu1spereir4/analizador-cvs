import { cookies } from 'next/headers';
import { NextRequest } from 'next/server';
import {
  COOKIE_NAME,
  createSessionToken,
  verifySessionToken,
  checkPassword,
} from './token';

export async function isAuthenticated(): Promise<boolean> {
  const cookieStore = await cookies();
  const token = cookieStore.get(COOKIE_NAME)?.value;
  return verifySessionToken(token);
}

export async function checkRequestAuth(req: NextRequest): Promise<boolean> {
  const token = req.cookies.get(COOKIE_NAME)?.value;
  return verifySessionToken(token);
}

export { COOKIE_NAME, createSessionToken, verifySessionToken, checkPassword };
