import {
  fetchBaseQuery,
  type BaseQueryApi,
  type BaseQueryFn,
  type FetchArgs,
  type FetchBaseQueryError,
} from "@reduxjs/toolkit/query";

// the two auth actions this file dispatches.
import { setAccessToken, clearAuth } from "@/store/slices/authSlice";

// the raw fetch-based query. It does NOT refresh. Used for normal calls and for the refresh call itself.
const rawBaseQuery = fetchBaseQuery({
  baseUrl: import.meta.env.VITE_API_URL, // e.g. http://localhost:4000/api/v1
  credentials: "include", // send the refresh_token cookie
  // Runs before each request. RTK gives us getState, so we don't import the store (no circular import).
  prepareHeaders: (headers, { getState }) => {
    const token = (getState() as { auth: { accessToken: string | null } }).auth
      .accessToken;
    if (token) headers.set("authorization", `Bearer ${token}`);
    return headers;
  },
});

// shared promise for the in-flight refresh. null = no refresh running.
let refreshPromise: Promise<string | null> | null = null;

// single-flight refresh. Returns the new token, or null if the session is dead.
function refreshAccessToken(api: BaseQueryApi): Promise<string | null> {
  if (!refreshPromise) {
    refreshPromise = (async () => {
      // call the refresh endpoint through the raw query, so it can't trigger reauth itself.
      const result = await rawBaseQuery(
        { url: "/auth/refresh", method: "POST", body: {} },
        api,
        {},
      );
      if (result.error) return null; // refresh failed: session dead
      const body = result.data as { data: { accessToken: string } };
      return body.data.accessToken; // unwrap the new token
    })().finally(() => {
      refreshPromise = null; // allow the next expiry to refresh
    });
  }
  return refreshPromise; // every caller shares this promise
}

// Paths that must never trigger a refresh.
const NO_REFRESH_PATHS = [
  "/auth/refresh",
  "/auth/login",
  "/auth/otp/",
  "/auth/reset-password",
];

// the wrapper. This replaces Axios's response interceptor.
export const baseQueryWithReauth: BaseQueryFn<
  string | FetchArgs,
  unknown,
  FetchBaseQueryError
> = async (args, api, extraOptions) => {
  const result = await rawBaseQuery(args, api, extraOptions); // first attempt

  const url = typeof args === "string" ? args : args.url;
  // Line 52: the backend's error code lives in error.data.error.code.
  const code = (result.error?.data as { error?: { code?: string } } | undefined)
    ?.error?.code;

  const shouldRefresh =
    result.error?.status === 401 &&
    code === "TOKEN_EXPIRED" &&
    !NO_REFRESH_PATHS.some((p) => url.startsWith(p));

  if (!shouldRefresh) return result; // not our case: return the result unchanged

  const newToken = await refreshAccessToken(api);
  if (!newToken) {
    api.dispatch(clearAuth()); // equivalent of onLogout
    window.location.href = "/login";
    return result;
  }

  api.dispatch(setAccessToken(newToken)); // store the new token
  // Retry once. prepareHeaders reads the new token from the store, so no manual header is needed.
  return rawBaseQuery(args, api, extraOptions);
};
