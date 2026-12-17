import { createApi } from "@reduxjs/toolkit/query/react";
import { axiosBaseQuery } from "./axiosBaseQuery";

// the single API slice. Feature files add endpoints to it later.
export const baseApi = createApi({
  // the slice name in the store. Cached data lives under state.api.
  reducerPath: "api",

  //  every endpoint sends its requests through this adapter.
  // The parentheses call the factory, which returns the real base query.
  baseQuery: axiosBaseQuery(),

  //  labels for cache invalidation. Add names here as endpoints need them, e.g. "User", "Cart".
  tagTypes: [],

  //  no endpoints yet. Feature files inject theirs with injectEndpoints.
  endpoints: () => ({
    
  }),
});
