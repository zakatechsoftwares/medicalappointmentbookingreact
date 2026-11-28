// Video consultations on LiveKit (https://livekit.io).
//
// LiveKit rooms appear automatically when the first person joins, so nothing has to be
// created when a booking is made. All this server does is sign a short-lived access token
// for one person and one room. Tokens are signed here with the API secret: no network call.
import { AccessToken } from "livekit-server-sdk";

/**
 * @param {{ url?: string, apiKey?: string, apiSecret?: string }} options
 * Returns null unless all three are set: video consultations are then switched off.
 */
export function createVideoService({ url, apiKey, apiSecret } = {}) {
  if (!url || !apiKey || !apiSecret) return null;

  return {
    serverUrl: url,

    /** Room name for a booking: stable, and unguessable without the appointment's UUID */
    roomNameFor(appointmentId) {
      return `sh-${appointmentId.replace(/-/g, "")}`;
    },

    /**
     * Token for one person in one room, valid until `expiresAt` (Date).
     * The doctor's token can admin the room (mute or remove participants).
     */
    async createToken({ roomName, identity, name, isHost, expiresAt }) {
      const ttlSeconds = Math.max(60, Math.floor((expiresAt.getTime() - Date.now()) / 1000));
      const token = new AccessToken(apiKey, apiSecret, { identity, name, ttl: ttlSeconds });
      token.addGrant({
        room: roomName,
        roomJoin: true,
        canPublish: true,
        canSubscribe: true,
        canPublishData: true, // in-call chat
        roomAdmin: Boolean(isHost),
        roomRecord: false,
      });
      return token.toJwt();
    },
  };
}
