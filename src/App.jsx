import "./index.css";
import Header from "./components/Header";
import AddItemForm from "./components/AddItemForm";
import FilterButtons from "./components/FilterButtons";
import ListItems from "./components/ListItems";
import ClearButton from "./components/ClearButton";
import Login from "./components/Login";
import SupabaseConnectionCheck from "./components/SupabaseConnectionCheck";
import { useState } from "react";
import { useAuth } from "./auth/AuthContext";

const urunler = [
  { id: 1, name: "Yumurta", completed: true },
  { id: 2, name: "Peynir", completed: true },
  { id: 3, name: "Zeytin", completed: false },
  { id: 4, name: "Et", completed: false },
  { id: 5, name: "Tavuk", completed: true },
];

export default function App() {
  const { session, loading, signOut } = useAuth();
  const [items, setItems] = useState(urunler);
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

  function handleAddItem(item) {
    setItems([...items, item]);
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
    <div className="container">
      <div className="d-flex justify-content-end pt-3">
        <button className="btn btn-outline-secondary" onClick={handleSignOut}>
          Çıkış Yap
        </button>
      </div>
      <Header />
      {logoutError && (
        <div className="alert alert-danger" role="alert">
          {logoutError}
        </div>
      )}
      <SupabaseConnectionCheck />
      <AddItemForm onAddItem={handleAddItem} />
      <FilterButtons />
      <ListItems items={items} />
      <ClearButton />
    </div>
  );
}
