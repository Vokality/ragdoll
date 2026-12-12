import { createRoot } from "react-dom/client";
import { Gallery } from "./gallery";

const root = document.getElementById("root");
if (!root) throw new Error("Design system root is missing");
createRoot(root).render(<Gallery />);
