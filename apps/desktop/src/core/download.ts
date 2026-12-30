import { useWorkbench, message } from "./store";

export async function download(name: string, content: BlobPart, type: string) {
  try {
    const blob = new Blob([content], { type });
    const native = window.__GEN_ELECTRONIC_NATIVE__;
    if (native) {
      if (blob.size > 16_000_000) throw Error("Export natif limité à 16 Mo.");
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const chunks: string[] = [];
      for (let i = 0; i < bytes.length; i += 8192)
        chunks.push(String.fromCharCode(...bytes.subarray(i, i + 8192)));
      return (await native.saveFile(name, btoa(chunks.join("")), type)).saved;
    }
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = name;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    return true;
  } catch (cause) {
    useWorkbench.setState({ error: message(cause) });
    return false;
  }
}
