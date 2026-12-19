import { NextResponse, type NextRequest } from "next/server";
import { gate, Throttle } from "./lib/login-gate.ts";

// Every page sits behind the dashboard password (src/lib/login-gate.ts).
// Only /login stays open.
const throttle = new Throttle();

export async function proxy(request: NextRequest) {
  const answer = await gate(request, {
    password: process.env.DASHBOARD_PASSWORD,
    production: process.env.NODE_ENV === "production",
    throttle,
  });
  return answer ?? NextResponse.next();
}
