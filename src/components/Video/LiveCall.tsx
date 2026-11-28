import { LiveKitRoom, VideoConference } from "@livekit/components-react";
import { DisconnectReason } from "livekit-client";
import "@livekit/components-styles";

interface Props {
  serverUrl: string;
  token: string;
  onConnected: () => void;
  /** notice: set when the call ended for a reason the person should know about */
  onLeave: (notice?: string) => void;
  onError: (message: string) => void;
}

/**
 * LiveKit's ready-made call screen: videos, mute/camera buttons, screen share, chat, leave.
 * Kept in its own file so the video library only downloads when a call starts.
 */
export default function LiveCall({ serverUrl, token, onConnected, onLeave, onError }: Props) {
  return (
    <LiveKitRoom
      serverUrl={serverUrl}
      token={token}
      connect
      video
      audio
      data-lk-theme="default"
      style={{ height: "100%" }}
      onConnected={onConnected}
      onDisconnected={(reason) => {
        if (reason === DisconnectReason.DUPLICATE_IDENTITY) {
          onLeave(
            "You joined this call on another device or tab, so you were moved there. Each person can be in a call once."
          );
        } else if (reason === DisconnectReason.PARTICIPANT_REMOVED) {
          onLeave("The doctor ended your part of the call.");
        } else {
          onLeave();
        }
      }}
      onError={(e) => onError(e.message || "The call ran into a problem. Try joining again.")}
      onMediaDeviceFailure={() =>
        onError(
          "We couldn't use your camera or microphone. Allow them in your browser settings, then rejoin. You can still hear the doctor."
        )
      }
    >
      <VideoConference />
    </LiveKitRoom>
  );
}
