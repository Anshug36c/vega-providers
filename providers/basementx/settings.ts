import { ProviderContext, SettingsField } from "../types";

// Keys are read back via providerContext.kvStore in stream.ts / fl.ts.
export const getSettingsSchema = async function ({
  providerContext,
}: {
  providerContext: ProviderContext;
}): Promise<SettingsField[]> {
  void providerContext;
  return [
    {
      key: "preferredQuality",
      type: "select",
      label: "Preferred Quality",
      description: "Quality moved to the top of the server list (also used for Quick Download)",
      options: [
        { label: "Auto (Best Available)", value: "auto" },
        { label: "2160p (4K)", value: "2160" },
        { label: "1080p Full HD", value: "1080" },
        { label: "720p HD", value: "720" },
        { label: "480p SD", value: "480" },
        { label: "360p SD", value: "360" },
      ],
      defaultValue: "auto",
    },
    {
      key: "allowedResolutions",
      type: "multiselect",
      label: "Allowed Resolutions",
      description: "Only show streams in these resolutions (ignored if it would hide every stream)",
      options: [
        { label: "4K (2160p)", value: "2160" },
        { label: "1080p Full HD", value: "1080" },
        { label: "720p HD", value: "720" },
        { label: "480p SD", value: "480" },
        { label: "360p SD", value: "360" },
        { label: "240p Low", value: "240" },
      ],
      defaultValue: ["2160", "1080", "720", "480", "360"],
    },
    {
      key: "autoSubtitles",
      type: "toggle",
      label: "Attach subtitles when available",
      description: "Attach subtitle tracks reported by the source",
      defaultValue: true,
    },
    {
      key: "requestTimeoutSecs",
      type: "number",
      label: "Request Timeout (seconds)",
      description: "Maximum time to wait for basementx.pro API responses (stream sources use their own timeouts)",
      defaultValue: 20,
      min: 5,
      max: 60,
    },
  ];
};
