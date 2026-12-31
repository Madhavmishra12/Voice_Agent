import { cn } from "@/lib/utils";

// Shared Fcoused branding. The full supplied wordmark is used by default;
// compact placements can keep the existing compact mark.
export function BrandLogo({
  className,
  mark = false,
}: {
  className?: string;
  mark?: boolean;
}) {
  const base = mark ? "/fcoused-logo" : "/fcoused-wordmark";
  const classes = cn("w-auto select-none object-contain", mark && "max-w-12", className);
  // The supplied artwork has a white tagline, so the light theme uses a copy
  // whose tagline is near-black (public/*-light.png).
  return (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={`${base}-light.png`} alt="Fcoused — Intelligence Amplified" className={cn(classes, "dark:hidden")} />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={`${base}.png`} alt="" aria-hidden className={cn(classes, "hidden dark:block")} />
    </>
  );
}
