import { useAuth } from "@/hooks/useAuth";
import { Navigate, Outlet } from "react-router-dom";

export const AdminRoute = () => {
  const { isAuthenticated, isAdmin } = useAuth();
  //   const isAdmin = user?.role === "ADMIN";  // user comes from auth store
  if (isAuthenticated && isAdmin) {
    return <Outlet />;
  }
  return <Navigate to="/" replace />;
};
