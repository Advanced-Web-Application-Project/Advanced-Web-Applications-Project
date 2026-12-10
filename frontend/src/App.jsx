import { BrowserRouter } from "react-router";
import CustomerRoutes from "./routes/CustomerRoutes.jsx";
import CustomerSessionProvider from "./features/account/components/CustomerSessionProvider.jsx";

export default function App() {
  return (
    <CustomerSessionProvider>
      <BrowserRouter>
        <CustomerRoutes />
      </BrowserRouter>
    </CustomerSessionProvider>
  );
}
