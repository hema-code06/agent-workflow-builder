import { useState } from "react";
import { useSignInEmailPassword } from "@nhost/react";

export default function LoginScreen() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const { signInEmailPassword, isLoading, isError, error } =
    useSignInEmailPassword();

  const handleSubmit = (e) => {
    e.preventDefault();
    signInEmailPassword(email.trim(), password);
  };

  return (
    <div className="login-page">
      <form className="login-card" onSubmit={handleSubmit}>
        <h1>Agent Workflow Builder</h1>
        <p className="muted">
          Chain AI steps into workflows, run them, and watch every step live.
        </p>

        <label htmlFor="email">Email</label>
        <input
          id="email"
          type="email"
          autoComplete="username"
          placeholder="you@company.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />

        <label htmlFor="password">Password</label>
        <input
          id="password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />

        <button className="btn primary block" type="submit" disabled={isLoading}>
          {isLoading ? "Signing in…" : "Sign in"}
        </button>
        {isError && <p className="error">{error?.message}</p>}

        <p className="muted small">
          Your role (owner, editor or viewer) is set per organization.
        </p>
      </form>
    </div>
  );
}
