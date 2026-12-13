import type { User } from "@/types/user.types";
import { UserRole } from "@/types/enums";
import { createSlice, type PayloadAction } from "@reduxjs/toolkit";

interface AuthState {
  user: User | null;
  accessToken: string | null;
}

const initialState: AuthState = {
  user: null,
  accessToken: null,
};

type AuthRootState = { auth: AuthState };

export const authSlice = createSlice({
  name: "auth",
  initialState,
  reducers: {
    setCredentials(
      state,
      action: PayloadAction<{ user: User; accessToken: string }>,
    ) {
      state.user = action.payload.user;
      state.accessToken = action.payload.accessToken;
    },
    setAccessToken(state, action: PayloadAction<string>) {
      state.accessToken = action.payload;
    },
    clearAuth() {
      return initialState;
    },
  },
});

export const { setCredentials, setAccessToken, clearAuth } = authSlice.actions;
export default authSlice.reducer;

export const selectCurrentUser = (state: AuthRootState) => state.auth.user;
export const selectAccessToken = (state: AuthRootState) =>
  state.auth.accessToken;
export const selectIsAuthenticated = (state: AuthRootState) =>
  state.auth.accessToken !== null;
export const selectIsAdmin = (state: AuthRootState) =>
  state.auth.user?.role === UserRole.ADMIN;
