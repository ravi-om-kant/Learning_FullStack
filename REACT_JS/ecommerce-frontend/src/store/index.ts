import { configureStore } from "@reduxjs/toolkit";
import { authSlice } from "./slices/authSlice";

export const appStore = configureStore({
    reducer: {
        auth: authSlice.reducer,
        // Register each additional slice here, for example: cart: cartSlice.reducer,
    },
});

export type RootState = ReturnType<typeof appStore.getState>;
export type AppDispatch = typeof appStore.dispatch;