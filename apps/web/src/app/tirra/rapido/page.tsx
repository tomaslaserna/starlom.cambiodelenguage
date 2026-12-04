import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { requireStaffSession } from '@/lib/auth';
import { isCapturePilot } from '@/lib/tirra-capture-domain';
import { QuickCapture } from './quick-capture';

export const metadata={title:'Nota rápida · LA TIRRA',robots:{index:false,follow:false}};
export default async function QuickCapturePage(){
  await connection();const session=await requireStaffSession();
  if(!isCapturePilot(session))notFound();
  return <QuickCapture displayName={session.displayName} />;
}
