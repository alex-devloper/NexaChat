import { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import User from "../models/User";
import { getJwtSecret, JWT_EXPIRES_IN } from "../config/env";

type TokenPayload = { userId: string; tv?: number };

export function signToken(userId: string, tokenVersion = 0): string {
  const options: jwt.SignOptions = {
    expiresIn: JWT_EXPIRES_IN as jwt.SignOptions["expiresIn"],
  };
  return jwt.sign({ userId, tv: tokenVersion }, getJwtSecret(), options);
}

export async function isTokenCurrent(userId: string, tokenVersion: number): Promise<boolean> {
  if (!mongoose.isValidObjectId(userId)) return false;
  const user = await User.findById(userId).select("tokenVersion").lean();
  if (!user) return false;
  return (user.tokenVersion ?? 0) === (tokenVersion ?? 0);
}

function readBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header) return null;

  const [scheme, token] = header.split(" ");
  if (!token || scheme.toLowerCase() !== "bearer") return null;

  return token.trim();
}

function readCookieToken(req: Request): string | null {
  const header = req.headers.cookie;
  if (!header) return null;

  const match = header.match(/(?:^|;\s*)nexachat_token=([^;]+)/);
  if (!match) return null;

  try {
    return decodeURIComponent(match[1]).trim();
  } catch {
    return match[1].trim();
  }
}

/**
 * Verifies the JWT (from an HttpOnly cookie, falling back to a Bearer
 * header for older clients) and sets req.userId.
 * Every private route must use this; the client never gets to name the user.
 */
export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const token = readCookieToken(req) || readBearerToken(req);

  if (!token) {
    return res.status(401).json({ message: "Authentication required" });
  }

  try {
    const payload = jwt.verify(token, getJwtSecret()) as TokenPayload;

    if (!payload?.userId) {
      return res.status(401).json({ message: "Invalid token" });
    }

    // Password change/reset bumps tokenVersion, so old tokens stop working.
    const current = await isTokenCurrent(
      String(payload.userId),
      Number(payload.tv ?? 0)
    );
    if (!current) {
      return res
        .status(401)
        .json({ message: "Session expired. Please log in again." });
    }

    req.userId = String(payload.userId);
    return next();
  } catch {
    return res.status(401).json({ message: "Invalid or expired token" });
  }
}
