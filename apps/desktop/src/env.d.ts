declare module "react-dom/client" {
  export function createRoot(container: Element): {
    render(node: import("react").ReactNode): void;
    unmount(): void;
  };
}
interface Window {
  __GEN_ELECTRONIC_NATIVE__?: {
    request<T>(method: string, params: unknown, id: number): Promise<T>;
    saveFile(
      name: string,
      data: string,
      mime: string,
    ): Promise<{ saved: boolean }>;
    document?: {
      run(
        action: "open" | "openPending" | "save" | "saveAs",
        revision: number,
      ): Promise<{
        session: import("../../../packages/contracts").SessionView;
        warning: string | null;
      } | null>;
      pending(): Promise<boolean>;
      subscribe(callback: () => void): () => void;
    };
    window?: {
      control(
        action: "minimize" | "maximize" | "close",
      ): Promise<{ maximized: boolean; fullscreen: boolean } | void>;
      state(): Promise<{ maximized: boolean; fullscreen: boolean }>;
      subscribe(
        callback: (state: { maximized: boolean; fullscreen: boolean }) => void,
      ): () => void;
    };
  };
  __TAURI__?: {
    core: { invoke<T>(cmd: string, args: Record<string, unknown>): Promise<T> };
  };
}

declare module "react-dom" {
  export function createPortal(
    children: import("react").ReactNode,
    container: Element,
  ): import("react").ReactPortal;
}
