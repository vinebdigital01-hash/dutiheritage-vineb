import { NextResponse } from "next/server";
import { applyRateLimit } from "@/lib/rate-limit";
import { connectDB } from "@/lib/mongodb";
import { OtpSession } from "@/models/OtpSession";
import { Customer } from "@/models/Customer";
import { getAdminApp } from "@/lib/auth";
import { getAuth } from "firebase-admin/auth";

export async function POST(req: Request) {
  const shortLimit = applyRateLimit(req, { limit: 10, windowMs: 60_000 }, "otp_verify_1m");
  if (shortLimit) return shortLimit;
  const hourlyLimit = applyRateLimit(req, { limit: 30, windowMs: 60 * 60_000 }, "otp_verify_1h");
  if (hourlyLimit) return hourlyLimit;

  try {
    const { phone, otp } = await req.json();
    if (!phone || !otp) {
      return NextResponse.json({ error: "Phone and OTP are required" }, { status: 400 });
    }

    await connectDB();

    // Clean phone number
    let formattedPhone = phone.replace(/\D/g, "");
    if (formattedPhone.length === 10) formattedPhone = "91" + formattedPhone;
    if (!formattedPhone.startsWith("+")) formattedPhone = "+" + formattedPhone;

    // Find active session for this phone
    const session = await OtpSession.findOne({ phone: formattedPhone });

    if (!session) {
      return NextResponse.json({ error: "Invalid or expired OTP. Please request a new code." }, { status: 400 });
    }

    if (session.expiresAt && new Date(session.expiresAt) < new Date()) {
      await OtpSession.deleteOne({ _id: session._id });
      return NextResponse.json({ error: "OTP has expired. Please request a new code." }, { status: 400 });
    }

    // Brute-force protection: max 5 failed attempts per OTP
    if ((session.attempts || 0) >= 5) {
      await OtpSession.deleteOne({ _id: session._id });
      return NextResponse.json(
        { error: "Too many failed attempts. For security, please request a new OTP." },
        { status: 429 }
      );
    }

    // Hash provided OTP and compare
    const crypto = await import("crypto");
    const providedHash = crypto.createHash("sha256").update(String(otp).trim()).digest("hex");
    const isMatch = session.otp === providedHash || session.otp === String(otp).trim();

    if (!isMatch) {
      const nextAttempts = (session.attempts || 0) + 1;
      if (nextAttempts >= 5) {
        await OtpSession.deleteOne({ _id: session._id });
        return NextResponse.json(
          { error: "Too many failed attempts. Please request a new OTP." },
          { status: 429 }
        );
      }
      await OtpSession.updateOne({ _id: session._id }, { $inc: { attempts: 1 } });
      const remaining = 5 - nextAttempts;
      return NextResponse.json(
        { error: `Invalid OTP. ${remaining} attempt${remaining === 1 ? "" : "s"} remaining.` },
        { status: 400 }
      );
    }

    // OTP is valid. Delete immediately so it cannot be reused.
    await OtpSession.deleteOne({ _id: session._id });

    const auth = getAuth(getAdminApp());

    // ─── ACCOUNT MERGING LOGIC ───
    // Check if a Customer already exists in MongoDB with this phone number.
    // If that customer was created via email login, they already have a firebaseUid.
    // We reuse that Firebase account so orders, wishlist, etc. stay merged.
        // Also check the 10-digit version without +91 in case it was saved earlier
    const phoneNoPlus = formattedPhone.replace("+", "");
    const phone10Digit = phoneNoPlus.length === 12 && phoneNoPlus.startsWith("91") ? phoneNoPlus.slice(2) : phoneNoPlus;
    
    const existingCustomer = await Customer.findOne({
      $or: [
        { phone: formattedPhone },
        { phone: phone10Digit }
      ]
    });

    let uid: string;

    if (existingCustomer?.firebaseUid) {
      // Customer already exists (e.g. signed up via email before).
      // Link phone number to their existing Firebase account if not already linked.
      uid = existingCustomer.firebaseUid;
      try {
        const existingUser = await auth.getUser(uid);
        if (!existingUser.phoneNumber) {
          await auth.updateUser(uid, { phoneNumber: formattedPhone });
        }
      } catch (e: any) {
        // If the Firebase user was somehow deleted, fall through to create/find by phone
        if (e.code === "auth/user-not-found") {
          uid = await findOrCreateFirebaseUser(auth, formattedPhone);
        } else {
          throw e;
        }
      }
    } else {
      // No existing customer with this phone — find or create Firebase user by phone
      uid = await findOrCreateFirebaseUser(auth, formattedPhone);
    }

    // Keep a Customer row the bot can find by last-10 digits (login + signup).
    const digits = formattedPhone.replace(/\D/g, "");
    await Customer.findOneAndUpdate(
      { $or: [{ firebaseUid: uid }, { phone: formattedPhone }, { phone: phone10Digit }, { phone: digits }] },
      {
        $set: {
          phone: digits,
          firebaseUid: uid,
          source: "manual",
        },
        $setOnInsert: { name: "WhatsApp Customer", walletBalance: 0 },
      },
      { upsert: true, new: true }
    );

    // Generate Custom Token
    const customToken = await auth.createCustomToken(uid);

    return NextResponse.json({ success: true, token: customToken });
  } catch (error: any) {
    console.error("[WhatsApp OTP Verify]", error);
    return NextResponse.json({ error: "Verification failed" }, { status: 500 });
  }
}

async function findOrCreateFirebaseUser(auth: ReturnType<typeof getAuth>, phone: string): Promise<string> {
  try {
    const userRecord = await auth.getUserByPhoneNumber(phone);
    return userRecord.uid;
  } catch (e: any) {
    if (e.code === "auth/user-not-found") {
      const newUser = await auth.createUser({ phoneNumber: phone });
      return newUser.uid;
    }
    throw e;
  }
}
