/* eslint-disable @typescript-eslint/no-unused-vars */
import { useState } from "react"

export const useAuth = () => {
    const [user, setUser] = useState(null);
    const [isAuthenticated, setIsAuthenticated] = useState<boolean>(true);
    const [isAdmin, setIsAdmin] = useState<string>("ADMIN");

    return {isAdmin, user, isAuthenticated}
}