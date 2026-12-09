import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { validAuthorizationId } from '@/lib/mcp/oauth-next';
import ConsentClient from './ConsentClient';

export const metadata: Metadata = {
  title: 'Authorize AI connection',
  description: 'Review and approve a secure AI connection to your EZFlow Pro workspace.',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

export default async function OAuthConsentPage({
  searchParams,
}: {
  searchParams: Promise<{ authorization_id?: string }>;
}) {
  const { authorization_id: authorizationId } = await searchParams;
  if (!validAuthorizationId(authorizationId)) redirect('/mcp?oauth=invalid');
  return <ConsentClient authorizationId={authorizationId} />;
}
