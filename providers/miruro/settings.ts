import { ProviderContext, SettingsField } from "../types";

// Keys are read back via providerContext.kvStore in stream.ts / an.ts.
export const getSettingsSchema = async function ({
  providerContext,
}: {
  providerContext: ProviderContext;
}): Promise<SettingsField[]> {
  void providerContext;
  return [
    {
      key: "autoSubtitles",
      type: "toggle",
      label: "Attach subtitles when available",
      description: "Attach subtitle tracks reported by the stream source (streams are adaptive HLS, so quality is chosen by the player)",
      defaultValue: true,
    },
    {
      key: "requestTimeoutSecs",
      type: "number",
      label: "Request Timeout (seconds)",
      description: "Maximum time to wait for Miruro/AniList API responses (stream sources use their own timeouts)",
      defaultValue: 20,
      min: 5,
      max: 60,
    },
  ];
};
