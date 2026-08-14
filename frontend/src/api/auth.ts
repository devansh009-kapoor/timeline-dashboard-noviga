import { apiClient } from "./client";
import type { MesEnvelope, User } from "../types";

export async function login(username: string, password: string): Promise<{ access_token: string; token_type: string }> {
  const res = await apiClient.post<MesEnvelope<{ access_token: string; token_type: string }>>("/auth/login", {
    username,
    password,
  });
  return res.data.data;
}

export async function getMe(): Promise<User> {
  const res = await apiClient.get<MesEnvelope<User>>("/auth/me");
  return res.data.data;
}

export async function logout(): Promise<void> {
  await apiClient.post<MesEnvelope<null>>("/auth/logout");
}
