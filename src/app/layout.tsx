import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Portfel Inwestycje — Prywatny Tracker Portfela',
  description:
    'Osobisty tracker inwestycji XTB (PLN, USD, IKE): FIFO, TWR, XIRR, dywidendy, alokacja i estymacja PIT-38.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="pl" className="dark">
      <body className="min-h-screen bg-slate-950 text-slate-100 antialiased">{children}</body>
    </html>
  );
}
