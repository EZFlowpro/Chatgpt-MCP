// Serves the app-directory domain-verification token. The value is meant to be
// publicly readable at this exact well-known path on the MCP hostname.
const CHALLENGE_TOKEN = 'mk-0ZsbrJkOUVDcfvIFuj9Ihvm7As2hGGOduhs7xl9M';

export function GET() {
  return new Response(CHALLENGE_TOKEN, {
    status: 200,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=300',
    },
  });
}
