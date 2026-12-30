import { createRoot } from "react-dom/client";
import { Component, type ErrorInfo, type ReactNode } from "react";
import App from "./App";
import { ApplicationFrame } from "./ui/ApplicationFrame";
import "./styles/index.css";
class Boundary extends Component<
  { children: ReactNode },
  { error: string | null }
> {
  state = { error: null as string | null };
  componentDidMount() {
    window.dispatchEvent(new Event("gen:rendered"));
  }
  static getDerivedStateFromError(error: Error) {
    return { error: error.message };
  }
  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("UI boundary", error, info.componentStack);
  }
  render() {
    if (this.state.error)
      return (
        <div className="startup">
          <h1>L’interface a rencontré une erreur.</h1>
          <p>{this.state.error}</p>
          <p>
            Votre dernière modification validée est conservée dans la
            récupération locale.
          </p>
          <button onClick={() => location.reload()}>Recharger l’atelier</button>
        </div>
      );
    return this.props.children;
  }
}
createRoot(document.getElementById("root")!).render(
  <ApplicationFrame><Boundary><App /></Boundary></ApplicationFrame>,
);
