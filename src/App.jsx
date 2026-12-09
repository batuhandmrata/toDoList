import "./index.css";
import Header from "./components/Header";
import AddItemForm from "./components/AddItemForm";
import FilterButtons from "./components/FilterButtons";
import ListItems from "./components/ListItems";
import ClearButton from "./components/ClearButton";
import SupabaseConnectionCheck from "./components/SupabaseConnectionCheck";
import { useState } from "react";

const urunler = [
  { id: 1, name: "Yumurta", completed: true },
  { id: 2, name: "Peynir", completed: true },
  { id: 3, name: "Zeytin", completed: false },
  { id: 4, name: "Et", completed: false },
  { id: 5, name: "Tavuk", completed: true },
];

export default function App() {
  const [items, setItems] = useState(urunler);

  function handleAddItem(item) {
    setItems([...items, item]);
  }

  return (
    <div className="container">
      <Header />
      <SupabaseConnectionCheck />
      <AddItemForm onAddItem={handleAddItem} />
      <FilterButtons />
      <ListItems items={items} />
      <ClearButton />
    </div>
  );
}
