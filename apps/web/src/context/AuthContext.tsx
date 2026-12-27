import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type {
  LoginRequest,
  PublicUser,
  RegisterRequest,
  UpdateProfileRequest,
  UserProfileResponse,
} from "@bitebridge/shared";
import { ApiClientError, apiClient, type ProfileEnvelope } from "../api/client.js";

const TOKEN_STORAGE_KEY = "bitebridge_auth_token";

interface AuthContextValue {
  token: string | null;
  user: PublicUser | null;
  profile: UserProfileResponse | null;
  isAuthenticated: boolean;
  isRestoring: boolean;
  login: (payload: LoginRequest) => Promise<void>;
  register: (payload: RegisterRequest) => Promise<void>;
  logout: () => void;
  refreshProfile: () => Promise<void>;
  updateProfile: (payload: UpdateProfileRequest) => Promise<ProfileEnvelope>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function readStoredToken(): string | null {
  try {
    const raw = window.localStorage.getItem(TOKEN_STORAGE_KEY);
    return raw && raw.trim().length > 0 ? raw : null;
  } catch {
    return null;
  }
}

function writeStoredToken(token: string | null): void {
  try {
    if (token) {
      window.localStorage.setItem(TOKEN_STORAGE_KEY, token);
    } else {
      window.localStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }): React.JSX.Element {
  const [token, setToken] = useState<string | null>(() => readStoredToken());
  const [user, setUser] = useState<PublicUser | null>(null);
  const [profile, setProfile] = useState<UserProfileResponse | null>(null);
  const [isRestoring, setIsRestoring] = useState<boolean>(() => readStoredToken() !== null);

  const restoredOnceRef = useRef(false);
  const sessionGenerationRef = useRef(0);

  const clearSession = useCallback(() => {
    sessionGenerationRef.current += 1;
    writeStoredToken(null);
    setToken(null);
    setUser(null);
    setProfile(null);
  }, []);

  useEffect(() => {
    if (restoredOnceRef.current) {
      return;
    }
    restoredOnceRef.current = true;

    const initialToken = readStoredToken();
    if (!initialToken) {
      setIsRestoring(false);
      return;
    }

    const controller = new AbortController();
    const generation = sessionGenerationRef.current;

    apiClient
      .getProfile(initialToken, controller.signal)
      .then((data) => {
        if (controller.signal.aborted || sessionGenerationRef.current !== generation) {
          return;
        }
        setToken(initialToken);
        setUser(data.user);
        setProfile(data.profile);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || sessionGenerationRef.current !== generation) {
          return;
        }
        if (error instanceof ApiClientError && (error.statusCode === 401 || error.statusCode === 404)) {
          clearSession();
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setIsRestoring(false);
        }
      });

    return () => {
      controller.abort();
      // Allow StrictMode's second mount in dev to run restoration if aborted before completion
      restoredOnceRef.current = false;
    };
  }, [clearSession]);

  const login = useCallback(async (payload: LoginRequest): Promise<void> => {
    const generation = ++sessionGenerationRef.current;
    const data = await apiClient.login(payload);
    if (sessionGenerationRef.current !== generation) {
      return;
    }
    writeStoredToken(data.token);
    setToken(data.token);
    setUser(data.user);
    setProfile(data.profile);
  }, []);

  const register = useCallback(async (payload: RegisterRequest): Promise<void> => {
    const generation = ++sessionGenerationRef.current;
    const data = await apiClient.register(payload);
    if (sessionGenerationRef.current !== generation) {
      return;
    }
    writeStoredToken(data.token);
    setToken(data.token);
    setUser(data.user);
    setProfile(data.profile);
  }, []);

  const logout = useCallback(() => {
    clearSession();
  }, [clearSession]);

  const refreshProfile = useCallback(async (): Promise<void> => {
    if (!token) {
      return;
    }
    const generation = sessionGenerationRef.current;
    try {
      const data = await apiClient.getProfile(token);
      if (sessionGenerationRef.current !== generation) {
        return;
      }
      setUser(data.user);
      setProfile(data.profile);
    } catch (error) {
      if (error instanceof ApiClientError && error.statusCode === 401) {
        clearSession();
      }
      throw error;
    }
  }, [token, clearSession]);

  const updateProfile = useCallback(
    async (payload: UpdateProfileRequest): Promise<ProfileEnvelope> => {
      if (!token) {
        throw new ApiClientError(401, "UNAUTHORIZED", "You must be signed in to update your profile");
      }
      const generation = sessionGenerationRef.current;
      try {
        const data = await apiClient.updateProfile(token, payload);
        if (sessionGenerationRef.current === generation) {
          setUser(data.user);
          setProfile(data.profile);
        }
        return data;
      } catch (error) {
        if (error instanceof ApiClientError && error.statusCode === 401) {
          clearSession();
        }
        throw error;
      }
    },
    [token, clearSession],
  );

  return (
    <AuthContext.Provider
      value={{
        token,
        user,
        profile,
        isAuthenticated: Boolean(token && user && profile),
        isRestoring,
        login,
        register,
        logout,
        refreshProfile,
        updateProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return ctx;
}
