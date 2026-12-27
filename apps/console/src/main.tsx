import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, Navigate, RouterProvider } from "react-router";
import { Frame } from "./components/Frame.js";
import { OverviewProvider } from "./overview.js";
import { Compose } from "./routes/Compose.js";
import { Evidence } from "./routes/Evidence.js";
import { Integrate } from "./routes/Integrate.js";
import { Queue } from "./routes/Queue.js";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/components.css";

const router = createBrowserRouter([
  {
    element: <Frame />,
    children: [
      { path: "/", element: <Compose /> },
      { path: "/queue", element: <Queue /> },
      { path: "/integrate", element: <Integrate /> },
      { path: "/evidence", element: <Evidence /> },
      { path: "*", element: <Navigate to="/" replace /> },
    ],
  },
]);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <OverviewProvider>
      <RouterProvider router={router} />
    </OverviewProvider>
  </StrictMode>,
);
