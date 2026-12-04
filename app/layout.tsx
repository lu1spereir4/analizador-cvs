import type { Metadata } from 'next';
import './globals.css';
import AppNavbar, { AppFooter } from '@/components/layout/AppNavbar';

export const metadata: Metadata = {
  title: 'TalentRank AI — Evaluación Curricular & Entrevistas 360°',
  description:
    'Plataforma ejecutiva de selección inteligente para 200–500 CVs y entrevistas STAR con Scoring Determinista auditado',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="es">
      <body className="min-h-screen flex flex-col text-slate-900">
        <AppNavbar />

        <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8">
          {children}
        </main>

        <AppFooter />
      </body>
    </html>
  );
}
