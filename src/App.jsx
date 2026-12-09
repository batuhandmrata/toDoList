import "./index.css";
import Dashboard from "./components/Dashboard";
import Login from "./components/Login";
import { useAuth } from "./auth/AuthContext";
import { useState } from "react";

export default function App() {
  const { session, loading, signOut } = useAuth();
  const [logoutError, setLogoutError] = useState("");

  async function handleSignOut() {
    setLogoutError("");
    try {
      await signOut();
    } catch (error) {
      setLogoutError(
        error instanceof Error ? error.message : "Çıkış yapılamadı. Yeniden deneyin."
      );
    }
  }

  if (loading) {
    return (
      <main className="login-page">
        <div role="status">Oturum kontrol ediliyor...</div>
      </main>
    );
  }

  if (!session) {
    return <Login />;
  }

  return (
    <Dashboard
      onSignOut={handleSignOut}
      session={session}
      signOutError={logoutError}
    />
  );
}
