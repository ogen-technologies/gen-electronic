import {
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
  type WheelEvent,
} from "react";

export type MapView = { zoom: number; x: number; y: number };
export const initialMapView: MapView = { zoom: 1, x: 0, y: 0 };

type Surface = SVGSVGElement | HTMLDivElement;
function drawing(element: Surface) {
  return element instanceof SVGSVGElement
    ? element
    : element.querySelector("svg");
}
function clamp(value: number, span: number) {
  return Math.max(-span / 2, Math.min(span / 2, value));
}

// Offsets are measured in drawing units. Both panels of a comparison can
// share this controller, even when their CSS width differs by a pixel.
export function useNavigation2D(
  width: number,
  height: number,
  key: string,
  comparison = false,
) {
  const [view, setView] = useState(initialMapView);
  const minimum = comparison ? 1 : 0.7;
  const maximum = comparison ? 8 : 12;
  const pan = useRef<{
    node: Surface;
    pointerId: number;
    origin: MapView;
    left: number;
    top: number;
    scale: number;
    active: boolean;
  } | null>(null);
  const stop = (id?: number) => {
    const p = pan.current;
    if (!p || (id !== undefined && id !== p.pointerId)) return;
    pan.current = null;
    delete p.node.dataset.panning;
    if (p.node.hasPointerCapture(p.pointerId))
      p.node.releasePointerCapture(p.pointerId);
  };
  useLayoutEffect(() => {
    setView(initialMapView);
    const cancel = () => stop();
    window.addEventListener("blur", cancel);
    return () => {
      window.removeEventListener("blur", cancel);
      cancel();
    };
  }, [key]);
  const zoomTo = (level: number, dx = 0, dy = 0) => {
    if (pan.current) return;
    const zoom = Math.max(minimum, Math.min(maximum, level));
    if (comparison && zoom === 1) return setView(initialMapView);
    const factor = 1 - view.zoom / zoom;
    setView({
      zoom,
      x: clamp(view.x + dx * factor, width),
      y: clamp(view.y + dy * factor, height),
    });
  };
  function wheel(e: WheelEvent<Surface>) {
    const svg = drawing(e.currentTarget),
      m = svg?.getScreenCTM();
    if (!svg || !m || !e.deltaY) return;
    const point = new DOMPoint(e.clientX, e.clientY).matrixTransform(
      m.inverse(),
    );
    const box = svg.viewBox.baseVal;
    const amount = e.deltaMode ? e.deltaY * 32 : e.deltaY;
    zoomTo(
      view.zoom * Math.exp(Math.max(-0.3, Math.min(0.3, -amount * 0.002))),
      point.x - box.x - box.width / 2,
      point.y - box.y - box.height / 2,
    );
  }
  function start(e: PointerEvent<Surface>) {
    const middle = e.button === 1;
    if (
      pan.current ||
      (!middle && (!comparison || view.zoom <= 1 || e.button !== 0))
    )
      return;
    const m = drawing(e.currentTarget)?.getScreenCTM();
    if (!m || !m.a) return;
    const node = e.currentTarget;
    pan.current = {
      node,
      pointerId: e.pointerId,
      origin: view,
      left: e.clientX,
      top: e.clientY,
      scale: m.a,
      active: middle,
    };
    // For left-click, wait for a real drag before taking capture. A click
    // on a zoomed-in part must still reach its selection handler.
    if (middle) {
      e.preventDefault();
      node.setPointerCapture(e.pointerId);
      node.dataset.panning = "true";
    }
  }
  function move(e: PointerEvent<Surface>) {
    const p = pan.current;
    if (!p || p.pointerId !== e.pointerId || p.node !== e.currentTarget)
      return false;
    const dx = p.left - e.clientX,
      dy = p.top - e.clientY;
    if (!p.active) {
      if (!e.buttons) {
        stop();
        return false;
      }
      if (Math.hypot(dx, dy) < 3) return false;
      p.active = true;
      p.node.setPointerCapture(e.pointerId);
      p.node.dataset.panning = "true";
    }
    setView({
      ...p.origin,
      x: clamp(p.origin.x + dx / p.scale, width),
      y: clamp(p.origin.y + dy / p.scale, height),
    });
    return true;
  }
  const end = (e: PointerEvent<Surface>) => stop(e.pointerId);
  const leave = (e: PointerEvent<Surface>) => {
    if (!pan.current?.active) end(e);
  };
  return {
    view,
    zoomTo,
    reset: () => setView(initialMapView),
    minimum,
    maximum,
    wheel,
    start,
    move,
    end,
    leave,
    stop,
  };
}
