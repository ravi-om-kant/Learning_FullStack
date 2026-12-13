import axios, { type AxiosError, type InternalAxiosRequestConfig } from "axios";

type AuthHandlers = {
  getToken: () => string | null;
  onRefreshed: (token: string) => void;
  onLogout: () => void;
};

let handlers: AuthHandlers | null = null;

// Called once by the store at startup.
export function registerAuthHandlers(h: AuthHandlers) {
  handlers = h;
}

const clientApi = axios.create({
  baseURL: import.meta.env.VITE_API_URL,
  withCredentials: true,
});

// Paths that must never trigger a refresh.
const NO_REFRESH_PATHS = [
  "/auth/refresh",
  "/auth/login",
  "/auth/otp/",
  "/auth/reset-password",
];

clientApi.interceptors.request.use(
  (config) => {
    // Todo to pass token
    const token = handlers?.getToken();
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(error),
);

let refreshPromise: Promise<string> | null = null;

function refreshAccessToken(): Promise<string> {
  if (!refreshPromise) {
    refreshPromise = axios
      .post(
        `${import.meta.env.VITE_API_URL}/auth/refresh`,
        {},
        { withCredentials: true },
      )
      .then((res) => {
        const token: string = res.data.data.accessToken;
        handlers?.onRefreshed(token);
        return token;
      })
      .finally(() => {
        refreshPromise = null;
      });
  }
  return refreshPromise;
}

type RetryableConfig = InternalAxiosRequestConfig & { _retired?: boolean };

clientApi.interceptors.response.use(
  (response) => response,
  async (error: AxiosError<{ error?: { code?: string } }>) => {
    const original = error.config as RetryableConfig | undefined;
    const status = error.response?.status;
    const code = error.response?.data.error?.code;
    const url = original?.url ?? "";

    const shouldRefresh =
      status == 401 &&
      code === "TOKEN_EXPIRED" &&
      !!original?._retired &&
      !NO_REFRESH_PATHS.some((p) => url.startsWith(p));

    if (!shouldRefresh) {
      return Promise.reject(error);
    }

    original._retired = true;
    try {
      const newToken = await refreshAccessToken();
      original.headers.Authorization = `Bearer ${newToken}`;
      return clientApi(original);
    } catch (refreshError) {
      handlers?.onLogout();
      return Promise.reject(refreshError);
    }

    // if (error.response?.status === 401) {
    //   try {
    //     // TODO: await refresh call here
    //     // TODO: retry original request
    //   } catch {
    //     // refresh failed → session dead → redirect
    //     window.location.href = "/login";
    //   }
    // }
    // return Promise.reject(error);
  },
);

export default clientApi;
