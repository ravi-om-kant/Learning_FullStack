import type { User } from "./user.types";

export interface LoginRequest{
    email: string;
    password: string;
}

export interface LoginResponse{
    user: User;
    accessToken: string;
    tokenType: "Bearer";
    expiresIn: number;
    sessionId: string;
}

