import { LiveKitRoom, VideoConference } from "@livekit/components-react";
import "@livekit/components-styles";

interface Props {
  serverUrl: string;
  token: string;
  onConnected: () => void;
  onLeave: () => void;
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
      onDisconnected={onLeave}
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
