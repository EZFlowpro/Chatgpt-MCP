import { NextResponse } from 'next/server';
import { mcpProtectedResourceMetadata } from '@/lib/mcp/metadata';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET() {
  return NextResponse.json(mcpProtectedResourceMetadata(), {
    headers: { 'Cache-Control': 'public, max-age=300, stale-while-revalidate=300' },
  });
}
