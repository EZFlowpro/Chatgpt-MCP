import { NextRequest, NextResponse } from 'next/server';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { McpAccessError, requireMcpUser } from '@/lib/mcp/auth';
import {
  isAllowedMcpHost,
  isTrustedBrowserOrigin,
  MCP_RESOURCE_METADATA_URL,
  mcpCorsHeaders,
} from '@/lib/mcp/config';
import { createEzflowMcpServer } from '@/lib/mcp/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function responseWithCors(request: Request, response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(mcpCorsHeaders(request))) {
    if (typeof value === 'string') headers.set(key, value);
  }
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function unauthorized(request: Request) {
  return NextResponse.json({ error: 'invalid_token', error_description: 'A valid EZFlow MCP OAuth token is required.' }, {
    status: 401,
    headers: {
      ...mcpCorsHeaders(request),
      'WWW-Authenticate': `Bearer resource_metadata="${MCP_RESOURCE_METADATA_URL}", error="invalid_token"`,
    },
  });
}

function denied(request: Request, error: McpAccessError) {
  return NextResponse.json({
    error: error.code,
    error_description: error.message,
  }, {
    status: error.status,
    headers: {
      ...mcpCorsHeaders(request),
      ...(error.status === 503 ? { 'Retry-After': '30' } : {}),
      ...(error.code === 'subscription_required' ? {
        'WWW-Authenticate': `Bearer resource_metadata="${MCP_RESOURCE_METADATA_URL}", error="insufficient_scope", error_description="EZFlow Pro subscription required"`,
      } : {}),
    },
  });
}

async function resolveMcpContext(request: NextRequest) {
  try {
    const context = await requireMcpUser(request);
    return context ? { context } : { response: unauthorized(request) };
  } catch (error) {
    if (error instanceof McpAccessError) return { response: denied(request, error) };
    console.error('MCP authentication failed', error);
    return { response: NextResponse.json({
      error: 'authentication_unavailable',
      error_description: 'EZFlow could not verify this connection. Try again shortly.',
    }, { status: 503, headers: { ...mcpCorsHeaders(request), 'Retry-After': '30' } }) };
  }
}

function invalidBoundary(request: Request): NextResponse | null {
  if (!isAllowedMcpHost(request)) {
    return NextResponse.json({ error: 'Misdirected request.' }, {
      status: 421,
      headers: mcpCorsHeaders(request),
    });
  }
  if (!isTrustedBrowserOrigin(request)) {
    return NextResponse.json({ error: 'Untrusted request origin.' }, {
      status: 403,
      headers: mcpCorsHeaders(request),
    });
  }
  return null;
}

export function OPTIONS(request: NextRequest) {
  const boundary = invalidBoundary(request);
  if (boundary) return boundary;
  return new NextResponse(null, { status: 204, headers: mcpCorsHeaders(request) });
}

export async function POST(request: NextRequest) {
  const boundary = invalidBoundary(request);
  if (boundary) return boundary;
  const access = await resolveMcpContext(request);
  if ('response' in access) return access.response;
  const { context } = access;

  const server = createEzflowMcpServer(context);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });

  try {
    await server.connect(transport);
    const response = await transport.handleRequest(request);
    return responseWithCors(request, response);
  } catch (error) {
    console.error('MCP request failed', error);
    return NextResponse.json({
      jsonrpc: '2.0',
      error: { code: -32603, message: 'Internal server error' },
      id: null,
    }, { status: 500, headers: mcpCorsHeaders(request) });
  }
}

async function rejectSessionMethod(request: NextRequest) {
  const boundary = invalidBoundary(request);
  if (boundary) return boundary;
  const access = await resolveMcpContext(request);
  if ('response' in access) return access.response;
  return NextResponse.json({
    jsonrpc: '2.0',
    error: { code: -32000, message: 'This stateless MCP endpoint accepts POST requests only.' },
    id: null,
  }, { status: 405, headers: { ...mcpCorsHeaders(request), Allow: 'POST, OPTIONS' } });
}

export const GET = rejectSessionMethod;
export const DELETE = rejectSessionMethod;
