import { createRoot } from "react-dom/client";
import "./base.css";
import { Account } from "../src/components/Account";

const root = document.getElementById("app")!;
createRoot(root).render(
  <Account login={location.pathname === "/login"} available={root.dataset.mail === "ready"} />,
);
