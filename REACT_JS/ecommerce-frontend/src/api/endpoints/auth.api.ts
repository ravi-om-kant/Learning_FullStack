import { baseApi } from "../baseApi";
import { setCredentials, clearAuth } from "@/store/slices/authSlice";
import type { LoginRequest, LoginResponse } from "@/types/auth.types";

export const authApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    login: builder.mutation<LoginResponse, LoginRequest>({
      query: (body) => ({ url: "/auth/login", method: "POST", data: body }),
      // The adapter returns the whole body, so unwrap the { data } envelope here.
      transformResponse: (res: { data: LoginResponse }) => res.data,
      // Runs after the request succeeds. The store update lives here, so every caller gets it.
      async onQueryStarted(_arg, { dispatch, queryFulfilled }) {
        try {
          const { data } = await queryFulfilled;
          dispatch(setCredentials({ user: data.user, accessToken: data.accessToken }));
        } catch {
          // Failures reach the component through the mutation's error state. Nothing to do here.
        }
      },
    }),

    logout: builder.mutation<void, void>({
      query: () => ({ url: "/auth/logout", method: "POST" }), // backend returns 204, no body
      async onQueryStarted(_arg, { dispatch, queryFulfilled }) {
        try {
          await queryFulfilled;
        } finally {
          // Clear the session even if the request failed, so the user is never stuck "logged in".
          dispatch(clearAuth());
          dispatch(baseApi.util.resetApiState()); // drop all cached data from the previous user
        }
      },
    }),
  }),
});

export const { useLoginMutation, useLogoutMutation } = authApi;