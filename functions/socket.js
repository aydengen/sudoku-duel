export async function onRequest({ request, env }) {
  const url = new URL(request.url);
  if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return new Response('WebSocket required', { status: 426 });
  if (request.headers.get('Origin') !== url.origin) return new Response('Forbidden', { status: 403 });
  const code = url.searchParams.get('room') || '';
  if (!/^[A-HJ-NP-Z2-9]{6}$/.test(code)) return new Response('Invalid room', { status: 400 });
  const room = env.ROOMS.get(env.ROOMS.idFromName(code));
  return room.fetch(request);
}
