import crypto from "node:crypto";
import type { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import type { AppConfig } from "./config.js";
import type { AppDatabase } from "./db.js";
import type { DeviceRow } from "./models.js";

type AdminClaims = {
  role: "admin";
};

type DeviceClaims = {
  role: "device";
  deviceId: string;
};

export type AuthenticatedRequest = Request & {
  admin?: AdminClaims;
  device?: DeviceRow;
};

export function signAdminToken(config: AppConfig): string {
  return jwt.sign({ role: "admin" } satisfies AdminClaims, config.JWT_SECRET, { expiresIn: "12h" });
}

export function signDeviceToken(config: AppConfig, deviceId: string): string {
  return jwt.sign({ role: "device", deviceId } satisfies DeviceClaims, config.JWT_SECRET, { expiresIn: "180d" });
}

export function secureCompare(value: string, expected: string): boolean {
  const left = Buffer.from(value);
  const right = Buffer.from(expected);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function bearerToken(req: Request): string | null {
  const header = req.header("authorization");
  if (!header?.startsWith("Bearer ")) {
    return null;
  }
  return header.slice("Bearer ".length);
}

export function requireAdmin(config: AppConfig) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const token = bearerToken(req);
    if (!token) {
      return res.status(401).json({ error: "Admin login required." });
    }

    try {
      const claims = jwt.verify(token, config.JWT_SECRET) as Partial<AdminClaims>;
      if (claims.role !== "admin") {
        return res.status(403).json({ error: "Admin access required." });
      }
      req.admin = { role: "admin" };
      return next();
    } catch {
      return res.status(401).json({ error: "Admin session expired." });
    }
  };
}

export function requireDevice(config: AppConfig, database: AppDatabase) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const token = bearerToken(req);
    if (!token) {
      return res.status(401).json({ error: "Activation required." });
    }

    try {
      const claims = jwt.verify(token, config.JWT_SECRET) as Partial<DeviceClaims>;
      if (claims.role !== "device" || !claims.deviceId) {
        return res.status(403).json({ error: "Device token required." });
      }

      const device = database.get<DeviceRow>("SELECT * FROM devices WHERE id = ?", [claims.deviceId]);
      if (!device) {
        return res.status(401).json({
          error: "DEVICE_REVOKED",
          message: "This device has been revoked."
        });
      }

      // Throttle last-seen writes so library polls do not rewrite the full SQLite file every request.
      const lastSeenMs = Date.parse(device.last_seen_at);
      if (Number.isNaN(lastSeenMs) || Date.now() - lastSeenMs >= 60_000) {
        database.run("UPDATE devices SET last_seen_at = ? WHERE id = ?", [new Date().toISOString(), device.id]);
      }
      req.device = device;
      return next();
    } catch {
      return res.status(401).json({ error: "Activation session expired." });
    }
  };
}
