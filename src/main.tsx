import { createRoot } from "react-dom/client";
import LibraryApp from "./library/LibraryApp";
import { registerServiceWorker } from "./app/install";

createRoot(document.getElementById("root")!).render(<LibraryApp />);
registerServiceWorker();
