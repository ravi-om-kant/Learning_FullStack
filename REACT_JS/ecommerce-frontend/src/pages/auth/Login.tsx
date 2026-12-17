import { useForm } from "react-hook-form";
import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import { useLocation, useNavigate } from "react-router-dom";
import { Lock, Mail } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { useLoginMutation } from "@/api/endpoints/auth.api";

const loginSchema = z.object({
  email: z.email({ message: "Enter a valid email." }),
  password: z.string().min(1, { message: "Enter a valid password." }),
});

type LoginForm = z.infer<typeof loginSchema>;

export default function Login() {
  const navigate = useNavigate();
  const location = useLocation();
  // A protected route can put the page the user wanted into location.state.from.
  const from = (location.state as { from?: string } | null)?.from ?? "/";

  const [login, { isLoading, error }] = useLoginMutation();

  const {
    register,
    handleSubmit,
    formState: { errors },
    // reset
  } = useForm<LoginForm>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: "admin@shopwave.test", password: "Admin@12345" },
  });

  const onSubmit = async (values: LoginForm) => {
    try {
      // unwrap() throws on failure, so navigation only runs after a successful login.
      await login(values).unwrap();
      navigate(from, { replace: true });
      // reset();
    } catch {
      // The failure is shown from the mutation's `error` state below.
    }
  };

  const errorMessage =
    error && "status" in error && error.status === 401
      ? "Invalid email or password."
      : error
        ? "Something went wrong. Please try again."
        : null;

  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>Sign in</CardTitle>
          <CardDescription>
            Enter your email and password to continue.
          </CardDescription>
          {import.meta.env.DEV && (
            <div className="text-xs text-muted-foreground">
              <p>Demo accounts (development only):</p>
              <p>admin@shopwave.test / Admin@12345 (ADMIN)</p>
              <p>seller@shopwave.test / Seller@12345 (SELLER)</p>
              <p>customer@shopwave.test / Customer@12345 (CUSTOMER)</p>
            </div>
          )}
        </CardHeader>
        <CardContent>
          <form
            className="grid gap-6"
            noValidate
            onSubmit={handleSubmit(onSubmit)}
          >
            {errorMessage && (
              <p role="alert" className="text-sm text-destructive">
                {errorMessage}
              </p>
            )}

            <div className="grid gap-2">
              <Label htmlFor="email">Email</Label>
              <div className="relative">
                <Mail className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  id="email"
                  type="email"
                  autoComplete="email"
                  placeholder="you@example.com"
                  className="pl-9"
                  aria-invalid={!!errors.email}
                  {...register("email")}
                />
              </div>
              {errors.email && (
                <p className="text-sm text-destructive">
                  {errors.email.message}
                </p>
              )}
            </div>

            <div className="grid gap-2">
              <Label htmlFor="password">Password</Label>
              <div className="relative">
                <Lock className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  id="password"
                  type="password"
                  autoComplete="current-password"
                  className="pl-9"
                  aria-invalid={!!errors.password}
                  {...register("password")}
                />
              </div>
              {errors.password && (
                <p className="text-sm text-destructive">
                  {errors.password.message}
                </p>
              )}
            </div>

            <Button type="submit" className="w-full" disabled={isLoading}>
              {isLoading ? "Signing in..." : "Sign in"}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
