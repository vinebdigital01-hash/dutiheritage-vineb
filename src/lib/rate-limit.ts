import { logSystemEvent } from "./logger";
import { NextResponse } from "next/server";

type RateLimitConfig = {
  limit: number;
  windowMs: number;
};

const rateLimitMap = new Map<string, { count: number; resetTime: number }>();

function pruneExpired(now: number) {
  if (rateLimitMap.size < 500) return;
  for (const [key, value] of rateLimitMap.entries()) {
    if (now > value.resetTime) rateLimitMap.delete(key);
  }
}

function extractClientIp(req: Request): string {
  const forwarded = req.headers?.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  return (
    req.headers?.get("x-real-ip")?.trim() ||
    req.headers?.get("cf-connecting-ip")?.trim() ||
    "unknown-ip"
  );
}

export function applyRateLimit(req: Request, config: RateLimitConfig, identifier: string = "") {
  const ip = extractClientIp(req);
  let pathname = "";
  try {
    pathname = new URL(req.url).pathname;
  } catch {
    pathname = req.url || "unknown-path";
  }

  const key = `${pathname}_${ip}_${identifier}`;
  const now = Date.now();
  pruneExpired(now);

  const record = rateLimitMap.get(key);

  if (!record || now > record.resetTime) {
    rateLimitMap.set(key, { count: 1, resetTime: now + config.windowMs });
    return null;
  }

  if (record.count >= config.limit) {
    logSystemEvent({
      level: "warning",
      source: "rate_limiter",
      message: `Rate limit exceeded: ${config.limit} requests per ${config.windowMs}ms`,
      path: pathname,
      ip: ip,
    }).catch(() => {});
    const retryAfterSec = Math.max(1, Math.ceil((record.resetTime - now) / 1000));
    return NextResponse.json(
      { error: "Too many requests, please try again later." },
      { status: 429, headers: { "Retry-After": String(retryAfterSec) } }
    );
  }

  record.count += 1;
  return null;
}
