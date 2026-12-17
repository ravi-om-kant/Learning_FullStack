import { configureStore } from "@reduxjs/toolkit";
// import { authSlice } from "./slices/authSlice";
// the auth reducer (default export) plus the two actions the client needs.
import authReducer, { setAccessToken, clearAuth } from "./slices/authSlice";
// the function the client exposes. The store calls it once at startup.
import { registerAuthHandlers } from "@/api/axiosClient";
// the API slice: its cache, plus the middleware that handles caching and refetching.
import { baseApi } from "@/api/baseApi";

export const store = configureStore({
  reducer: {
    auth: authReducer,
    // the cache lives under state.api, named by reducerPath.
    [baseApi.reducerPath]: baseApi.reducer,
    // Register each additional slice here, for example: cart: cartSlice.reducer,
  },
  // add the RTK Query middleware after the defaults (keeps the serializability and thunk checks).
  middleware: (getDefault) => getDefault().concat(baseApi.middleware),
});

//  give the Axios client its three callbacks.
registerAuthHandlers({
  // Read the current token straight from the store.
  getToken: () => store.getState().auth.accessToken,
  // After a refresh, save the new token in the store.
  onRefreshed: (token) => {
    store.dispatch(setAccessToken(token));
  },
  // Session is dead: clear auth state and send the user to login.
  onLogout: () => {
    store.dispatch(clearAuth());
    window.location.href = "/login";
  },
});

// the types are derived from the store, so they never drift from the real state.
export type RootState = ReturnType<typeof store.getState>;
export type AppDispatch = typeof store.dispatch;
