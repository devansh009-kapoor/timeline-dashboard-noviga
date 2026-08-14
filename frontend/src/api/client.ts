import axios, { AxiosError, type AxiosRequestConfig } from "axios";
import { tokenStorage } from "./tokenStorage";

// Every authenticated call goes through this one instance: the Authorization
// header is attached here (once), and 401s are handled here (once). No other
// file in the app should read tokenStorage or set an Authorization header.

const BASE_URL =
  import.meta.env.VITE_API_BASE_URL || "https://fractaldmsdev.centralindia.cloudapp.azure.com";

export const apiClient = axios.create({
  baseURL: BASE_URL,
  headers: { "Content-Type": "application/json" },
});

// Registered by AuthContext at app start so the interceptor can trigger a
// logout + redirect without importing react-router into this module.
let onUnauthorized: (() => void) | null = null;
export function registerUnauthorizedHandler(handler: () => void) {
  onUnauthorized = handler;
}

apiClient.interceptors.request.use((config) => {
  const token = tokenStorage.get();
  if (token) {
    config.headers = config.headers ?? {};
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

const RETRYABLE_STATUS = 500;
const MAX_RETRIES = 2;
const BASE_BACKOFF_MS = 500;

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

apiClient.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    const config = error.config as (AxiosRequestConfig & { __retryCount?: number }) | undefined;
    const status = error.response?.status;

    // Session expired (or the token is missing/invalid): clear it and let the
    // registered handler redirect to /login. Login itself is excluded — a 401
    // there just means "bad credentials", handled locally by the login form.
    const isLoginCall = config?.url?.includes("/auth/login");
    if (status === 401 && !isLoginCall) {
      tokenStorage.clear();
      onUnauthorized?.();
      return Promise.reject(error);
    }

    // 500s are treated as transient: retry a couple of times with backoff.
    if (status === RETRYABLE_STATUS && config) {
      config.__retryCount = config.__retryCount ?? 0;
      if (config.__retryCount < MAX_RETRIES) {
        config.__retryCount += 1;
        await sleep(BASE_BACKOFF_MS * 2 ** (config.__retryCount - 1));
        return apiClient.request(config);
      }
    }

    return Promise.reject(error);
  }
);

/** Extract a user-facing message from an MES-envelope error response. */
export function extractErrorMessage(error: unknown, fallback = "Something went wrong. Please try again."): string {
  if (axios.isAxiosError(error)) {
    const data = error.response?.data as { message?: string } | undefined;
    if (data?.message) return data.message;
    if (error.response?.status === 403) return "Access denied.";
    if (error.response?.status === 422) return "Some fields are invalid. Please check your input.";
    if (!error.response) return "Could not reach the server. Check your connection and try again.";
  }
  return fallback;
}
