import { useEffect, useState } from "react";
import { call, desktop } from "../services/api";

type Pixels = { width: number; height: number; rgba: number[] };
const images = new Map<string, Promise<string | null>>();
function iconFor(path: string) {
  let pending = images.get(path);
  if (!pending) {
    pending = call<Pixels | null>("resource_icon", { path })
      .then((pixels) => {
        if (
          !pixels ||
          pixels.width !== 32 ||
          pixels.height !== 32 ||
          pixels.rgba.length !== 4096
        )
          return null;
        const canvas = document.createElement("canvas");
        canvas.width = pixels.width;
        canvas.height = pixels.height;
        const context = canvas.getContext("2d");
        if (!context) return null;
        context.putImageData(
          new ImageData(
            new Uint8ClampedArray(pixels.rgba),
            pixels.width,
            pixels.height,
          ),
          0,
          0,
        );
        return canvas.toDataURL("image/png");
      })
      .catch(() => null);
    if (images.size >= 500) images.delete(images.keys().next().value!);
    images.set(path, pending);
  }
  return pending;
}
export default function ResourceIcon({
  path,
  name,
}: {
  path: string;
  name: string;
}) {
  const [source, setSource] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    setSource(null);
    if (desktop)
      void iconFor(path).then((value) => {
        if (alive) setSource(value);
      });
    return () => {
      alive = false;
    };
  }, [path]);
  return (
    <span className="resource-icon" aria-hidden="true">
      {source ? (
        <img src={source} alt="" onError={() => setSource(null)} />
      ) : (
        <span>{Array.from(name.trim())[0]?.toLocaleUpperCase() || "工"}</span>
      )}
    </span>
  );
}
