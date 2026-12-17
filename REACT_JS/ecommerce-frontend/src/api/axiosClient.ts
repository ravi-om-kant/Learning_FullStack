// AxiosError = the shape of errors axios throws.
// InternalAxiosRequestConfig = the settings object of one request.
// "type" means they exist only at compile time and add nothing to the bundle.
import axios, { type AxiosError, type InternalAxiosRequestConfig } from "axios";

type AuthHandlers = {
  getToken: () => string | null; // returns the current access token, or null when logged out
  onRefreshed: (token: string) => void; // called with the new token after a successful refresh
  onLogout: () => void; // called when the session can't be recovered
};

// module-level variable that holds the callbacks.
// Starts as null and is filled once, by registerAuthHandlers.
let handlers: AuthHandlers | null = null;

// the store calls this once at startup.
// Saves the callbacks so the interceptors below can use them.
export function registerAuthHandlers(h: AuthHandlers) {
  handlers = h;
}

// create a dedicated axios instance, so these settings don't leak into other code.
const clientApi = axios.create({
  baseURL: import.meta.env.VITE_API_URL, // e.g. http://localhost:4000/api/v1, read from .env.development at build time
  withCredentials: true, // browser sends and receives cookies, so the refresh_token cookie works
});

// endpoints that must never trigger a refresh.
const NO_REFRESH_PATHS = [
  "/auth/refresh", // if refresh itself fails, refreshing again would loop forever
  "/auth/login", // wrong password is a 401 too, but it isn't an expired token
  "/auth/otp/", // OTP request and verify use the same reasoning as login
  "/auth/reset-password", // uses a token from the email, not the access token
];

// request interceptor. Runs before every request leaves the browser.
clientApi.interceptors.request.use(
  (config) => {
    // Ask the store for the current access token. Returns null if handlers aren't registered or the user is logged out.
    const token = handlers?.getToken();
    if (token) {
      // Attach the JWT. The backend's authenticate middleware reads this header.
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config; // must return config, or the request is cancelled
  },
  (error) => Promise.reject(error), // request setup failed: pass the error on
);

// the in-flight refresh promise. null means no refresh is running.
let refreshPromise: Promise<string> | null = null;

// single-flight refresh. Every caller shares one request.
function refreshAccessToken(): Promise<string> {
  if (!refreshPromise) {
    // start a refresh only if none is running
    // Plain axios, not clientApi, so this call skips our interceptors. Otherwise it would recurse.
    refreshPromise = axios
      .post<{ data: { accessToken: string } }>( // backend wraps every response in { data: ... }
        `${import.meta.env.VITE_API_URL}/auth/refresh`, // full URL, because plain axios has no baseURL
        {}, // empty body: the backend reads the refresh cookie
        { withCredentials: true }, // send the HttpOnly refresh_token cookie
      )
      .then((res) => {
        const token = res.data.data.accessToken; // unwrap the new access token
        handlers?.onRefreshed(token); // store it in Redux
        return token; // resolve the shared promise with it
      })
      .finally(() => {
        refreshPromise = null; // clear it so the next expiry can start a new refresh
      });
  }
  return refreshPromise; // all callers get the same promise
}

// our request settings plus one extra flag, "already retried".
type RetryableConfig = InternalAxiosRequestConfig & { _retried?: boolean };

// response interceptor. Runs when any response comes back.
clientApi.interceptors.response.use(
  (response) => response, // success: pass through unchanged
  async (error: AxiosError<{ error?: { code?: string } }>) => {
    // failure path
    const original = error.config as RetryableConfig | undefined; // the request that failed
    const status = error.response?.status; // HTTP status, e.g. 401
    const code = error.response?.data?.error?.code; // our error code, e.g. "TOKEN_EXPIRED"
    const url = original?.url ?? ""; // e.g. "/users/me"

    const shouldRefresh =
      status === 401 && // unauthorized
      code === "TOKEN_EXPIRED" && // specifically an expired access token
      !!original && // we have the request to retry
      !original._retried && // not retried yet (fixes the inverted check)
      !NO_REFRESH_PATHS.some((p) => url.startsWith(p)); // not an endpoint that must never refresh

    if (!shouldRefresh || !original) {
      return Promise.reject(error); // not our case: let the caller handle it
    }

    original._retried = true; // mark it, so a second 401 on this request won't loop
    try {
      const newToken = await refreshAccessToken(); // wait for the shared refresh
      original.headers.Authorization = `Bearer ${newToken}`; // use the new token on the retry
      // return clientApi(original); // resend the original request
    } catch (refreshError) {
      handlers?.onLogout(); // refresh failed: the session is dead
      return Promise.reject(refreshError); // let the caller see the failure
    }
    // If return ClinetApi(original) 103 line That means a failed retry still reaches the catch on line 105, which calls onLogout() on line 106 and logs the user out even when the refresh worked.
    /**
     * The try contains only the refresh and the header update, so the catch runs only when the refresh fails.
     * The retry on line 108 runs after the try/catch. If the retried request fails with a 500 or a network error, that error goes back to the caller, and the user stays logged in.
     * The catch is the only place that calls onLogout(). */
    return clientApi(original); // resend the original request
  },
);

export default clientApi;
