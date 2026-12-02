import type { Metadata } from "next";

export const pwaMetadata = {
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Starlim",
  },
} satisfies Pick<Metadata, "manifest" | "appleWebApp">;
