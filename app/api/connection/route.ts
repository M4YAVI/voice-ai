import { RoomConfiguration } from '@livekit/protocol';
import { AccessToken } from 'livekit-server-sdk';
import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type ConnectionRequestBody = {
  room_name?: string;
  participant_name?: string;
  participant_identity?: string;
  participant_metadata?: string;
  participant_attributes?: Record<string, string>;
  room_config?: Parameters<typeof RoomConfiguration.fromJson>[0];
  agentName?: string;
};

async function createToken(body: ConnectionRequestBody = {}) {
  const apiKey = process.env.LIVEKIT_API_KEY!;
  const apiSecret = process.env.LIVEKIT_API_SECRET!;
  const serverUrl = process.env.LIVEKIT_PUBLIC_URL || process.env.LIVEKIT_URL!;
  const roomName = body.room_name || 'default-room';
  const participantIdentity = body.participant_identity || `user-${crypto.randomUUID()}`;
  const participantName = body.participant_name || participantIdentity;

  if (!apiKey || !apiSecret || !serverUrl) {
    console.error('Missing LiveKit credentials:', { apiKey: !!apiKey, apiSecret: !!apiSecret, serverUrl });
    throw new Error('Missing LiveKit credentials');
  }

  if (body.agentName) {
    console.log(`[Connection] Requesting agent: ${body.agentName} for room: ${roomName}`);
  }

  const at = new AccessToken(apiKey, apiSecret, {
    identity: participantIdentity,
    name: participantName,
    metadata: body.participant_metadata,
    attributes: body.participant_attributes,
  });

  at.addGrant({
    roomJoin: true,
    room: roomName,
    canPublish: true,
    canSubscribe: true,
    canPublishData: true,
  });

  if (body.room_config) {
    at.roomConfig = RoomConfiguration.fromJson(body.room_config);
  }

  return {
    server_url: serverUrl,
    participant_token: await at.toJwt(),
  };
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 200 });
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as ConnectionRequestBody;
    const data = await createToken(body);
    return NextResponse.json(data);
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: 'Token error' }, { status: 500 });
  }
}

export async function GET() {
  try {
    const data = await createToken();
    return NextResponse.json(data);
  } catch {
    return NextResponse.json({ error: 'Token error' }, { status: 500 });
  }
}
