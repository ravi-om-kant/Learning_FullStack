import { useAppSelector } from "@/store/hooks";
import { UserRole } from "@/types/enums";

export const useAuth = () => {
  const { user, accessToken } = useAppSelector((store) => store.auth);

  const isAdmin = user?.role === UserRole.ADMIN;
  const isAuthenticated = !!accessToken;
  return { isAdmin, user, isAuthenticated };
};
