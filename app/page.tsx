import { redirect } from 'next/navigation';
import { isAuthenticated } from '@/lib/auth/session';

export default async function HomePage() {
  const authed = await isAuthenticated();
  if (!authed) {
    redirect('/login');
  }
  redirect('/jobs');
}
