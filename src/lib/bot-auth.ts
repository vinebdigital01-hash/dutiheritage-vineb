import crypto from "crypto";
import { AuthError, requireAuth } from "@/lib/auth";

export function getConfiguredBotKeys(): string[] {
  const keys = [
    process.env.BOT_API_KEY?.trim(),
    process.env.WHATSAPP_BOT_API_KEY?.trim(),
  ].filter((k): k is string => Boolean(k));
  return Array.from(new Set(keys));
}

export function getBotApiKey(): string {
  return (
    process.env.WHATSAPP_BOT_API_KEY?.trim() ||
    process.env.BOT_API_KEY?.trim() ||
    ""
  );
}

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export async function validateBotApiKey(request: Request): Promise<void> {
  const apiKey = request.headers.get("x-bot-api-key")?.trim();

  // 1. Check only against explicitly configured environment keys (never a hardcoded default)
  const validKeys = getConfiguredBotKeys();
  if (apiKey && validKeys.some((validKey) => safeEqual(apiKey, validKey))) {
    return;
  }

  // 2. Fallback to Firebase admin check for admin dashboard (/admin/whatsapp)
  try {
    await requireAuth(request, { admin: true });
    return;
  } catch {
    if (apiKey) {
      throw new AuthError("Invalid bot API key", 401);
    }
    throw new AuthError("Unauthorized: Admin sign-in or valid bot API key required", 401);
  }
}
