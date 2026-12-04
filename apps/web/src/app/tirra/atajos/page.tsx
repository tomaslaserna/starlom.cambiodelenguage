import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { requireStaffSession } from '@/lib/auth';
import { isCapturePilot } from '@/lib/tirra-capture-domain';
import { ShortcutSetup } from './shortcut-setup';
export const metadata = { title: 'Siri y Atajos · LA TIRRA', robots: { index: false, follow: false } };
export default async function ShortcutSetupPage() {
  await connection();
  const session = await requireStaffSession();
  if (!isCapturePilot(session)) notFound();
  return <ShortcutSetup displayName={session.displayName} />;
}
