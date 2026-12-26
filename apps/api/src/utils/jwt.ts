import jwt, { type SignOptions } from "jsonwebtoken";
import { AppError } from "../middleware/error-handler.js";

export interface AuthTokenPayload {
  userId: string;
  email: string;
}

interface RawJwtPayload extends jwt.JwtPayload {
  sub?: string;
  email?: string;
}

export function signAuthToken(
  payload: AuthTokenPayload,
  secret: string,
  expiresIn: string,
): string {
  const options: SignOptions = {
    algorithm: "HS256",
    subject: payload.userId,
    expiresIn: expiresIn as SignOptions["expiresIn"],
  };
  return jwt.sign({ email: payload.email }, secret, options);
}

export function verifyAuthToken(token: string, secret: string): AuthTokenPayload {
  try {
    const decoded = jwt.verify(token, secret, { algorithms: ["HS256"] }) as RawJwtPayload;
    if (!decoded.sub || !decoded.email) {
      throw new AppError(401, "INVALID_TOKEN", "Authentication token is missing required claims");
    }
    return {
      userId: decoded.sub,
      email: decoded.email,
    };
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }
    if (error instanceof jwt.TokenExpiredError) {
      throw new AppError(401, "TOKEN_EXPIRED", "Authentication token has expired");
    }
    throw new AppError(401, "INVALID_TOKEN", "Invalid authentication token");
  }
}
