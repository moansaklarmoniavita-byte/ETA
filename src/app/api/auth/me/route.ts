import { NextResponse } from "next/server";
import { getSessionUser, hasAnyUsers } from "@/lib/auth";

export async function GET() {
  const anyUsers = await hasAnyUsers();
  const user = anyUsers ? await getSessionUser() : null;
  return NextResponse.json({ needsSetup: !anyUsers, user });
}
