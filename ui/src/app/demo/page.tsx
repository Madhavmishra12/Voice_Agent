import type { Metadata } from "next";

import DemoExperience from "./DemoExperience";

export const metadata: Metadata = {
  title: "Talk to Fcoused AI",
  description: "Try a one-minute conversation with the Fcoused AI voice agent.",
  robots: { index: false, follow: false },
};

export default function DemoPage() {
  return <DemoExperience />;
}
