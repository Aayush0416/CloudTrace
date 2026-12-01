import axios from "axios";
import { storage } from "./storage";
export const TOKEN_KEY = "ct_token";
export const UNAUTHORIZED_EVENT = "ct:unauthorized";
export const api = axios.create({ baseURL: "/api" });
api.interceptors.request.use((c) => {
  const t = storage.get(TOKEN_KEY);
  if (t) c.headers.Authorization = `Bearer ${t}`;
  return c;
});
api.interceptors.response.use(
  (r) => r,
  (e) => {
    const url = String(e.config?.url ?? "");
    if (
      e.response?.status === 401 &&
      !url.startsWith("/auth/login") &&
      !url.startsWith("/auth/register")
    ) {
      // Never navigate from here: the public pages (landing, login) must stay where they are.
      // AuthProvider listens for this event, signs the user out in memory, and the route guard redirects only private pages.
      storage.remove(TOKEN_KEY);
      window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
    }
    return Promise.reject(e);
  },
);
export function errorInfo(e: unknown): { message: string; details: string[] } {
  if (axios.isAxiosError(e)) {
    if (!e.response)
      return {
        message:
          "Cannot reach the CloudTrace API. Check your connection and try again.",
        details: [],
      };
    const d = e.response.data;
    return {
      message: d?.error ?? "Request failed",
      details: Array.isArray(d?.details)
        ? d.details.map((x: unknown) =>
            typeof x === "string" ? x : JSON.stringify(x),
          )
        : [],
    };
  }
  return { message: "Unexpected error", details: [] };
}
