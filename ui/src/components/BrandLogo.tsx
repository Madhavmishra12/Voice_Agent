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
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={mark ? "/fcoused-logo.png" : "/fcoused-wordmark.png"}
      alt="Fcoused — Intelligence Amplified"
      className={cn("w-auto select-none object-contain", mark && "max-w-12", className)}
    />
  );
}
