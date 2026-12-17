import type { BaseQueryFn } from "@reduxjs/toolkit/query";
import type { AxiosError, AxiosRequestConfig } from "axios";
import clientApi from "./axiosClient";

export type AxiosArgs = {
  url: string;
  method?: AxiosRequestConfig["method"];
  data?: unknown;
  params?: unknown;
};

export const axiosBaseQuery =
  (): BaseQueryFn<AxiosArgs, unknown, { status?: number; data?: unknown }> =>
  async ({ url, method = "GET", data, params }) => {
    try {
      const result = await clientApi({ url, method, data, params });
      return { data: result.data };
    } catch (error) {
      const e = error as AxiosError;
      return {
        error: {
          status: e.response?.status,
          data: e.response?.data ?? null,
        },
      };
    }
  };
