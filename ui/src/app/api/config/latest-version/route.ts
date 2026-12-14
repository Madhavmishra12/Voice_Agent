import { NextResponse } from "next/server";

// Update checks against the upstream (Dograh) container registry are disabled:
// this deployment is self-managed, so no external version lookup is made.
export async function GET() {
  return NextResponse.json({ latest: null }, { status: 200 });
}
