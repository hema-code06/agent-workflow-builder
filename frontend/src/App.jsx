import { useAuthenticationStatus } from "@nhost/react";
import LoginScreen from "./components/LoginScreen";
import Dashboard from "./components/Dashboard";

export default function App() {
  const { isLoading, isAuthenticated } = useAuthenticationStatus();

  if (isLoading) return <p className="center muted">Loading…</p>;
  if (!isAuthenticated) return <LoginScreen />;
  return <Dashboard />;
}
